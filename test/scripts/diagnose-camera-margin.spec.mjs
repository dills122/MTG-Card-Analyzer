import { assert } from "chai";
import { rejects } from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Jimp } from "jimp";
import { describePanel, runPanel } from "../../scripts/diagnose-camera-margin.mjs";
import { minimumLead, outcomes } from "../../scripts/diagnose-sol-ring.mjs";

describe("Camera margin replay", () => {
    it("separates retakes and singletons from margin decisions, including wrong promotions", () => {
        const match = {
            printing: { set: "ONE", collectorNumber: "1", language: "en" },
            stage: "printing",
            status: "match",
            scores: { symbol: 0.94, collector: 0.95 }
        };
        const rival = {
            printing: { set: "TWO", collectorNumber: "2", language: "en" },
            stage: "printing",
            status: "insufficient-evidence",
            scores: { symbol: 0.56, collector: 0.67 }
        };
        const frame = {
            name: "Example",
            file: "a.jpg",
            status: "insufficient-evidence",
            expected: "TWO/2/en",
            candidates: [match, rival],
            full: outcomes([match, rival], "absent"),
            withheld: outcomes([match], "absent"),
            singleMatches: [match.printing]
        };
        const single = {
            ...frame,
            file: "b.jpg",
            expected: "ONE/1/en",
            status: "identified",
            candidates: [match],
            full: outcomes([match], "absent"),
            withheld: outcomes([], "absent"),
            singleMatches: []
        };
        const panel = describePanel([frame, single, { name: "Other", retake: "possible-glare" }]);
        assert.include(panel, {
            frames: 3,
            names: 2,
            scored: 2,
            withAlternatives: 1,
            eligible: 1,
            blockedFrames: 0,
            negativePairs: 1
        });
        assert.deepEqual(panel.changed, ["a.jpg"]);
        assert.equal(panel.results.baseline.wrong, 0);
        assert.deepEqual(panel.results[0.1], {
            correct: 1,
            wrong: 1,
            recovered: 0,
            withheldWrong: 1
        });
    });

    it("keeps two verified languages ambiguous and reports the wrong fallback", () => {
        const en = {
            printing: { set: "AFR", collectorNumber: "103", language: "en" },
            stage: "printing",
            status: "match",
            scores: { symbol: 0.95, collector: 0.95 }
        };
        const de = {
            ...en,
            printing: { ...en.printing, language: "de" },
            scores: { symbol: 0.96, collector: 0.85 }
        };
        const candidates = [en, de];
        const full = outcomes(candidates, "absent");
        const withheld = outcomes([de], "absent");
        const panel = describePanel([
            {
                file: "a.jpg",
                name: "Feign Death",
                expected: "AFR/103/en",
                status: "ambiguous",
                candidates,
                full,
                withheld,
                singleMatches: [de.printing]
            }
        ]);
        assert.isNull(full[0.1]);
        assert.equal(withheld[0.1], "AFR/103/de");
        assert.equal(panel.eligible, 0);
        assert.equal(panel.results.baseline.withheldWrong, 1);
        assert.equal(panel.results[0.1].withheldWrong, 1);
        assert.deepEqual(panel.changed, []);
        const weak = { ...de, status: "insufficient-evidence" };
        assert.isBelow(minimumLead([en, weak]), 0);
        assert.isNull(minimumLead([en, { ...weak, stage: "alignment" }]));
        assert.isNull(minimumLead([en, { ...weak, scores: { symbol: 0.5 } }]));
    });

    it("replays labeled crops against every printing and withholds the correct one", async function () {
        this.timeout(20000);
        const root = await mkdtemp(path.join(tmpdir(), "camera-replay-"));
        try {
            await mkdir(path.join(root, "photos"));
            const gallery = JSON.parse(await readFile("known-prints.example.json", "utf8"));
            for (const row of gallery.catalog) {
                const ref = row.set + ".jpg";
                await copyFile(row.referenceImage, path.join(root, ref));
                row.referenceImage = ref;
            }
            await writeFile(path.join(root, "known-prints.json"), JSON.stringify(gallery));
            const file = "photos/unsummon.jpg";
            const input = path.join(root, file);
            await (
                await Jimp.read("test-images/Unsummon.jpg")
            )
                .resize({ w: 560 })
                .write(input, { quality: 90 });
            const sha256 = createHash("sha256")
                .update(await readFile(input))
                .digest("hex");
            const row = { file, sha256, name: "Unsummon", set: "E02", collectorNumber: "13" };
            const check = async (cropped, captures) => {
                await writeFile(
                    path.join(root, "captures.json"),
                    JSON.stringify({ version: 1, cropped, captures })
                );
                return runPanel(root);
            };
            await rejects(check("false", [row]), /boolean cropped/);
            const { frames, summary, cropped } = await check(true, [row]);
            assert.isTrue(cropped);
            assert.include(summary, {
                scored: 1,
                withAlternatives: 1,
                negativePairs: 1,
                eligible: 0
            });
            assert.equal(frames[0].full.baseline, "E02/13/en");
            assert.equal(frames[0].full[0.1], "E02/13/en");
            assert.isNull(frames[0].withheld[0.1]);
            await rejects(check(true, [row, row]), /Duplicate capture/);
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    });

    it("rejects missing labels, changed files, path escapes and reference leakage", async () => {
        const root = await mkdtemp(path.join(tmpdir(), "camera-panel-"));
        try {
            await mkdir(path.join(root, "photos"));
            const file = "photos/query.jpg";
            await copyFile("test-images/Unsummon.jpg", path.join(root, file));
            const sha256 = createHash("sha256")
                .update(await readFile(path.join(root, file)))
                .digest("hex");
            const entry = {
                name: "Unsummon",
                set: "E02",
                collectorNumber: "13",
                frame: "2015",
                referenceImage: file
            };
            const fixture = { file, sha256, name: "Unsummon", set: "E02", collectorNumber: "13" };
            await writeFile(
                path.join(root, "known-prints.json"),
                JSON.stringify({ version: 1, catalog: [entry] })
            );
            const check = async (change) => {
                await writeFile(
                    path.join(root, "captures.json"),
                    JSON.stringify({ version: 1, captures: [{ ...fixture, ...change }] })
                );
                return runPanel(root);
            };
            await rejects(check({ file: "../query.jpg" }), /local image/);
            await rejects(check({ sha256: "stale" }), /checksum/);
            await rejects(check({ set: "M12" }), /missing from the gallery/);
            await rejects(check({}), /reused as a reference/);
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    });
});

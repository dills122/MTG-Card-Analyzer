import { assert } from "chai";
import { createHash } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Jimp } from "jimp";
import { lightingPolicy } from "../../src/image-processing/card-lighting.mjs";
import {
    alignmentEvidence,
    describeAlignment,
    runAlignment
} from "../../scripts/diagnose-camera-alignment.mjs";

describe("Camera alignment replay", () => {
    it("separates missing geometry, measured disagreement and untested color", () => {
        const empty = { verifiedSamples: 0, agreementScore: 0 };
        const local = {
            status: "no-match",
            reasons: ["no-consistent-crop-transform"],
            verification: empty,
            transform: null
        };
        const input = { local, color: empty, reasons: ["local-evidence-did-not-match"] };
        assert.include(alignmentEvidence(input), {
            reason: "no-consistent-crop-transform",
            content: null,
            color: null
        });
        const measured = { verifiedSamples: 30, agreementScore: 0 };
        const rejected = alignmentEvidence({
            ...input,
            local: { ...local, reasons: ["aligned-content-disagrees"], verification: measured }
        });
        assert.equal(rejected.reason, "aligned-content-disagrees");
        assert.equal(rejected.content.agreementScore, 0);
        assert.isNull(rejected.color);
    });

    it("reports both gains and losses and counts incomplete-gallery mistakes separately", () => {
        const expected = "ONE/1/en";
        const correct = {
            identified: expected,
            withheld: null,
            singleMatches: [],
            expectedStage: "printing"
        };
        const wrong = {
            ...correct,
            identified: "ONE/1/de",
            withheld: "ONE/1/de",
            singleMatches: ["ONE/1/de"]
        };
        const miss = {
            ...correct,
            identified: null,
            expectedStage: "alignment",
            evidence: { reason: "item-color-disagrees" }
        };
        const row = { expected, alternatives: 1, raw: miss };
        const capped = {
            applied: true,
            balance: [1, 1, 1],
            balanceSource: "border",
            highlightBalance: [1, 1, lightingPolicy.maximumBalance]
        };
        const within = { applied: true, balance: [1, 1.01, 1] };
        const summary = describeAlignment([
            { ...row, file: "a", correction: capped, baseline: miss, rawColor: correct },
            { ...row, file: "b", correction: within, baseline: correct, rawColor: wrong },
            { file: "c", retake: "possible-glare" }
        ]);
        assert.include(summary, {
            frames: 3,
            scored: 2,
            corrected: 2,
            atBalanceLimit: 1,
            borderBalanced: 1,
            negativePairs: 2
        });
        assert.deepEqual(summary.results.rawColorAtLimit, {
            correct: 2,
            wrong: 0,
            withheldWrong: 0,
            singleWrong: 0,
            gained: ["a"],
            lost: []
        });
        assert.deepEqual(summary.alignmentFailures, { "item-color-disagrees": ["a"] });
        assert.deepEqual(summary.results.rawColor, {
            correct: 1,
            wrong: 1,
            withheldWrong: 1,
            singleWrong: 1,
            gained: ["a"],
            lost: ["b"]
        });
    });

    it("uses the same color choice at either limit even if it loses a correct answer", () => {
        const expected = "ONE/1/en";
        const baseline = { identified: expected, singleMatches: [] };
        const rawColor = { identified: null, singleMatches: [] };
        const limit = lightingPolicy.maximumBalance;
        const rows = [limit, 1 / limit, 1].map((v, i) => ({
            file: String(i),
            expected,
            alternatives: 0,
            baseline,
            rawColor,
            raw: rawColor,
            correction: { applied: true, balance: [v, 1, 1] }
        }));
        assert.deepEqual(describeAlignment(rows).results.rawColorAtLimit.lost, ["0", "1"]);
    });

    it("keeps a color rejection despite strong detail on a blue-tinted crop", async function () {
        this.timeout(20000);
        const root = await mkdtemp(join(tmpdir(), "camera-color-"));
        try {
            await mkdir(join(root, "photos"));
            const gallery = JSON.parse(await readFile("known-prints.example.json", "utf8"));
            for (const row of gallery.catalog) {
                const ref = row.set + ".jpg";
                await copyFile(row.referenceImage, join(root, ref));
                row.referenceImage = ref;
            }
            await writeFile(join(root, "known-prints.json"), JSON.stringify(gallery));
            const file = "photos/cool.png";
            // A genuine color cast can saturate white balance. In this case
            // replacing the corrected color sketch loses the right printing.
            const image = (await Jimp.read("test-images/Unsummon.jpg")).resize({ w: 488 });
            const { data } = image.bitmap;
            for (let i = 0; i < data.length; i += 4) {
                data[i] = Math.round(data[i] * 0.6);
                data[i + 1] = Math.round(data[i + 1] * 0.72);
                data[i + 2] = Math.round(data[i + 2] * 0.84);
            }
            await image.write(join(root, file));
            const sha256 = createHash("sha256")
                .update(await readFile(join(root, file)))
                .digest("hex");
            const captures = [
                { file, sha256, name: "Unsummon", set: "E02", collectorNumber: "13" }
            ];
            await writeFile(
                join(root, "captures.json"),
                JSON.stringify({ version: 1, cropped: true, captures })
            );
            const {
                frames: [frame],
                summary
            } = await runAlignment(root);
            const { baseline, rawColor } = frame;
            assert.equal(baseline.identified, "E02/13/en");
            assert.equal(rawColor.evidence.reason, "item-color-disagrees");
            assert.deepEqual(rawColor.evidence.transform, baseline.evidence.transform);
            assert.deepEqual(rawColor.evidence.content, baseline.evidence.content);
            assert.isBelow(
                rawColor.evidence.color.agreementScore,
                baseline.evidence.color.agreementScore
            );
            assert.equal(rawColor.detailProbe.status, "match");
            assert.isNull(rawColor.identified);
            assert.isNull(rawColor.withheld);
            assert.equal(summary.atBalanceLimit, 1);
            assert.deepEqual(summary.results.rawColorAtLimit.lost, [file]);
        } finally {
            await rm(root, { recursive: true, force: true });
        }
    });
});

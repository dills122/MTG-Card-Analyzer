import { assert } from "chai";
import { rejects } from "node:assert/strict";
import { copyFile, mkdtemp, writeFile, rm, symlink } from "node:fs/promises";
import { readPrintGallery } from "../../src/processor/print-gallery.mjs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Jimp } from "jimp";
import { run } from "../../index.mjs";
import { scanKnown } from "../../src/processor/scan-known.mjs";

const gallery = "known-prints.example.json";
const name = "Unsummon";
const originals = [
    ["test-images/Unsummon.jpg", "E02", "13"],
    ["test-images/regression/scryfall/m12-79-unsummon-88439b79.jpg", "M12", "79"]
];

describe("Known-card scanner", function () {
    this.timeout(20000);
    let dir;
    beforeEach(async () => {
        dir = await mkdtemp(join(tmpdir(), "known-print-"));
    });
    afterEach(async () => {
        await rm(dir, { recursive: true, force: true });
    });

    for (const [image, set, collectorNumber] of originals) {
        it(
            "identifies the " + set + " printing from a resized scan without OCR or writes",
            async () => {
                const file = join(dir, "card.jpg");
                await (await Jimp.read(image)).resize({ w: 560 }).write(file, { quality: 90 });
                const messages = [];
                let code;
                await run({
                    argv: [
                        "scan-known",
                        file,
                        "--name",
                        "  unsummon  ",
                        "--gallery",
                        gallery,
                        "--cropped",
                        "--json"
                    ],
                    processorFactory: () => assert.fail("ordinary scan invoked"),
                    logger: { log: (text) => messages.push(text) },
                    exit: (value) => {
                        code = value;
                    }
                });
                assert.equal(code, 0);
                assert.lengthOf(messages, 1);
                const report = JSON.parse(messages[0]);
                assert.equal(report.status, "identified");
                assert.include(report.printing, { name, set, collectorNumber });
                assert.lengthOf(report.candidates, 2);
            }
        );
    }

    it("rejects the original when a visible List mark has no enabled reprint", async () => {
        const name = "Pouncing Shoreshark";
        const file = join(dir, "list.jpg");
        const gallery = join(dir, "gallery.json");
        await copyFile(
            "test-images/regression/scryfall/plst-iko-285-pouncing-shoreshark-876b7a46.jpg",
            file
        );
        // Simulate the original by covering only the stamp on the 488 × 680 scan.
        const image = await Jimp.read(file);
        image.composite(new Jimp({ width: 16, height: 24, color: 0x101010ff }), 14, 635);
        await image.write(join(dir, "original.png"));
        const original = {
            name,
            set: "IKO",
            collectorNumber: "285",
            frame: "2015",
            referenceImage: "original.png"
        };
        const reprint = {
            name,
            set: "PLST",
            collectorNumber: "IKO-285",
            frame: "2015",
            referenceImage: "list.jpg"
        };
        const scan = async (enabled) => {
            await writeFile(
                gallery,
                JSON.stringify({ version: 1, catalog: [original, { ...reprint, enabled }] })
            );
            return scanKnown(file, { name, gallery, cropped: true });
        };
        const missing = await scan(false);
        assert.equal(missing.status, "no-match");
        assert.isNull(missing.printing);
        assert.lengthOf(missing.candidates, 1);
        assert.include(missing.candidates[0], { stage: "mark", status: "no-match" });
        assert.containsAllKeys(missing.candidates[0].scores, ["symbol", "collector", "year"]);
        const complete = await scan(true);
        assert.equal(complete.status, "identified");
        assert.include(complete.printing, { set: "PLST", collectorNumber: "IKO-285" });
    });

    it("finds and rectifies one card on a light table", async () => {
        const file = join(dir, "table.png");
        const photo = new Jimp({ width: 900, height: 1120, color: 0xf0efedff });
        photo.composite(await Jimp.read(originals[0][0]), 110, 85);
        await photo.write(file);
        const report = await scanKnown(file, { name, gallery });
        assert.equal(report.status, "identified");
        assert.equal(report.printing.set, "E02");
    });

    it("identifies a tilted card on a striped playmat", async () => {
        const file = join(dir, "playmat.png");
        const photo = new Jimp({ width: 868, height: 730, color: 0xdcb589ff });
        const stripe = new Jimp({ width: photo.width, height: 10, color: 0x431328ff });
        for (let y = 12; y < photo.height; y += 32) photo.composite(stripe, 0, y);
        const card = (await Jimp.read(originals[0][0])).resize({ w: 340 }).rotate(22);
        await photo.composite(card, 187, 81).write(file);
        const report = await scanKnown(file, { name, gallery });
        assert.equal(report.status, "identified");
        assert.include(report.printing, { name, set: "E02", collectorNumber: "13" });
    });

    it("requests a retake for a missing outline and never picks the closest wrong card", async () => {
        const file = join(dir, "blank.png");
        await new Jimp({ width: 488, height: 680, color: 0xeeeeeeff }).write(file);
        assert.include(await scanKnown(file, { name, gallery }), {
            status: "retake",
            reason: "no-complete-boundary"
        });
        const report = await scanKnown("test-images/Pacifism.jpg", {
            name,
            gallery,
            cropped: true
        });
        assert.notEqual(report.status, "identified");
        assert.isNull(report.printing);
    });

    it("rejects an unknown name, URLs and escaped reference paths", async () => {
        const file = originals[0][0];
        await rejects(scanKnown(file, { name: "Unknown", gallery }), /No printings/);
        await rejects(scanKnown("https://cards.scryfall.io/x.jpg", { name, gallery }), /local/);
        const manifest = join(dir, "gallery.json");
        await symlink(resolve(file), join(dir, "link.jpg"));
        for (const referenceImage of ["link.jpg", "../outside.jpg", "https://example.org/x.jpg"]) {
            await writeFile(
                manifest,
                JSON.stringify({
                    version: 1,
                    catalog: [
                        { name, set: "E02", collectorNumber: "13", frame: "2015", referenceImage }
                    ]
                })
            );
            await rejects(
                scanKnown(file, { name, gallery: manifest, cropped: true }),
                /reference/i
            );
        }
    });

    it("keeps a bad reference from shrinking a gallery and rejects ambiguous metadata", async () => {
        const file = join(dir, "gallery.json");
        const entry = {
            name,
            set: "E02",
            collectorNumber: "13",
            frame: "2015",
            referenceImage: "card.jpg"
        };
        await copyFile(originals[0][0], join(dir, "card.jpg"));
        const load = async (catalog) => {
            await writeFile(file, JSON.stringify({ version: 1, catalog }));
            return readPrintGallery(file, name);
        };
        await rejects(
            load([entry, { ...entry, set: "M12", referenceImage: "missing.jpg" }]),
            /reference/
        );
        await rejects(load([entry, { ...entry, set: "e02" }]), /Duplicate/);
        await rejects(load([{ ...entry, frame: "future" }]), /supported frame/);
        await rejects(
            load(Array.from({ length: 65 }, (_, i) => ({ ...entry, collectorNumber: String(i) }))),
            /64/
        );
        assert.lengthOf(await load([entry, { ...entry, enabled: false }, { name: "Island" }]), 1);
        await writeFile(file, "x".repeat(1024 * 1024 + 1));
        await rejects(readPrintGallery(file, name), /1 MiB/);
        await writeFile(file, "{}");
        await rejects(readPrintGallery(file, name), /version 1/);
    });

    it("reports unreadable inputs and missing galleries as CLI errors without leaking paths", async () => {
        const input = join(dir, "private.txt");
        await writeFile(input, "invalid");
        for (const [path, manifest] of [
            [input, gallery],
            [input, join(dir, "missing.json")],
            [join(dir, "missing.jpg"), gallery]
        ]) {
            const messages = [];
            let code;
            await run({
                argv: ["scan-known", path, "--name", name, "--gallery", manifest],
                logger: { log: (m) => messages.push(m) },
                exit: (value) => {
                    code = value;
                }
            });
            assert.equal(code, 1);
            assert.lengthOf(messages, 1);
            assert.notInclude(messages[0], dir);
        }
    });

    it("requests a retake for glare and rejects malformed crops", async () => {
        const file = join(dir, "glare.png");
        await new Jimp({ width: 488, height: 680, color: 0xffffffff }).write(file);
        const report = await scanKnown(file, { name, gallery, cropped: true });
        assert.include(report, { status: "retake", reason: "possible-glare" });
        await new Jimp({ width: 240, height: 150, color: 0x303030ff }).write(file);
        await rejects(scanKnown(file, { name, gallery, cropped: true }), /upright/);
        assert.equal((await scanKnown(file, { name, gallery })).reason, "capture-too-small");
    });
});

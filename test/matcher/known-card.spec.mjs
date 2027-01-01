import { assert } from "chai";
import { decidePrinting } from "../../src/matcher/printing-result.mjs";
import { comparePrint, expectedMark, prepareQuery } from "../../src/matcher/known-card.mjs";
import { readReference } from "../../src/image-processing/card-capture.mjs";
import { detectReprintMark } from "../../src/matcher/reprint-mark.mjs";
import { formatKnownScan } from "../../src/console/known-scan.mjs";

const printing = { name: "Unsummon", set: "E02", collectorNumber: "13", language: "en" };
const original = { printing, frame: "2015" };
const reprint = {
    printing: { ...printing, set: "PLST", collectorNumber: "E02-13" },
    frame: "2015"
};

describe("Known-card printing decisions", () => {
    it("never uses gallery order or a single unverified candidate as confirmation", () => {
        const first = { ...original, status: "match" },
            second = { ...reprint, status: "match" };
        const unknown = { ...second, status: "insufficient-evidence", stage: "mark" };
        const report = formatKnownScan(decidePrinting([unknown, first]));
        assert.include(report, "Passed checks — Unsummon — E02 #13");
        assert.include(report, "Unresolved (mark) — Unsummon — PLST #E02-13");
        const rejected = { ...first, status: "no-match" };
        for (const [input, status] of [
            [[first, second], "ambiguous"],
            [[second, first], "ambiguous"],
            [[unknown], "insufficient-evidence"],
            [[unknown, first], "insufficient-evidence"],
            [[rejected], "no-match"]
        ]) {
            const report = decidePrinting(input);
            assert.equal(report.status, status);
            assert.isNull(report.printing);
            assert.notInclude(formatKnownScan(report), "Identified");
        }
        const winner = decidePrinting([rejected, second]);
        assert.equal(winner.printing, second.printing);
        assert.include(formatKnownScan(winner), "PLST #E02-13");
    });
    it("requires a readable mark region for modern List entries and paired originals", function () {
        assert.isNull(expectedMark(original, [original]));
        assert.isNull(expectedMark({ ...original, frame: "2003" }, [reprint]));
        assert.isNull(
            expectedMark(original, [
                { ...reprint, printing: { ...reprint.printing, language: "de" } }
            ])
        );
        assert.equal(expectedMark(original, [reprint]), "absent");
        assert.equal(expectedMark(reprint, [original]), "present");
    });
    it("declines identical artwork when a required reprint mark is unreadable", async function () {
        this.timeout(12000);
        const pixels = await readReference("test-images/Unsummon.jpg");
        const query = prepareQuery(pixels);
        assert.equal(query.mark, "absent");
        const compare = (row, mark, gallery = [original, reprint]) =>
            comparePrint(query, { ...query, mark }, row, expectedMark(row, gallery));
        assert.equal(compare(original, "absent").status, "match");
        assert.include(compare(reprint, "absent"), { stage: "mark", status: "no-match" });
        assert.include(compare(original, "unknown"), {
            stage: "mark",
            status: "insufficient-evidence"
        });
        assert.include(compare(reprint, "unknown"), {
            stage: "mark",
            status: "insufficient-evidence"
        });
        assert.equal(compare(reprint, "present").status, "match");
        assert.include(compare(original, "present", [original]), {
            stage: "mark",
            status: "no-match"
        });
        assert.equal(compare(original, "unknown", [original]).status, "match");
        assert.equal(compare(original, "absent", [original]).status, "match");
    });
    it("recognizes a light crown and taper on a dark border", () => {
        const width = 488,
            height = 680,
            data = new Uint8Array(width * height * 4);
        const point = (x, y, v) => data.set([v, v, v, 255], 4 * (y * width + x));
        for (let y = 626; y < 666; y++)
            for (let x = 6; x < 82; x++) point(x, y, x > 32 && y % 6 === 0 ? 230 : 10);
        const pixels = { width, height, data };
        assert.equal(detectReprintMark(pixels).status, "absent");
        for (let y = -9; y <= 10; y++) {
            const w = y < -6 ? 1 : y < -2 ? 4 : y <= 0 ? 6 : Math.max(1, 6 - y);
            for (let x = -w; x <= w; x++) point(x + 18, y + 645, y < -2 ? 120 : 240);
        }
        assert.equal(detectReprintMark(pixels).status, "present");
        data[4 * (640 * width + 9) + 3] = 0;
        assert.equal(detectReprintMark(pixels).status, "unknown");
    });
});

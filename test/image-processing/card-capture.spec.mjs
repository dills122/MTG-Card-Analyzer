import { assert } from "chai";
import { Jimp } from "jimp";
import { detectCapture } from "../../src/image-processing/card-sleeve.mjs";
import { rectifyCard } from "../../src/image-processing/card-camera.mjs";
import { normalizeCardLighting } from "../../src/image-processing/card-lighting.mjs";
import { detectGlare } from "../../src/image-processing/card-glare.mjs";

const solid = (width, height, color) => new Jimp({ width, height, color });
// Stripes connect a dark card to the image edge, breaking the silhouette.
function patternedTable() {
    const table = solid(600, 480, 0xdcb589ff);
    const stripe = solid(table.width, 10, 0x431328ff);
    for (let y = 12; y < table.height; y += 32) table.composite(stripe, 0, y);
    return table;
}

describe("Known-card capture", () => {
    it("finds the inner card in a colored sleeve and rejects multiple sleeves", () => {
        const table = solid(500, 430, 0x131313ff);
        const sleeve = solid(212, 292, 0xff3322ff)
            .composite(solid(200, 280, 0x222222ff), 6, 6)
            .composite(solid(186, 266, 0x888888ff), 13, 13);
        table.composite(sleeve, 25, 70);
        const outline = detectCapture(table.bitmap);
        assert.equal(outline.source, "sleeve");
        const raw = rectifyCard(table.bitmap, outline.corners, 488, 680);
        assert.equal(raw.width, 488);
        assert.closeTo(outline.corners[0].x, 31, 3);
        assert.closeTo(outline.corners[0].y, 76, 3);
        table.composite(sleeve, 265, 70);
        assert.equal(detectCapture(table.bitmap).reason, "multiple-cards");
    });

    it("locates a dark frame connected to a pattern on the table", () => {
        const table = patternedTable();
        const card = solid(180, 250, 0x141414ff).composite(solid(166, 236, 0xc8c1aaff), 7, 7);
        table.composite(card, 94, 90);
        const outline = detectCapture(table.bitmap);
        assert.equal(outline.source, "border");
        for (const [i, [x, y]] of [
            [94, 90],
            [274, 90],
            [274, 340],
            [94, 340]
        ].entries()) {
            assert.closeTo(outline.corners[i].x, x, 2);
            assert.closeTo(outline.corners[i].y, y, 2);
        }
        table.composite(card, 332, 90);
        assert.equal(detectCapture(table.bitmap).reason, "multiple-cards");
    });

    it("rejects partial frames and solid objects on a patterned table", () => {
        const table = patternedTable();
        const card = solid(180, 250, 0x141414ff);
        const partial = card.clone().composite(solid(166, 236, 0xc8c1aaff), 7, 7);
        for (const [object, x] of [
            [card, 95],
            [partial, 460]
        ]) {
            const image = table.clone().composite(object, x, 90);
            assert.equal(detectCapture(image.bitmap).reason, "no-complete-boundary");
        }
    });

    it("ignores an interior frame when a fitted outer corner is off camera", () => {
        // A second dark rectangle inside the tilted card remains fully visible.
        const card = solid(226, 312, 0x181818ff)
            .composite(solid(212, 298, 0x998777ff), 7, 7)
            .composite(solid(180, 250, 0x141414ff), 23, 31)
            .composite(solid(166, 236, 0xab947aff), 30, 38);
        card.background = 0;
        card.rotate(22);
        const photo = solid(520, 440, 0xf0efedff).composite(card, 90, -10);
        assert.equal(detectCapture(photo.bitmap).reason, "no-complete-boundary");
    });

    it("warns on glare over the mark without editing pixels", () => {
        const image = solid(488, 680, 0x232323ff);
        image.composite(solid(70, 60, 0xffffffff), 5, 600);
        const before = Buffer.from(image.bitmap.data);
        const glare = detectGlare(image.bitmap);
        assert.isTrue(glare.obscuresMark);
        assert.lengthOf(glare.regions, 1);
        assert.deepEqual(image.bitmap.data, before);
    });

    it("normalizes a dim image once and preserves transparent and flat inputs", () => {
        const photo = solid(488, 680, 0x252525ff);
        assert.isFalse(normalizeCardLighting(photo.bitmap).correction.applied);
        photo.composite(solid(410, 300, 0xa2a4a6ff), 20, 20);
        const result = normalizeCardLighting(photo.bitmap);
        assert.isTrue(result.correction.applied);
        assert.notEqual(result.pixels.data, photo.bitmap.data);
        photo.bitmap.data[3] = 0;
        assert.equal(normalizeCardLighting(photo.bitmap).correction.reason, "transparency");
    });
});

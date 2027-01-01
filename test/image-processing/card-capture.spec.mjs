import { assert } from "chai";
import { Jimp } from "jimp";
import { detectCapture } from "../../src/image-processing/card-sleeve.mjs";
import { rectifyCard } from "../../src/image-processing/card-camera.mjs";
import { normalizeCardLighting } from "../../src/image-processing/card-lighting.mjs";
import { detectGlare } from "../../src/image-processing/card-glare.mjs";

const solid = (width, height, color) => new Jimp({ width, height, color });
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

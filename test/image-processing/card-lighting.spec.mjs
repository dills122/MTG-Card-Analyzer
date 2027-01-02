import { assert } from "chai";
import { Jimp } from "jimp";
import {
    lightingPolicy,
    normalizeCardLighting
} from "../../src/image-processing/card-lighting.mjs";

const solid = (width, height, color) => new Jimp({ width, height, color });

// The frame and the gray patch share a slight blue cast. Most of the
// interior is warm artwork with no white highlight to calibrate from.
function card(border = 0x323436ff, face = 0xe09462ff) {
    return solid(244, 340, border)
        .composite(solid(226, 322, 0x323436ff), 9, 9)
        .composite(solid(200, 260, face), 22, 40)
        .composite(solid(20, 20, 0x64686cff), 110, 160);
}

describe("Card white balance", () => {
    it("estimates gains from the rim without neutralizing the artwork", () => {
        const input = card().bitmap;
        const before = Buffer.from(input.data);
        const { correction, pixels } = normalizeCardLighting(input);
        assert.equal(correction.balanceSource, "border");
        assert.closeTo(correction.balance[0], 52 / 50, 1e-12);
        assert.equal(correction.balance[1], 1);
        assert.closeTo(correction.balance[2], 52 / 54, 1e-12);
        assert.include(correction.highlightBalance, lightingPolicy.maximumBalance);
        const rgb = (x, y) =>
            Array.from(pixels.data.slice(4 * (x + 244 * y), 4 * (x + 244 * y) + 3));
        const patch = rgb(120, 170);
        assert.equal(Math.max(...patch) - Math.min(...patch), 0);
        assert.isAbove(rgb(100, 100)[0], rgb(100, 100)[2]);
        assert.deepEqual(input.data, before);
    });

    it("needs three agreeing sides and ignores one colored sleeve edge", () => {
        const image = card();
        const clean = normalizeCardLighting(image.bitmap).correction;
        const stripe = solid(244, 14, 0xfc2040ff);
        image.composite(stripe, 0, 0);
        assert.deepEqual(normalizeCardLighting(image.bitmap).correction.balance, clean.balance);
        image.composite(stripe, 0, 326);
        assert.equal(normalizeCardLighting(image.bitmap).correction.balanceSource, "highlights");

        const split = card(0x39342fff)
            .composite(solid(244, 14, 0x2f3439ff), 0, 0)
            .composite(solid(244, 14, 0x2f3439ff), 0, 326);
        assert.equal(normalizeCardLighting(split.bitmap).correction.balanceSource, "highlights");
    });

    it("rejects near-black, light, saturated and overcorrected rims", () => {
        for (const color of [0x0d0e0cff, 0x707070ff, 0x922638ff, 0x39342fff]) {
            const { correction } = normalizeCardLighting(card(color).bitmap);
            assert.equal(correction.balanceSource, "highlights");
            assert.include(correction.balance, lightingPolicy.maximumBalance);
        }
    });

    it("keeps credible highlights even when a channel reaches the limit", () => {
        const { correction } = normalizeCardLighting(card(0x303030ff, 0xbca898ff).bitmap);
        assert.equal(correction.balanceSource, "highlights");
        assert.include(correction.balance, lightingPolicy.maximumBalance);
        const neutral = normalizeCardLighting(card(0x323436ff, 0xb4b4b4ff).bitmap);
        assert.deepEqual(neutral.correction.balance, [1, 1, 1]);
    });
});

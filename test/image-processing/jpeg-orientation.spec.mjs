import { rejects } from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assert } from "chai";
import { Jimp, JimpMime } from "jimp";
import {
    decodeImageInput,
    getImageDimensionsFromBuffer
} from "../../src/image-processing/util.mjs";
import { scanKnown } from "../../src/processor/scan-known.mjs";

// A single APP1 segment containing one TIFF SHORT in the primary directory.
function withOrientation(jpeg, orientation, littleEndian = false) {
    const segment = Buffer.alloc(36);
    segment.writeUInt16BE(0xffe1);
    segment.writeUInt16BE(segment.length - 2, 2);
    segment.write("Exif", 4, "ascii");
    const tiff = new DataView(segment.buffer, segment.byteOffset + 10, 26);
    tiff.setUint16(0, littleEndian ? 0x4949 : 0x4d4d);
    tiff.setUint16(2, 42, littleEndian);
    tiff.setUint32(4, 8, littleEndian);
    tiff.setUint16(8, 1, littleEndian);
    tiff.setUint16(10, 0x0112, littleEndian);
    tiff.setUint16(12, 3, littleEndian);
    tiff.setUint32(14, 1, littleEndian);
    tiff.setUint16(18, orientation, littleEndian);
    return Buffer.concat([jpeg.subarray(0, 2), segment, jpeg.subarray(2)]);
}

function corners(image) {
    const x = image.width - 1,
        y = image.height - 1;
    return [
        image.getPixelColor(0, 0),
        image.getPixelColor(x, 0),
        image.getPixelColor(0, y),
        image.getPixelColor(x, y)
    ];
}

describe("JPEG camera orientation", function () {
    this.timeout(15000);
    let jpeg;
    before(async () => {
        const image = new Jimp({ width: 32, height: 16 });
        image.scan((x, y) => {
            const color = (x < 16 ? 0 : 1) + (y < 8 ? 0 : 2);
            image.setPixelColor([0xff0000ff, 0x00ff00ff, 0x0000ffff, 0xffffffff][color], x, y);
        });
        jpeg = await image.getBuffer(JimpMime.jpeg);
    });

    it("preserves the stored dimensions and applies each EXIF transform exactly once", async () => {
        const pixels = corners(await Jimp.fromBuffer(jpeg));
        assert.equal(new Set(pixels).size, 4);
        // Source corners in display order (top left, top right, bottom left, bottom right).
        const orders = ["0123", "1032", "3210", "2301", "0213", "2031", "3120", "1302"];
        for (const [index, order] of orders.entries()) {
            const tag = index + 1;
            const buffer = withOrientation(jpeg, tag, tag % 2 === 0);
            const dimensions = getImageDimensionsFromBuffer(buffer);
            assert.deepEqual(dimensions, { format: "jpeg", width: 32, height: 16 });
            const image = await decodeImageInput({ buffer, dimensions });
            assert.deepEqual([image.width, image.height], tag >= 5 ? [16, 32] : [32, 16]);
            assert.deepEqual(
                corners(image),
                Array.from(order, (n) => pixels[Number(n)]),
                "orientation " + tag
            );
        }
    });

    it("rejects unexplained swaps and unrelated size mismatches", async () => {
        const dimensions = { format: "jpeg", width: 16, height: 32 };
        // The EXIF directory points past the APP1 segment. Its tag is unusable.
        const malformed = withOrientation(jpeg, 6);
        malformed.writeUInt32BE(0xffff, 16);
        for (const buffer of [
            jpeg,
            withOrientation(jpeg, 3),
            withOrientation(jpeg, 9),
            malformed
        ]) {
            await rejects(
                decodeImageInput({ buffer, dimensions }),
                /decoded dimensions do not match/
            );
        }
        await rejects(
            decodeImageInput({
                buffer: withOrientation(jpeg, 6),
                dimensions: { format: "jpeg", width: 31, height: 16 }
            }),
            /decoded dimensions do not match/
        );
    });

    it("keeps the exact dimension check for PNGs", async () => {
        const image = new Jimp({ width: 32, height: 16 });
        const buffer = await image.getBuffer(JimpMime.png);
        await rejects(
            decodeImageInput({ buffer, dimensions: { format: "png", width: 16, height: 32 } }),
            /decoded dimensions do not match/
        );
    });

    it("scans a sideways JPEG whose EXIF tag makes the card upright", async () => {
        const dir = await mkdtemp(join(tmpdir(), "exif-scan-"));
        try {
            const file = join(dir, "card.jpg");
            const card = await Jimp.read("test-images/Unsummon.jpg");
            const sideways = await card.rotate(90).getBuffer(JimpMime.jpeg);
            await writeFile(file, withOrientation(sideways, 6, true));
            const result = await scanKnown(file, {
                name: "Unsummon",
                gallery: "known-prints.example.json",
                cropped: true
            });
            assert.equal(result.status, "identified");
            assert.include(result.printing, { set: "E02", collectorNumber: "13" });
        } finally {
            await rm(dir, { recursive: true, force: true });
        }
    });
});

import { readImage } from "./util.mjs";
import { detectCapture } from "./card-sleeve.mjs";
import { rectifyCard } from "./card-camera.mjs";
import { detectGlare } from "./card-glare.mjs";
import { normalizeCardLighting } from "./card-lighting.mjs";

const width = 488;
const height = 680;

async function decode(file) {
    try {
        const { bitmap } = await readImage(file);
        return bitmap;
    } catch (cause) {
        throw new Error("Cannot decode the local image. Check its format, size and orientation.", {
            cause
        });
    }
}

function wholeCard(image) {
    const { width: w, height: h } = image;
    if (w < 180 || h < 250 || Math.abs(w / h / (width / height) - 1) > 0.08) {
        throw new Error("Expected a complete upright card crop of at least 180 × 250 pixels.");
    }
    return rectifyCard(
        image,
        [
            { x: 0, y: 0 },
            { x: w, y: 0 },
            { x: w, y: h },
            { x: 0, y: h }
        ],
        width,
        height
    );
}

export async function readReference(file) {
    return wholeCard(await decode(file));
}

// Separate rectification from lighting so offline replays can keep the crop
// and the glare check identical across lighting experiments.
export async function rectifyCapture(file, cropped) {
    const image = await decode(file);
    let raw;
    if (cropped) {
        raw = wholeCard(image);
    } else {
        if (image.width < 180 || image.height < 250) return { reason: "capture-too-small" };
        const outline = detectCapture(image);
        if (!outline.corners) return { reason: outline.reason };
        raw = rectifyCard(image, outline.corners, width, height);
    }
    const glare = detectGlare(raw);
    if (glare.regions.length) return { reason: "possible-glare" };
    return { pixels: raw };
}

export async function prepareCapture(file, cropped) {
    const capture = await rectifyCapture(file, cropped);
    if (capture.reason) return capture;
    return { pixels: normalizeCardLighting(capture.pixels).pixels };
}

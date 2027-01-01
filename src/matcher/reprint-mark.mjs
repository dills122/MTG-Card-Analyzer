// Adapted from image-fingerprint (MIT). See src/image-processing/NOTICE.
// The List has a small white stamp left of the collector line. Coordinates
// below are for a rectified, upright 488 x 680 modern black-bordered card.
export const markPolicy = Object.freeze({
    minimumTextContrast: 40,
    maximumBackground: 80,
    blankContrast: 16,
    minimumMarkContrast: 40,
    minimumCorrelation: 0.7
});

// A light crown, broad center and tapering stem. Search a small range of
// offsets because neither the stamp nor the detected edges are perfectly fixed.
const stencil = [];
for (let y = -9; y <= 10; y += 1) {
    const radius = y < -6 ? 1 : y < -2 ? 4 : y <= 0 ? 6 : Math.max(1, 6 - y);
    for (let x = -8; x <= 7; x += 1) {
        const weight = Math.abs(x) > radius ? 0 : y < -2 ? 0.5 : 1;
        stencil.push({ x, y, weight });
    }
}
const mean = stencil.reduce((sum, p) => sum + p.weight, 0) / stencil.length;
const energy = stencil.reduce((sum, p) => sum + (p.weight - mean) ** 2, 0);

const bestCorrelation = (gray) => {
    let best = 0;
    for (let y = 635; y <= 655; y += 1) {
        for (let x = 14; x <= 24; x += 1) {
            let sum = 0,
                square = 0,
                dot = 0;
            for (const p of stencil) {
                const v = gray(x + p.x, y + p.y);
                sum += v;
                square += v * v;
                dot += (p.weight - mean) * v;
            }
            const variance = square - sum ** 2 / stencil.length;
            if (variance > 0) best = Math.max(best, dot / Math.sqrt(energy * variance));
        }
    }
    return best;
};

export const detectReprintMark = ({ data, width, height }) => {
    const unknown = { status: "unknown" };
    if (width !== 488 || height !== 680 || data.length !== width * height * 4) return unknown;
    for (let y = 626; y < 666; y += 1) {
        for (let x = 6; x < 82; x += 1) {
            if (data[(y * width + x) * 4 + 3] !== 255) return unknown;
        }
    }
    const gray = (x, y) => {
        const i = (y * width + x) * 4;
        return (data[i] + 2 * data[i + 1] + data[i + 2]) / 4;
    };
    const region = (left, top, right, bottom, high) => {
        const values = [];
        for (let y = top; y < bottom; y += 1) {
            for (let x = left; x < right; x += 1) values.push(gray(x, y));
        }
        values.sort((a, b) => a - b);
        const background = values[Math.floor(0.2 * values.length)];
        return { background, contrast: values[Math.floor(high * values.length)] - background };
    };
    const text = region(32, 628, 82, 666, 0.96);
    const patch = region(10, 630, 24, 661, 0.94);
    if (
        text.contrast < markPolicy.minimumTextContrast ||
        patch.background > markPolicy.maximumBackground
    )
        return unknown;
    if (patch.contrast <= markPolicy.blankContrast) return { status: "absent" };
    if (patch.contrast < markPolicy.minimumMarkContrast) return unknown;
    const correlation = bestCorrelation(gray);
    return {
        status: correlation >= markPolicy.minimumCorrelation ? "present" : "unknown",
        correlation
    };
};

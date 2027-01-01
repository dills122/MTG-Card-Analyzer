// Adapted from image-fingerprint (MIT). See src/image-processing/NOTICE.
// Score bright, nearly neutral pixels before any lighting correction.
// Average over overlapping 8 × 8 windows so small printed highlights and
// individual white strokes rarely trigger a warning.
const highlights = (data) => {
    const scores = new Float32Array(122 * 170);
    for (let y = 0; y < 680; y++) {
        for (let x = 0; x < 488; x++) {
            const i = (y * 488 + x) * 4;
            const r = data[i],
                g = data[i + 1],
                b = data[i + 2];
            const low = Math.min(r, g, b);
            if (data[i + 3] === 255)
                scores[(y >> 2) * 122 + (x >> 2)] += low - (Math.max(r, g, b) - low) / 2;
        }
    }
    // Leave a zero margin so adjacent rows cannot wrap during the flood fill.
    const mask = new Uint8Array(123 * 171);
    for (let y = 0; y < 169; y++) {
        for (let x = 0; x < 121; x++) {
            const i = y * 122 + x;
            const mean = (scores[i] + scores[i + 1] + scores[i + 122] + scores[i + 123]) / 64;
            if (mean >= 232) mask[(y + 1) * 123 + x + 1] = Math.floor(mean);
        }
    }
    return mask;
};

// The caller rectifies directly from the original frame at a fixed size.
// Boxes describe suspect regions in those coordinates, never replacement pixels.
export const detectGlare = ({ data, width, height }) => {
    if (width !== 488 || height !== 680 || data.length !== width * height * 4) {
        throw new RangeError("Expected a rectified 488 × 680 RGBA card");
    }
    const mask = highlights(data);
    const regions = [];
    const neighbors = [-124, -123, -122, -1, 1, 122, 123, 124];
    for (let i = 0; i < mask.length; i++) {
        if (!mask[i]) continue;
        const queue = [i];
        let peak = mask[i];
        mask[i] = 0;
        let left = width,
            top = height,
            right = 0,
            bottom = 0;
        for (let j = 0; j < queue.length; j++) {
            const x = ((queue[j] % 123) - 1) * 4;
            const y = (Math.floor(queue[j] / 123) - 1) * 4;
            left = Math.min(left, x);
            right = Math.max(right, x + 8);
            top = Math.min(top, y);
            bottom = Math.max(bottom, y + 8);
            for (const delta of neighbors) {
                const next = queue[j] + delta;
                if (!mask[next]) continue;
                peak = Math.max(peak, mask[next]);
                mask[next] = 0;
                queue.push(next);
            }
        }
        // A narrow streak can obscure the normally dark border. In the
        // illustration require a larger continuous hotspot.
        const border = left < 16 || top < 16 || right > width - 16 || bottom > height - 16;
        if (queue.length >= 48 || (border && peak >= 240 && queue.length >= 6)) {
            regions.push({ left, top, right, bottom });
        }
    }
    const obscuresMark = regions.some(
        (r) => r.left < 82 && r.top < 666 && r.right > 6 && r.bottom > 626
    );
    return { regions, obscuresMark };
};

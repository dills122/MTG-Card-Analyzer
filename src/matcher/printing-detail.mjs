// Adapted from image-fingerprint (MIT). See src/image-processing/NOTICE.
// Coordinates are [left, top, right, bottom) in the pinned
// 488 x 680 reference scans. Only the reference frame selects the windows.
export const windows = {
    1997: {
        symbol: [401, 378, 438, 405],
        collector: [302, 628, 367, 647],
        year: [129, 628, 203, 647]
    },
    2003: {
        symbol: [398, 387, 447, 415],
        collector: [238, 638, 303, 655],
        year: [82, 638, 138, 655]
    },
    2015: {
        symbol: [413, 388, 452, 417],
        collector: [30, 635, 88, 662],
        year: [308, 635, 358, 662]
    }
};

export const printingPolicy = Object.freeze({
    windows,
    radius: 7,
    minimumCoverage: 0.85,
    minimumRms: 10,
    contradiction: 0.45,
    minimumRegion: 0.7,
    meanAgreement: 0.84,
    singleAgreement: 0.9
});

const sample = ({ width, height, data }, x, y) => {
    if (x < 0 || y < 0 || x >= width - 1 || y >= height - 1) return NaN;
    const i = Math.floor(x);
    const j = Math.floor(y);
    const dx = x - i;
    const dy = y - j;
    const offset = j * width + i;
    return (
        (1 - dy) * ((1 - dx) * data[offset] + dx * data[offset + 1]) +
        dy * ((1 - dx) * data[offset + width] + dx * data[offset + width + 1])
    );
};

// Compare horizontal luminance differences across strokes. This cancels
// constant exposure shifts and horizontal frame lines. Project once into
// reference space, then allow a few pixels of residual registration error.
export const strokeCorrelation = (source, query, transform, [left, top, right, bottom]) => {
    const { radius, minimumCoverage, minimumRms } = printingPolicy;
    const { scale, translationX, translationY } = transform;
    const width = right - left;
    const height = bottom - top;
    const stride = width + 2 * radius;
    const aligned = new Float32Array(stride * (height + 2 * radius));
    for (let y = -radius; y < height + radius; y += 1) {
        const qy = (top + y + 0.5 - translationY) / scale - 0.5;
        for (let x = -radius; x < width + radius; x += 1) {
            const qx = (left + x + 0.5 - translationX) / scale - 0.5;
            aligned[(y + radius) * stride + x + radius] =
                sample(query, qx + 2 / scale, qy) - sample(query, qx - 2 / scale, qy);
        }
    }

    const edges = new Float32Array(width * height);
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            const index = (top + y) * source.width + left + x;
            edges[y * width + x] = source.data[index + 2] - source.data[index - 2];
        }
    }
    // Find the best local shift first. If it clips the window, abstain instead
    // of choosing a worse offset merely because it meets the visibility floor.
    let best = null;
    let support = 0;
    for (let dy = 0; dy <= 2 * radius; dy += 1) {
        for (let dx = 0; dx <= 2 * radius; dx += 1) {
            let count = 0;
            let dot = 0;
            let aa = 0;
            let bb = 0;
            for (let y = 0; y < height; y += 1) {
                const offset = (y + dy) * stride + dx;
                for (let x = 0; x < width; x += 1) {
                    const b = aligned[offset + x];
                    if (!Number.isFinite(b)) continue;
                    const a = edges[y * width + x];
                    aa += a * a;
                    bb += b * b;
                    dot += a * b;
                    count += 1;
                }
            }
            if (count < width * height * 0.5 || Math.min(aa, bb) < count * minimumRms ** 2)
                continue;
            const score = dot / Math.sqrt(aa * bb);
            if (best === null || score > best) {
                best = score;
                support = count;
            }
        }
    }
    return support >= width * height * minimumCoverage ? best : null;
};

export const verifyPrintingDetail = (source, query, transform, frame) => {
    const empty = { status: "insufficient-evidence", symbol: null, collector: null, year: null };
    const { symbol, collector, year } = windows[frame];
    const scores = {
        symbol: strokeCorrelation(source, query, transform, symbol),
        collector: strokeCorrelation(source, query, transform, collector),
        year: strokeCorrelation(source, query, transform, year)
    };
    const measured = Object.values(scores).filter((score) => score !== null);
    const { contradiction, minimumRegion, meanAgreement, singleAgreement } = printingPolicy;
    // A copyright year can contradict a candidate, but cannot identify one.
    if (measured.some((score) => score < contradiction)) return { status: "no-match", ...scores };
    if (scores.symbol === null && scores.collector === null) return { ...empty, ...scores };
    const mean = measured.reduce((sum, score) => sum + score, 0) / measured.length;
    const threshold = measured.length === 1 ? singleAgreement : meanAgreement;
    const supported = mean >= threshold && Math.min(...measured) >= minimumRegion;
    return { status: supported ? "match" : "insufficient-evidence", ...scores };
};

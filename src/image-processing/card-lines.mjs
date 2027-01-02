// Adapted from image-fingerprint (MIT). See src/image-processing/NOTICE.
// Vote for lines s = m*t + b in preview coordinates, then refit nearby
// points by least squares. The sleeve search is nearly upright. A visible
// card border can supply enough votes for steeper lines on a playmat.
export const sleeve = {
    slope: 20,
    increment: 1,
    minFraction: 0.1,
    spacing: 18,
    slopeSpacing: Infinity,
    limit: 6,
    divergence: 0.1
};
export const border = {
    slope: 100,
    increment: 2,
    minFraction: 0.065,
    spacing: 9,
    slopeSpacing: 0.1,
    limit: 12,
    divergence: 0.35
};

export const fitLines = (points, length, span, profile) => {
    const minimum = length * profile.minFraction;
    if (points.length < minimum) return [];
    const peaks = [];
    const shift = Math.ceil((length * profile.slope) / 100);
    const bins = new Uint16Array(span + 2 * shift + 1);
    for (let k = -profile.slope; k <= profile.slope; k += profile.increment) {
        const m = k / 100;
        bins.fill(0);
        for (const p of points) bins[shift + Math.round(p.s - m * p.t)]++;
        for (let i = 1; i < bins.length - 1; i++) {
            const votes = bins[i - 1] + bins[i] + bins[i + 1];
            if (votes > minimum && bins[i] >= bins[i - 1] && bins[i] > bins[i + 1]) {
                peaks.push({ m, b: i - shift, votes });
            }
        }
    }
    const lines = [];
    for (const { m, b } of peaks.sort((a, b) => b.votes - a.votes)) {
        // Suppress repeated peaks at the same midline before testing quads.
        if (
            lines.some(
                (l) =>
                    Math.abs(l.b - b + ((l.m - m) * length) / 2) < profile.spacing &&
                    Math.abs(l.m - m) < profile.slopeSpacing
            )
        )
            continue;
        let n = 0,
            x = 0,
            y = 0,
            xx = 0,
            xy = 0;
        for (const { t, s } of points) {
            if (Math.abs(m * t + b - s) > 1.75) continue;
            n++;
            x += t;
            y += s;
            xx += t * t;
            xy += t * s;
        }
        const slope = (n * xy - x * y) / (n * xx - x * x);
        if (Math.abs(slope) <= (profile.slope + 2) / 100)
            lines.push({ m: slope, b: (y - slope * x) / n });
        if (lines.length === profile.limit) break;
    }
    return lines;
};

const corner = (v, h, step) => {
    const x = (v.b + v.m * h.b) / (1 - v.m * h.m);
    return { x: x * step, y: (h.b + h.m * x) * step };
};

export function* outlines(left, right, top, bottom, step, profile) {
    for (const l of left)
        for (const r of right) {
            if (Math.abs(l.m - r.m) > profile.divergence) continue;
            for (const t of top) {
                // Horizontal and vertical edges should be approximately perpendicular.
                if (Math.abs(t.m + (l.m + r.m) / 2) > 0.5) continue;
                for (const b of bottom) {
                    if (Math.abs(t.m - b.m) > profile.divergence) continue;
                    yield [
                        corner(l, t, step),
                        corner(r, t, step),
                        corner(r, b, step),
                        corner(l, b, step)
                    ];
                }
            }
        }
}

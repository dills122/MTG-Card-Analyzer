// Adapted from image-fingerprint (MIT). See src/image-processing/NOTICE.
import { detectCard } from "./card-camera.mjs";

// Sample along the inward normal. The sleeve must be more colorful than
// both the background and the dark card border. A brightness edge alone
// could just be a shadow. Group the dominant RGB channels into six hues.
const rimHue = (data, i, stride) => {
    const rim = i - stride,
        inside = i + stride,
        far = i - 4 * stride;
    if (data[rim + 3] !== 255 || data[inside + 3] !== 255 || data[far + 3] !== 255) return 0;
    const r = data[rim],
        g = data[rim + 1],
        b = data[rim + 2];
    const lo = Math.min(r, g, b),
        hi = Math.max(r, g, b);
    if (hi - lo < 9 || Math.max(data[inside], data[inside + 1], data[inside + 2]) > 160) return 0;
    if (r + g + b < data[inside] + data[inside + 1] + data[inside + 2] - 20) return 0;
    const mid = (hi + lo) / 2;
    const hue = (r > mid ? 1 : 0) + (g > mid ? 2 : 0) + (b > mid ? 4 : 0);
    // For a secondary color, measure the deficit of its complementary channel.
    const axis = hue === 1 || hue === 6 ? 0 : hue === 2 || hue === 5 ? 1 : 2;
    const sign = hue === 1 << axis ? 1 : -1;
    const excess = (p) => sign * (3 * data[p + axis] - data[p] - data[p + 1] - data[p + 2]);
    const color = excess(rim);
    return color - excess(inside) >= 9 && color - excess(far) >= 10 ? hue : 0;
};

// Vote for lines s = m*t + b in preview coordinates, then refit nearby
// points by least squares. Restrict the search to nearly upright cards.
const fitLines = (points, length, span) => {
    if (points.length < length * 0.1) return [];
    const peaks = [];
    const bins = new Uint16Array(span + length);
    const shift = Math.floor(length / 2);
    for (let k = -20; k <= 20; k++) {
        const m = k / 100;
        bins.fill(0);
        for (const p of points) bins[shift + Math.round(p.s - m * p.t)]++;
        for (let i = 1; i < bins.length - 1; i++) {
            const votes = bins[i - 1] + bins[i] + bins[i + 1];
            if (votes > length * 0.1 && bins[i] >= bins[i - 1] && bins[i] > bins[i + 1]) {
                peaks.push({ m, b: i - shift, votes });
            }
        }
    }
    const lines = [];
    for (const { m, b } of peaks.sort((a, b) => b.votes - a.votes)) {
        // Suppress repeated peaks at the same midline before testing quads.
        if (lines.some((l) => Math.abs(l.b - b + ((l.m - m) * length) / 2) < 18)) continue;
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
        if (Math.abs(slope) <= 0.22) lines.push({ m: slope, b: (y - slope * x) / n });
        if (lines.length === 6) break;
    }
    return lines;
};

const sides = ({ data, width, height }, step, vertical, sign) => {
    const length = Math.floor((vertical ? height : width) / step);
    const span = Math.floor((vertical ? width : height) / step);
    const stride = 4 * sign * 2 * step * (vertical ? 1 : width);
    const groups = Array.from({ length: 6 }, () => []);
    for (let t = 0; t < length; t++) {
        for (let s = 8; s < span - 8; s++) {
            const x = Math.floor((0.5 + (vertical ? s : t)) * step);
            const y = Math.floor((0.5 + (vertical ? t : s)) * step);
            const hue = rimHue(data, 4 * (x + y * width), stride);
            if (hue) groups[hue - 1].push({ t: t + 0.5, s: s + 0.5 });
        }
    }
    return groups.map((points) => fitLines(points, length, span));
};

const corner = (v, h, step) => {
    const x = (v.b + v.m * h.b) / (1 - v.m * h.m);
    return { x: x * step, y: (h.b + h.m * x) * step };
};

const support = ({ data, width, height }, q, step, hue) => {
    const margin = 9 * step;
    if (
        q.some(
            (p) => p.x < margin || p.x >= width - margin || p.y < margin || p.y >= height - margin
        )
    )
        return 0;
    const w = (q[1].x + q[2].x - q[0].x - q[3].x) / 2;
    const h = (q[2].y + q[3].y - q[0].y - q[1].y) / 2;
    // A near-frontal card should retain roughly the 488:680 aspect ratio.
    if (h <= 0 || w * h < width * height * 0.08 || w < h * 0.63 || w > h * 0.81) return 0;
    // Require a continuous dark, near-neutral inner border on every side.
    // One rim can be partially hidden by fingers or reflections.
    let total = 0,
        strong = 0;
    for (const [i, p] of q.entries()) {
        const next = q[(i + 1) % 4];
        const delta = 4 * step * [width, -1, -width, 1][i];
        let count = 0,
            dark = 0;
        for (let j = 0; j < 64; j++) {
            const t = (j + 0.5) / 64;
            const x = Math.floor(p.x + t * (next.x - p.x));
            const y = Math.floor(p.y + t * (next.y - p.y));
            const offset = 4 * (x + y * width);
            const k = offset + 3 * delta;
            const hi = Math.max(data[k], data[k + 1], data[k + 2]);
            const lo = Math.min(data[k], data[k + 1], data[k + 2]);
            if (data[k + 3] === 255 && hi < 135 && hi - lo < 25) dark++;
            if (
                rimHue(data, offset, 2 * delta) === hue ||
                rimHue(data, offset + delta, 2 * delta) === hue ||
                rimHue(data, offset - delta, 2 * delta) === hue
            )
                count++;
        }
        if (dark < 38 || count < 6) return 0;
        if (count >= 20) strong++;
        total += count;
    }
    return strong >= 3 && total > 128 ? total : 0;
};

export const detectCapture = (image) => {
    const initial = detectCard(image);
    if (initial.reason !== "no-complete-boundary") return initial;
    // Retain native samples up through the standard scan height. Halving
    // a 500 px capture can put the inner border samples inside the artwork.
    const longest = Math.max(image.width, image.height);
    const step = longest <= 680 ? 1 : Math.ceil(longest / 480);
    const left = sides(image, step, true, 1),
        right = sides(image, step, true, -1);
    const top = sides(image, step, false, 1),
        bottom = sides(image, step, false, -1);
    const candidates = [];
    for (let i = 0; i < left.length; i++) {
        for (const l of left[i])
            for (const r of right[i]) {
                if (Math.abs(l.m - r.m) > 0.1) continue;
                for (const t of top[i])
                    for (const b of bottom[i]) {
                        if (Math.abs(t.m - b.m) > 0.1) continue;
                        const q = [
                            corner(l, t, step),
                            corner(r, t, step),
                            corner(r, b, step),
                            corner(l, b, step)
                        ];
                        const score = support(image, q, step, i + 1);
                        if (score) candidates.push({ corners: q, score });
                    }
            }
    }
    if (!candidates.length) return initial;
    // Nearby line fits can describe the same rim. Never choose between
    // spatially distinct outlines by comparing their scores.
    const { corners } = candidates.sort((a, b) => b.score - a.score)[0];
    const tolerance = (corners[1].x - corners[0].x) * 0.1;
    for (const other of candidates) {
        const squared = other.corners.map(
            (p, i) => (p.x - corners[i].x) ** 2 + (p.y - corners[i].y) ** 2
        );
        if (Math.sqrt(squared.reduce((a, b) => a + b) / 4) > tolerance) {
            return { status: "insufficient-evidence", reason: "multiple-cards" };
        }
    }
    return { status: "detected", source: "sleeve", corners };
};

// Adapted from image-fingerprint (MIT). See src/image-processing/NOTICE.
// One upright, dark-bordered card on a lighter surface. All coordinates are
// in the original oriented image, with the first pixel centered at (0.5, 0.5).
const turn = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
export const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
const convex = (points) =>
    points.length === 4 &&
    points.every((a, i) => turn(a, points[(i + 1) % 4], points[(i + 2) % 4]) > 1);

const hull = (points) => {
    const half = (ordered) => {
        const chain = [];
        for (const p of ordered) {
            while (chain.length > 1 && turn(chain.at(-2), chain.at(-1), p) <= 0) chain.pop();
            chain.push(p);
        }
        return chain.slice(0, -1);
    };
    points.sort((a, b) => a.x - b.x || a.y - b.y);
    return [...half(points), ...half(points.reverse())];
};

// Simplify the silhouette to four sides. Rounded corners get replaced by
// intersections of fitted edge lines in the full-resolution refinement.
const quadrilateral = (points) => {
    const q = hull(points);
    while (q.length > 4) {
        let weakest = Infinity;
        let index = 0;
        for (let i = 0; i < q.length; i += 1) {
            const area = turn(q.at(i - 1), q[i], q[(i + 1) % q.length]);
            if (area < weakest) {
                index = i;
                weakest = area;
            }
        }
        q.splice(index, 1);
    }
    if (!convex(q)) return null;
    // The upper edge has the highest midpoint in the upright camera view.
    const midpoints = q.map((p, i) => p.y + q[(i + 1) % 4].y);
    const start = midpoints.indexOf(Math.min(...midpoints));
    return q.slice(start).concat(q.slice(0, start));
};

export const plausible = (q, width, height, maximumArea = 0.92) => {
    if (!q || !convex(q)) return false;
    const sides = q.map((p, i) => distance(p, q[(i + 1) % 4]));
    const ratio = (sides[0] + sides[2]) / (sides[1] + sides[3]);
    if (ratio < 0.47 || ratio > 1.05 || Math.min(...sides) < 0.32 * Math.max(...sides))
        return false;
    const area = (turn(q[0], q[1], q[2]) + turn(q[2], q[3], q[0])) / 2;
    return area >= width * height * 0.06 && area <= width * height * maximumArea;
};

const gray = (data, offset) =>
    (data[offset] * 77 + data[offset + 1] * 150 + data[offset + 2] * 29) >> 8;

const samplePreview = ({ data, width, height }) => {
    const step = Math.ceil(Math.max(width, height) / 540);
    const w = Math.floor(width / step);
    const h = Math.floor(height / step);
    const mask = new Uint8Array(w * h);
    const border = [];
    for (let y = 0; y < h; y += 1) {
        for (let x = 0; x < w; x += 1) {
            const value = gray(
                data,
                4 * (Math.floor((y + 0.5) * step) * width + Math.floor((x + 0.5) * step))
            );
            mask[y * w + x] = value;
            if (x === 0 || x === w - 1 || y === 0 || y === h - 1) border.push(value);
        }
    }
    const threshold = 0.8 * border.sort((a, b) => a - b)[Math.floor(border.length / 2)];
    return { mask, threshold, step, w, h };
};

// Find connected dark regions on a bounded preview. Only row extremes can
// contribute to the hull. Include narrow borders even on light card faces.
function* silhouettes(image) {
    const { width, height } = image;
    const { mask, threshold, step, w, h } = samplePreview(image);
    const queue = new Int32Array(mask.length);
    for (let i = 0; i < mask.length; i += 1) {
        if (mask[i] >= threshold) continue;
        let end = 1;
        queue[0] = i;
        mask[i] = 255;
        for (let j = 0; j < end; j += 1) {
            const x = queue[j] % w;
            const y = Math.floor(queue[j] / w);
            for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v += 1) {
                for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u += 1) {
                    const k = v * w + u;
                    if (mask[k] >= threshold) continue;
                    mask[k] = 255;
                    queue[end++] = k;
                }
            }
        }
        if (end < 0.005 * w * h) continue;
        const left = new Int32Array(h).fill(w);
        const right = new Int32Array(h).fill(-1);
        for (let j = 0; j < end; j += 1) {
            const x = queue[j] % w;
            const y = Math.floor(queue[j] / w);
            left[y] = Math.min(x, left[y]);
            right[y] = Math.max(x, right[y]);
        }
        const points = [];
        for (let y = 0; y < h; y += 1) {
            if (right[y] < 0) continue;
            for (const x of [left[y], right[y]])
                points.push({ x: (x + 0.5) * step, y: (y + 0.5) * step });
        }
        const q = quadrilateral(points);
        if (plausible(q, width, height)) yield q;
    }
}

// Scan perpendicular to each side for the exterior light-to-dark step.
// Refit after discarding outlying samples from shadows and printed artwork.
const fitSide = ({ width, height, data }, a, b, searchRadius) => {
    const length = distance(a, b);
    const ux = (b.x - a.x) / length;
    const uy = (b.y - a.y) / length;
    const radius = searchRadius ?? Math.max(6, Math.round(length * 0.1));
    const points = [];
    for (let i = 0; i < 64; i += 1) {
        const t = (i + 8.5) / 80;
        const x = a.x + t * (b.x - a.x);
        const y = a.y + t * (b.y - a.y);
        const value = (d) => {
            const px = Math.floor(x - d * uy);
            const py = Math.floor(y + d * ux);
            return px < 0 || py < 0 || px >= width || py >= height
                ? NaN
                : gray(data, 4 * (py * width + px));
        };
        let peak = 15;
        let offset;
        // Follow the first strong transition inward. Text and the inner artwork
        // border can have greater contrast than the outer edge of the card.
        for (let d = -radius; d <= radius; d += 1) {
            const contrast = value(d - 2) - value(d + 2);
            if (offset !== undefined && contrast < peak * 0.5) break;
            if (contrast > peak) {
                peak = contrast;
                offset = d;
            }
        }
        if (offset === undefined) continue;
        // Center the transition even when multiple neighboring samples have
        // the same contrast along a sharp edge.
        let weight = 0;
        let moment = 0;
        for (let d = offset - 3; d <= offset + 3; d += 1) {
            const gradient = value(d) - value(d + 1);
            if (!(gradient > 0)) continue;
            weight += gradient;
            moment += (d + 0.5) * gradient;
        }
        if (weight) points.push({ t, offset: moment / weight });
    }
    const line = (samples) => {
        let x = 0,
            y = 0,
            xx = 0,
            xy = 0;
        for (const { t, offset } of samples) {
            x += t;
            y += offset;
            xx += t * t;
            xy += t * offset;
        }
        const n = samples.length;
        const slope = (n * xy - x * y) / (n * xx - x * x);
        const intercept = (y - slope * x) / n;
        return (t) => intercept + slope * t;
    };
    if (points.length < 40) return null;
    // Choose a consensus line from widely separated samples. A single
    // least-squares pass can be pulled toward an edge of a cast shadow.
    let kept = [];
    for (let i = 0; i < points.length; i += 4) {
        for (let j = i + 20; j < points.length; j += 4) {
            const initial = line([points[i], points[j]]);
            const inliers = points.filter((p) => Math.abs(p.offset - initial(p.t)) <= 4);
            if (inliers.length > kept.length) kept = inliers;
        }
    }
    if (kept.length < 40) return null;
    const fit = line(kept);
    const move = (p, d) => ({ x: p.x - uy * d, y: p.y + ux * d });
    return [move(a, fit(0)), move(b, fit(1))];
};

const intersection = ([a, b], [c, d]) => {
    const t = turn(c, d, a) / (turn(c, d, a) - turn(c, d, b));
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
};

export function refineCorners(image, q, searchRadius) {
    const lines = q.map((p, i) => fitSide(image, p, q[(i + 1) % 4], searchRadius));
    if (lines.includes(null)) return null;
    return lines.map((line, i) => intersection(lines.at(i - 1), line));
}

export const detectCard = (image) => {
    const { width, height } = image;
    const abstain = (reason) => ({ status: "insufficient-evidence", reason });
    let corners;
    const missing = abstain("no-complete-boundary");
    for (const q of silhouettes(image)) {
        const refined = refineCorners(image, q);
        if (!plausible(refined, width, height)) continue;
        if (refined.some((p) => p.x < 1 || p.y < 1 || p.x > width - 1 || p.y > height - 1)) {
            // A line fit that extends off camera is evidence against using
            // an interior rectangle as the card border.
            missing.clipped = true;
            continue;
        }
        if (corners) return abstain("multiple-cards");
        corners = refined;
    }
    return corners ? { status: "detected", corners } : missing;
};

// Map the unit square back into the camera frame. The projective denominator
// straightens converging edges. Sample the original pixels exactly once.
export const rectifyCard = (image, corners, width, height) => {
    const { data, width: w, height: h } = image;
    if (!convex(corners) || corners.some((p) => p.x < 0 || p.y < 0 || p.x > w || p.y > h)) {
        throw new RangeError("Expected four clockwise corners inside the frame");
    }
    if (![width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 4096)) {
        throw new RangeError("Invalid rectification dimensions");
    }
    const [a, b, c, d] = corners;
    const divisor = turn(c, b, d);
    const g = turn(a, c, d) / -divisor - 1;
    const k = turn(a, b, c) / -divisor - 1;
    const bx = b.x * (1 + g) - a.x;
    const by = b.y * (1 + g) - a.y;
    const dx = d.x * (1 + k) - a.x;
    const dy = d.y * (1 + k) - a.y;
    const output = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
        const v = (y + 0.5) / height;
        for (let x = 0; x < width; x += 1) {
            const u = (x + 0.5) / width;
            const denominator = 1 + g * u + k * v;
            const px = Math.max(0, Math.min(w - 1, (a.x + bx * u + dx * v) / denominator - 0.5));
            const py = Math.max(0, Math.min(h - 1, (a.y + by * u + dy * v) / denominator - 0.5));
            const x0 = Math.min(w - 2, Math.floor(px));
            const y0 = Math.min(h - 2, Math.floor(py));
            const fx = px - x0,
                fy = py - y0;
            for (let i = 0; i < 4; i += 1) {
                const j = 4 * (y0 * w + x0) + i;
                const l = j + 4 * w;
                output[4 * (y * width + x) + i] = Math.round(
                    (1 - fy) * ((1 - fx) * data[j] + fx * data[j + 4]) +
                        fy * ((1 - fx) * data[l] + fx * data[l + 4])
                );
            }
        }
    }
    return { format: "rgba8", width, height, data: output };
};

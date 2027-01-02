import { distance, plausible, refineCorners } from "./card-camera.mjs";
import { border, fitLines, outlines } from "./card-lines.mjs";

const brightest = (data, p) => Math.max(data[p], data[p + 1], data[p + 2]);
const neutral = (data, p, limit = 165, spread = 27) => {
    const high = brightest(data, p);
    return (
        data[p + 3] === 255 &&
        high <= limit &&
        high - Math.min(data[p], data[p + 1], data[p + 2]) <= spread
    );
};
const change = (data, p, q) =>
    Math.max(
        Math.abs(data[p] - data[q]),
        Math.abs(data[p + 1] - data[q + 1]),
        Math.abs(data[p + 2] - data[q + 2])
    );

// A printed playmat can connect the frame to the background in a dark
// silhouette. Vote for local transitions into a narrow, uniform neutral band.
function sides({ data, width, height }, step, vertical, sign) {
    const length = Math.floor((vertical ? height : width) / step);
    const span = Math.floor((vertical ? width : height) / step);
    const stride = 4 * sign * step * (vertical ? 1 : width);
    const points = [];
    for (let t = 0; t < length; t++) {
        for (let s = 3; s < span - 3; s++) {
            const x = Math.floor(((vertical ? s : t) + 0.5) * step);
            const y = Math.floor(((vertical ? t : s) + 0.5) * step);
            const p = 4 * (y * width + x);
            if (!neutral(data, p) || data[p - stride + 3] !== 255 || data[p + stride + 3] !== 255)
                continue;
            if (
                change(data, p, p - stride) < 26 ||
                change(data, p, p + stride) > 17 ||
                change(data, p, p + 2 * stride) > 23
            )
                continue;
            points.push({ t: t + 0.5, s: s + 0.5 - sign * 0.5 });
        }
    }
    return fitLines(points, length, span, border);
}

function cardWidth({ width, height }, q, step) {
    if (q[0].x >= q[1].x || q[0].y >= q[3].y) return 0;
    if (q.some((p) => p.x < step || p.y < step || p.x > width - step || p.y > height - step))
        return 0;
    // Only try this fallback when there is plenty of surrounding scene.
    // Near the frame edges the artwork itself can form a convincing box.
    if (!plausible(q, width, height, 0.5)) return 0;
    const [top, right, bottom, left] = q.map((p, i) => distance(p, q[(i + 1) % 4]));
    const ratio = (top + bottom) / (left + right);
    if (
        ratio < 0.54 ||
        ratio > 0.94 ||
        Math.min(top, bottom) < 0.68 * Math.max(top, bottom) ||
        Math.min(left, right) < 0.68 * Math.max(left, right)
    )
        return 0;
    return (top + bottom) / 2;
}

// Recheck at full resolution. Sample perpendicular to the proposed edge,
// using the card width to put samples on both sides of a possible sleeve.
function support({ data, width, height }, a, b, scale) {
    const dx = b.x - a.x,
        dy = b.y - a.y;
    const unit = scale / Math.hypot(dx, dy);
    let dark = 0,
        edges = 0,
        lighter = 0,
        face = 0;
    for (let j = 0; j < 48; j++) {
        const t = (j + 2.5) / 52;
        const pixel = (d) => {
            const x = Math.floor(a.x + t * dx - d * dy * unit),
                y = Math.floor(a.y + t * dy + d * dx * unit);
            return x < 0 || y < 0 || x >= width || y >= height ? -4 : 4 * (y * width + x);
        };
        const p = pixel(0.01),
            near = pixel(-0.009),
            outside = pixel(-0.025);
        if (!neutral(data, p, 170, 32) || data[near + 3] !== 255 || data[outside + 3] !== 255)
            continue;
        dark++;
        if (Math.max(change(data, p, near), change(data, p, outside)) > 25) edges++;
        if (Math.max(brightest(data, near), brightest(data, outside)) > brightest(data, p) + 20)
            lighter++;
        if (change(data, p, pixel(0.1)) >= 36) face++;
    }
    return { dark, edges, lighter, face };
}

function score(image, q, scale) {
    let total = 0,
        lightSides = 0,
        face = 0;
    for (const [i, a] of q.entries()) {
        const side = support(image, a, q[(i + 1) % 4], scale);
        if (side.dark < 24 || side.edges < 20) return 0;
        total += side.dark + side.edges;
        if (side.lighter >= 24) lightSides++;
        face += side.face;
    }
    // One edge may cross a shadow. Require a contrasting face to exclude
    // solid rectangles and strong border evidence across the whole outline.
    return lightSides >= 3 && face >= 70 && total >= 320 ? total : 0;
}

export function detectBorder(image) {
    const step = Math.ceil(Math.max(image.width, image.height) / 680);
    const left = sides(image, step, true, 1),
        right = sides(image, step, true, -1);
    const top = sides(image, step, false, 1),
        bottom = sides(image, step, false, -1);
    let best;
    for (const q of outlines(left, right, top, bottom, step, border)) {
        const scale = cardWidth(image, q, step);
        if (!scale) continue;
        const strength = score(image, q, scale);
        if (!strength) continue;
        const center = { x: (q[0].x + q[2].x) / 2, y: (q[0].y + q[2].y) / 2 };
        // Collapse nearby fits of one border. Never pick between two cards.
        if (best && distance(center, best.center) > 0.5 * Math.min(scale, best.scale)) {
            return { status: "insufficient-evidence", reason: "multiple-cards" };
        }
        if (!best || strength > best.strength) best = { strength, center, scale, corners: q };
    }
    if (!best) return;
    // Refine only within two preview pixels. A broad search can snap the
    // lines to the playmat or sleeve instead of the supported border.
    const refined = refineCorners(image, best.corners, 2 * step);
    const scale = refined && cardWidth(image, refined, step);
    const stable =
        scale &&
        refined.every((p, i) => distance(p, best.corners[i]) <= 4 * step) &&
        score(image, refined, scale);
    return { status: "detected", source: "border", corners: stable ? refined : best.corners };
}

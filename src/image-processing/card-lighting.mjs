// Adapted from image-fingerprint (MIT). See src/image-processing/NOTICE.
// A single dark-bordered, upright card with a light text box.
// Estimate the response once per capture, independently of the candidate scans.
export const lightingPolicy = Object.freeze({
    shadow: 30,
    white: 248,
    minimumRange: 64,
    maximumGain: 2,
    maximumGamma: 1.8,
    maximumBalance: 1.08,
    maximumChroma: 1.25
});

const clamp = (x, min, max) => Math.min(max, Math.max(min, x));
const byte = (x) => clamp(Math.round(x), 0, 255);
const luma = (r, g, b) => Math.round((r + 2 * g + b) / 4);

const percentile = (histogram, rank) => {
    let count = 0;
    return histogram.findIndex((bin) => (count += bin) >= rank);
};

// A clipped highlight gain can be a real cast or the color of the card.
// Only reconsider it when fewer than a quarter of the bright samples
// become neutral. Skip sparse highlights and stay clear of the frame.
function hasColoredHighlights({ width, height, data }, high, gains) {
    let bright = 0,
        neutral = 0;
    for (let y = 0; y < 48; y++) {
        const py = Math.floor(height * (0.04 + (0.92 * (y + 0.5)) / 48));
        for (let x = 0; x < 32; x++) {
            const px = Math.floor(width * (0.04 + (0.92 * (x + 0.5)) / 32));
            const i = 4 * (py * width + px);
            const value = luma(data[i], data[i + 1], data[i + 2]);
            if (value < 0.85 * high) continue;
            bright++;
            const r = data[i] * gains[0],
                g = data[i + 1] * gains[1],
                b = data[i + 2] * gains[2];
            if (Math.max(r, g, b) - Math.min(r, g, b) <= 0.08 * value) neutral++;
        }
    }
    return bright >= 16 && neutral * 4 < bright;
}

const median = (values) => {
    values.sort((a, b) => a - b);
    const middle = Math.floor(values.length / 2);
    return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
};

function channelMedians(samples) {
    return [0, 1, 2].map((c) => median(samples.map((s) => s[c])));
}

// Treat each side as one vote. A sleeve, a patch of glare or a shadow
// on a single edge should not dominate the other three.
function borderBalance({ data, width, height }) {
    const sides = [[], [], [], []];
    const short = Math.min(width, height);
    const depths = [0.012, 0.02, 0.028].map((f) => Math.round(short * f));
    const sample = (side, x, y) => {
        const p = 4 * (y * width + x);
        const r = data[p],
            g = data[p + 1],
            b = data[p + 2];
        const gray = (r + 2 * g + b) / 4;
        // Black clipping, white edges and colored sleeves provide no
        // reliable neutral reference. Dampen gain estimates in shadows.
        if (data[p + 3] !== 255 || gray < 16 || gray > 104) return;
        if (Math.max(r, g, b) - Math.min(r, g, b) > Math.min(16, gray * 0.32)) return;
        side.push([r, g, b].map((v) => 1 + (gray - v) / Math.max(32, v)));
    };
    // Sample inside the dark printed band, away from the rounded corners.
    const positions = 40;
    for (let i = 0; i < positions; i++) {
        const t = 0.12 + ((i + 0.5) * 0.76) / positions;
        const x = Math.floor(width * t),
            y = Math.floor(height * t);
        for (const d of depths) {
            sample(sides[0], d, y);
            sample(sides[1], width - 1 - d, y);
            sample(sides[2], x, d);
            sample(sides[3], x, height - 1 - d);
        }
    }
    const votes = sides
        .filter((samples) => samples.length > (positions * depths.length) / 2)
        .map(channelMedians);
    if (votes.length < 3) return null;
    const center = channelMedians(votes);
    const consistent = votes.filter((gains) =>
        gains.every((v, c) => Math.abs(v - center[c]) <= 0.06)
    );
    if (consistent.length < 3) return null;
    // A second estimate that also clips offers no stronger evidence.
    const limit = lightingPolicy.maximumBalance;
    const gains = channelMedians(consistent);
    return gains.every((g) => g > 1 / limit && g < limit) ? gains : null;
}

export const normalizeCardLighting = (pixels) => {
    const { data, width, height } = pixels;
    const skip = (reason) => ({ pixels, correction: { applied: false, reason } });
    if (width < 64 || height < 64 || data.length !== width * height * 4) return skip("size");
    // Skip the outside 2% to avoid white tabletop leaking in at the cut edges.
    const insetX = Math.round(width * 0.02);
    const insetY = Math.round(height * 0.02);
    const stride = Math.max(1, Math.round(width / 160));
    const channels = Array.from({ length: 3 }, () => new Uint32Array(256));
    const gray = new Uint32Array(256);
    let count = 0;
    for (let y = insetY; y < height - insetY; y += stride) {
        for (let x = insetX; x < width - insetX; x += stride) {
            const i = (y * width + x) * 4;
            if (data[i + 3] !== 255) return skip("transparency");
            for (let c = 0; c < 3; c += 1) channels[c][data[i + c]] += 1;
            gray[luma(data[i], data[i + 1], data[i + 2])] += 1;
            count += 1;
        }
    }
    const {
        white,
        shadow,
        minimumRange,
        maximumGain,
        maximumGamma,
        maximumBalance,
        maximumChroma
    } = lightingPolicy;
    const low = percentile(gray, count * 0.25);
    const high = percentile(gray, count * 0.99);
    if (high - low < minimumRange || high < white / maximumGain) return skip("insufficient-range");
    if (high >= white) return skip("already-bright");

    // Limit white balance and adjust the tone curve on luminance alone. Applying
    // the full exposure gain to color differences exaggerates casts in shadows.
    const highlights = channels.map((hist) =>
        clamp(high / percentile(hist, count * 0.99), 1 / maximumBalance, maximumBalance)
    );
    const limited = highlights.some((v) => v === maximumBalance || v === 1 / maximumBalance);
    const border =
        limited && hasColoredHighlights(pixels, high, highlights) ? borderBalance(pixels) : null;
    const balance = border ?? highlights;
    const gamma = clamp(Math.log(shadow / white) / Math.log(low / high), 1, maximumGamma);
    const chroma = Math.min(maximumChroma, white / high);
    const curve = Uint8ClampedArray.from({ length: 256 }, (_, x) => white * (x / high) ** gamma);
    const output = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] !== 255) return skip("transparency");
        const r = data[i] * balance[0];
        const g = data[i + 1] * balance[1];
        const b = data[i + 2] * balance[2];
        const y = Math.min(255, luma(r, g, b));
        output[i] = byte(curve[y] + chroma * (r - y));
        output[i + 1] = byte(curve[y] + chroma * (g - y));
        output[i + 2] = byte(curve[y] + chroma * (b - y));
        output[i + 3] = 255;
    }
    return {
        pixels: { ...pixels, data: output },
        correction: {
            applied: true,
            low,
            high,
            balance,
            gamma,
            chroma,
            balanceSource: border ? "border" : "highlights",
            highlightBalance: highlights
        }
    };
};

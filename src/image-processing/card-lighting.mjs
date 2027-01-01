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
    const balance = channels.map((hist) =>
        clamp(high / percentile(hist, count * 0.99), 1 / maximumBalance, maximumBalance)
    );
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
        correction: { applied: true, low, high, balance, gamma, chroma }
    };
};

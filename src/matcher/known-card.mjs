import {
    compareCropLocalSourceToCrop,
    fingerprintCropLocalItem
} from "image-fingerprint/experimental/crop-local";
import { verifyPrintingDetail } from "./printing-detail.mjs";
import { detectReprintMark } from "./reprint-mark.mjs";

// Keep the fingerprint coordinate system at the rectified image size.
// Print windows use separate pixel data, never a modified fingerprint.
export function prepareView(pixels) {
    const { width, height, data } = pixels;
    const luminance = new Uint8Array(width * height);
    for (let i = 0; i < luminance.length; i++) {
        const offset = i * 4;
        luminance[i] = Math.round((data[offset] + 2 * data[offset + 1] + data[offset + 2]) / 4);
    }
    // Equal pixel dimensions can hide a sharpness mismatch between a printed
    // card and a catalog scan. Apply one 3x3 box to each stroke plane only.
    const strokes = Float32Array.from(luminance);
    for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
            const i = y * width + x;
            let sum = 0;
            for (let j = i - width; j <= i + width; j += width) {
                sum += luminance[j - 1] + luminance[j] + luminance[j + 1];
            }
            strokes[i] = sum / 9;
        }
    }
    return {
        fingerprint: fingerprintCropLocalItem(pixels, { maximumDimension: 936 }),
        plane: { width, height, data: strokes }
    };
}

export function prepareQuery(pixels) {
    return { ...prepareView(pixels), mark: detectReprintMark(pixels).status };
}

export function expectedMark({ printing, frame }, gallery) {
    if (frame !== "2015") return null;
    if (printing.set === "PLST") return "present";
    const original = printing.set + "-" + printing.collectorNumber;
    return gallery.some(
        (row) =>
            row.frame === frame &&
            row.printing.set === "PLST" &&
            row.printing.language === printing.language &&
            row.printing.collectorNumber.toUpperCase() === original.toUpperCase()
    )
        ? "absent"
        : null;
}

export function comparePrint(reference, query, row, mark) {
    const { printing, frame } = row;
    const result = compareCropLocalSourceToCrop(reference.fingerprint, query.fingerprint);
    if (result.status !== "match") return { printing, status: result.status, stage: "alignment" };
    if (!result.local.transform)
        return { printing, status: "insufficient-evidence", stage: "alignment" };
    const { status, ...scores } = verifyPrintingDetail(
        reference.plane,
        query.plane,
        result.local.transform,
        frame
    );
    // A visible List stamp contradicts an original even if its reprint is
    // missing. Only a required mark check can block an unreadable region.
    const visibleConflict = query.mark === "present" && printing.set !== "PLST";
    if (status === "match" && (visibleConflict || (mark && mark !== query.mark))) {
        return {
            printing,
            stage: "mark",
            status: query.mark === "unknown" ? "insufficient-evidence" : "no-match",
            scores
        };
    }
    return { printing, stage: "printing", status, scores };
}

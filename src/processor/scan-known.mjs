import { prepareCapture, readReference } from "../image-processing/card-capture.mjs";
import { prepareQuery, prepareView, comparePrint, expectedMark } from "../matcher/known-card.mjs";
import { decidePrinting } from "../matcher/printing-result.mjs";
import { localImagePath, readPrintGallery } from "./print-gallery.mjs";

export async function scanKnown(file, { name, gallery, cropped = false }) {
    const prints = await readPrintGallery(gallery, name);
    let input;
    try {
        input = await localImagePath(file);
    } catch (cause) {
        throw new Error("Provide a readable local photo or scan.", { cause });
    }
    const capture = await prepareCapture(input, cropped);
    if (capture.reason)
        return { status: "retake", reason: capture.reason, printing: null, candidates: [] };
    const query = prepareQuery(capture.pixels);
    const candidates = [];
    // Keep at most one decoded reference in flight, even for large galleries.
    for (const row of prints) {
        const reference = prepareView(await readReference(row.file));
        candidates.push(comparePrint(reference, query, row, expectedMark(row, prints)));
    }
    return decidePrinting(candidates);
}

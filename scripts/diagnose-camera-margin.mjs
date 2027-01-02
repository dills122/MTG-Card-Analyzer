import { createHash } from "node:crypto";
import { realpath } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { readJsonFile } from "../src/config/json-file.mjs";
import { readImageInput } from "../src/image-processing/util.mjs";
import { readReference } from "../src/image-processing/card-capture.mjs";
import { prepareView } from "../src/matcher/known-card.mjs";
import { localImagePath, readPrintGallery } from "../src/processor/print-gallery.mjs";
import { minimumLead, replay, summarize } from "./diagnose-sol-ring.mjs";

async function digest(file) {
    const { buffer } = await readImageInput(file);
    return createHash("sha256").update(buffer).digest("hex");
}

export function describePanel(frames) {
    const scored = frames.filter((f) => !f.retake);
    const competing = scored.filter((f) => f.candidates.length > 1);
    const eligible = competing.filter((f) => minimumLead(f.candidates) !== null);
    return {
        ...summarize(frames),
        names: new Set(frames.map((f) => f.name)).size,
        scored: scored.length,
        withAlternatives: competing.length,
        eligible: eligible.length,
        eligibleNames: [...new Set(eligible.map((f) => f.name))],
        changed: eligible.filter((f) => f.full[0.1] !== f.full.baseline).map((f) => f.file)
    };
}

async function evaluate(root, row, seen, cropped, analyze) {
    const { name, file, set, collectorNumber, language = "en" } = row;
    if (typeof file !== "string" || !/^photos\/[a-zA-Z0-9._-]+\.(?:jpg|jpeg|png)$/i.test(file))
        throw new Error("Expected a local image in photos/.");
    const input = await localImagePath(path.join(root, file), root);
    const key = await digest(input);
    if (seen.has(key)) throw new Error("Duplicate capture.");
    if (row.sha256 !== key) throw new Error("Capture checksum mismatch.");
    seen.add(key);
    const prints = await readPrintGallery(
        await localImagePath(path.join(root, "known-prints.json"), root),
        name
    );
    const index = prints.findIndex(
        ({ printing: p }) =>
            p.set === set && p.collectorNumber === collectorNumber && p.language === language
    );
    if (index < 0) throw new Error("Expected printing is missing from the gallery.");

    // The label is only used for evaluation and the missing-print control.
    // Prepare every same-name alternative, including other art and languages.
    const refs = [];
    for (const p of prints) {
        if ((await digest(p.file)) === key) throw new Error("Capture reused as a reference.");
        refs.push(prepareView(await readReference(p.file)));
    }
    const result = await analyze(file, input, prints, refs, index, cropped);
    return { name: prints[index].printing.name, ...result };
}

export async function mapPanel(directory, analyze) {
    if (!directory) throw new Error("Supply the local camera panel directory.");
    const root = await realpath(directory);
    const manifest = readJsonFile(await localImagePath(path.join(root, "captures.json"), root));
    if (
        manifest?.version !== 1 ||
        !Array.isArray(manifest.captures) ||
        !manifest.captures.length ||
        manifest.captures.length > 500
    )
        throw new Error("Expected a version 1 panel of 1 to 500 captures.");
    const { cropped = false } = manifest;
    if (typeof cropped !== "boolean") throw new Error("Expected a boolean cropped flag.");
    const seen = new Set(),
        frames = [];
    for (const row of manifest.captures)
        frames.push(await evaluate(root, row, seen, cropped, analyze));
    return { cropped, frames };
}

export async function runPanel(directory) {
    const { cropped, frames } = await mapPanel(directory, replay);
    return { cropped, summary: describePanel(frames), frames };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
    console.log(JSON.stringify(await runPanel(process.argv[2]), null, 2));

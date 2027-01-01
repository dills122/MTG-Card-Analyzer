import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { readJsonFile } from "../config/json-file.mjs";
import { windows } from "../matcher/printing-detail.mjs";

const normalizeName = (value) => value.trim().normalize("NFC").toLowerCase();
const isText = (value) =>
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= 200 &&
    !/[\p{Cc}]/u.test(value);

export async function localImagePath(file, directory) {
    if (typeof file !== "string" || !file.trim() || /^[a-z]+:\/\//i.test(file)) {
        throw new Error("Expected a local image path.");
    }
    const resolved = await realpath(file);
    if (directory) {
        const relative = path.relative(directory, resolved);
        if (relative.startsWith(".." + path.sep) || path.isAbsolute(relative)) {
            throw new Error("Reference outside gallery.");
        }
    }
    if (!(await stat(resolved)).isFile()) throw new Error("Expected a regular image file.");
    return resolved;
}

async function referencePath(directory, file) {
    if (
        !isText(file) ||
        path.isAbsolute(file) ||
        file.includes(":") ||
        file.split(/[\\/]/).includes("..")
    ) {
        throw new Error("Expected a relative reference image inside the gallery.");
    }
    try {
        return await localImagePath(path.join(directory, file), directory);
    } catch (cause) {
        throw new Error("Missing or inaccessible reference inside the gallery.", { cause });
    }
}

// Only the requested name participates. Never drop a broken competitor and
// accidentally turn an incomplete comparison into a unique identification.
export async function readPrintGallery(gallery, name) {
    if (!isText(name)) throw new Error("Supply a card name.");
    let manifest, directory;
    try {
        const file = await realpath(gallery);
        directory = path.dirname(file);
        manifest = readJsonFile(file, { label: "Print gallery" });
    } catch (cause) {
        throw new Error("Cannot read the local print gallery (JSON, maximum 1 MiB).", { cause });
    }
    if (manifest?.version !== 1 || !Array.isArray(manifest.catalog)) {
        throw new Error("Expected a version 1 gallery with a catalog array.");
    }
    const requested = normalizeName(name);
    const prints = [];
    const identities = new Set();
    for (const entry of manifest.catalog) {
        if (entry?.enabled === false) continue;
        if (!isText(entry?.name)) throw new Error("Invalid card name in gallery.");
        if (normalizeName(entry.name) !== requested) continue;
        if (prints.length >= 64) throw new Error("Select at most 64 printings per name.");
        const { set, collectorNumber, frame, language = "en" } = entry;
        if (
            !isText(set) ||
            !/^[a-z0-9]{2,8}$/i.test(set) ||
            !isText(collectorNumber) ||
            collectorNumber.length > 40 ||
            !isText(language) ||
            !/^[a-z]{2,3}$/i.test(language) ||
            !isText(frame) ||
            !Object.hasOwn(windows, frame)
        ) {
            throw new Error(
                "Expected a set, collectorNumber, language and supported frame for each printing."
            );
        }
        const printing = {
            name: entry.name.trim(),
            set: set.toUpperCase(),
            collectorNumber: collectorNumber.trim(),
            language: language.toLowerCase()
        };
        const key = JSON.stringify([
            printing.set,
            printing.collectorNumber.toUpperCase(),
            printing.language
        ]);
        if (identities.has(key)) throw new Error("Duplicate printing in gallery.");
        identities.add(key);
        prints.push({
            printing,
            frame,
            file: await referencePath(directory, entry.referenceImage)
        });
    }
    if (!prints.length) throw new Error("No printings of that name in this gallery.");
    return prints;
}

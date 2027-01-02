import { opendir, realpath } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { prepareCapture, readReference } from "../src/image-processing/card-capture.mjs";
import {
    comparePrint,
    expectedMark,
    prepareQuery,
    prepareView
} from "../src/matcher/known-card.mjs";
import { printingPolicy } from "../src/matcher/printing-detail.mjs";
import { decidePrinting } from "../src/matcher/printing-result.mjs";
import { localImagePath, readPrintGallery } from "../src/processor/print-gallery.mjs";

const uncertain = (candidate) => candidate.status === "insufficient-evidence";
const matched = (candidate) => candidate.status === "match";
const details = ["symbol", "collector"];
const gaps = [0.05, 0.1, 0.15];
export const label = (p) => [p.set, p.collectorNumber, p.language].join("/");

// Diagnostic only. Require the same verified winner to lead EVERY unresolved
// rival on BOTH identifying regions. Copyright agreement cannot break a tie.
export function minimumLead(candidates) {
    if (decidePrinting(candidates).status !== "insufficient-evidence") return null;
    const winner = candidates.find(matched);
    if (!winner) return null;
    let lead = Infinity;
    for (const rival of candidates.filter(uncertain)) {
        if (rival.stage !== "printing") return null;
        for (const key of details) {
            const a = winner.scores?.[key];
            const b = rival.scores?.[key];
            if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
            lead = Math.min(lead, a - b);
        }
    }
    return lead;
}

export function probe(candidates, gap) {
    const lead = minimumLead(candidates);
    if (lead === null) return decidePrinting(candidates).printing;
    return lead >= gap ? candidates.find(matched).printing : null;
}

function blockerReason(candidate) {
    if (candidate.stage !== "printing") return candidate.stage;
    if (details.some((k) => candidate.scores[k] === null)) return "missing identifier";
    const weak = details.filter((k) => candidate.scores[k] < printingPolicy.minimumRegion);
    return weak.join("+") || "year or mean";
}

// Test whether a visible mark should veto a non-List answer even if the
// gallery does not contain the corresponding reprint. Unknown is not a veto.
function markConflict(printing, mark) {
    return mark === "present" && printing.set !== "PLST";
}

export function outcomes(candidates, mark) {
    const result = decidePrinting(candidates);
    const choices = { baseline: result.printing };
    for (const gap of gaps) choices[gap] = probe(candidates, gap);
    const choice = choices[0.1];
    choices.withMarkVeto = choice && !markConflict(choice, mark) ? choice : null;
    return Object.fromEntries(Object.entries(choices).map(([key, p]) => [key, p && label(p)]));
}

// A missing List printing can change whether its original requires a mark
// check. Re-score those rows against the reduced gallery, even after a veto.
export function rescore(prints, candidates, indices, compare) {
    const subset = indices.map((i) => prints[i]);
    return indices.map((i) => {
        const row = prints[i];
        const mark = expectedMark(row, subset);
        return mark === expectedMark(row, prints) ? candidates[i] : compare(i, mark);
    });
}

export async function replay(file, pathToFrame, prints, refs, index, cropped = false) {
    const expected = label(prints[index].printing);
    const capture = await prepareCapture(pathToFrame, cropped);
    if (capture.reason) return { file, expected, retake: capture.reason };
    const query = prepareQuery(capture.pixels);
    return { file, expected, ...replayQuery(query, prints, refs, index) };
}

export function replayQuery(query, prints, refs, index) {
    const compare = (i, mark) => comparePrint(refs[i], query, prints[i], mark);
    const candidates = prints.map((row, i) => compare(i, expectedMark(row, prints)));
    const alternatives = prints.map((_, i) => i).filter((i) => i !== index);
    const reduced = rescore(prints, candidates, alternatives, compare);
    // A gallery containing just one wrong print has no other candidates to
    // keep a false match unresolved. Test each such gallery independently.
    const singleMatches = alternatives.flatMap((i) => {
        const [only] = rescore(prints, candidates, [i], compare);
        return matched(only) ? [only.printing] : [];
    });
    return {
        mark: query.mark,
        status: decidePrinting(candidates).status,
        full: outcomes(candidates, query.mark),
        withheld: outcomes(reduced, query.mark),
        singleMatches,
        candidates
    };
}

function counts(items, key) {
    return Object.fromEntries(
        Object.entries(Object.groupBy(items, key)).map(([k, v]) => [k, v.length])
    );
}

export function summarize(frames) {
    const scored = frames.filter((f) => !f.retake);
    const blocked = scored.filter(
        (f) =>
            f.status === "insufficient-evidence" &&
            f.candidates.some((c) => matched(c) && label(c.printing) === f.expected)
    );
    const rivals = blocked.flatMap((f) => f.candidates.filter(uncertain));
    const results = {};
    for (const key of ["baseline", ...gaps, "withMarkVeto"]) {
        const wrong = (f) => f.full[key] !== null && f.full[key] !== f.expected;
        results[key] = {
            correct: scored.filter((f) => f.full[key] === f.expected).length,
            wrong: scored.filter(wrong).length,
            recovered: blocked.filter((f) => f.full[key] === f.expected).length,
            withheldWrong: scored.filter((f) => f.withheld[key] !== null).length
        };
    }
    const singles = scored.flatMap((f) =>
        f.singleMatches.map((p) => ({ printing: p, mark: f.mark }))
    );
    return {
        frames: frames.length,
        singleWrong: singles.length,
        singleWrongWithMarkVeto: singles.filter((s) => !markConflict(s.printing, s.mark)).length,
        outcomes: counts(frames, (f) => f.retake ?? f.status),
        negativePairs: scored.reduce((n, f) => n + f.candidates.length - 1, 0),
        wrongMatches: scored.flatMap((f) =>
            f.candidates.filter((c) => matched(c) && label(c.printing) !== f.expected)
        ).length,
        blockedFrames: blocked.length,
        blockedByPrinting: counts(blocked, (f) => f.expected),
        rivalsPerFrame: counts(blocked, (f) => f.candidates.filter(uncertain).length),
        rivals: rivals.length,
        stages: counts(rivals, (c) => c.stage),
        strongYears: rivals.filter((c) => c.scores?.year >= printingPolicy.minimumRegion).length,
        weakRegions: counts(rivals, blockerReason),
        rivalPrintings: counts(rivals, (c) => label(c.printing)),
        results
    };
}

export async function mapSolRing(root, analyze) {
    if (!root) throw new Error("Expected a local mtg-camera-v1 directory.");
    const prints = await readPrintGallery(path.join(root, "known-prints.json"), "Sol Ring");
    const ids = new Map(prints.map((p, i) => [path.basename(p.file, ".jpg"), i]));
    if (prints.length !== 21 || ids.size !== 21)
        throw new Error("Expected 21 distinct Sol Ring references.");
    const dir = await realpath(path.join(root, "solring-eval/data/frames"));
    const files = [];
    for await (const entry of await opendir(dir)) {
        if (!entry.name.endsWith(".jpg")) continue;
        if (!entry.isFile() || files.length >= 307)
            throw new Error("Unexpected frame entry or count.");
        files.push(entry.name);
    }
    const indices = new Set(files.map((file) => ids.get(file.split("_")[0])));
    if (files.length !== 307 || indices.size !== ids.size || indices.has(undefined)) {
        throw new Error("Expected 307 labeled frames covering every gallery UUID.");
    }

    // One bounded reference cache, one decoded camera frame at a time.
    const refs = [];
    for (const p of prints) refs.push(prepareView(await readReference(p.file)));
    const frames = [];
    for (const file of files.sort()) {
        const input = await localImagePath(path.join(dir, file), dir);
        const index = ids.get(file.split("_")[0]);
        frames.push(await analyze(file, input, prints, refs, index, false));
    }
    return frames;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const frames = await mapSolRing(process.argv[2], replay);
    console.log(JSON.stringify({ summary: summarize(frames), frames }, null, 2));
}

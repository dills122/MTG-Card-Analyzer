import { pathToFileURL } from "node:url";
import { compareCropLocalSourceToCrop } from "image-fingerprint/experimental/crop-local";
import { rectifyCapture } from "../src/image-processing/card-capture.mjs";
import { lightingPolicy, normalizeCardLighting } from "../src/image-processing/card-lighting.mjs";
import { prepareQuery } from "../src/matcher/known-card.mjs";
import { verifyPrintingDetail } from "../src/matcher/printing-detail.mjs";
import { mapPanel } from "./diagnose-camera-margin.mjs";
import { label, mapSolRing, replayQuery } from "./diagnose-sol-ring.mjs";

// Crop-Local reports zeroes when a previous gate stopped verification.
// Keep missing measurements distinct from actual disagreement.
export function alignmentEvidence({ local, color, reasons }) {
    return {
        reason: local.status === "match" ? reasons[0] : local.reasons[0],
        candidateMatches: local.candidateMatches,
        inliers: local.geometricInliers,
        transform: local.transform,
        content: local.verification.verifiedSamples ? local.verification : null,
        color: color.verifiedSamples ? color : null
    };
}

function evaluate(query, prints, refs, index) {
    const { status, full, withheld, singleMatches, candidates } = replayQuery(
        query,
        prints,
        refs,
        index
    );
    // The expected reference only selects the evidence to report. All
    // competitors have already gone through the same scanner decisions.
    const reference = refs[index];
    const evidence = alignmentEvidence(
        compareCropLocalSourceToCrop(reference.fingerprint, query.fingerprint)
    );
    const expected = candidates[index];
    // Probe downstream legibility without promoting a rejected candidate.
    // This measures strokes only, before any reprint-mark check.
    const detailProbe =
        expected.stage === "alignment" && evidence.transform
            ? verifyPrintingDetail(
                  reference.plane,
                  query.plane,
                  evidence.transform,
                  prints[index].frame
              )
            : null;
    return {
        status,
        identified: full.baseline,
        withheld: withheld.baseline,
        singleMatches: singleMatches.map(label),
        expectedStage: expected.stage,
        expectedStatus: expected.status,
        evidence,
        detailProbe
    };
}

async function analyze(file, input, prints, refs, index, cropped) {
    const row = { file, expected: label(prints[index].printing), alternatives: prints.length - 1 };
    const capture = await rectifyCapture(input, cropped);
    if (capture.reason) return { ...row, retake: capture.reason };
    const { pixels, correction } = normalizeCardLighting(capture.pixels);
    const query = prepareQuery(pixels);
    const score = (view) => evaluate(view, prints, refs, index);
    const baseline = score(query);
    if (!correction.applied)
        return { ...row, correction, baseline, rawColor: baseline, raw: baseline };

    const raw = prepareQuery(capture.pixels);
    // Diagnostic only. Change the color sketch at the same pixel coordinates
    // while fixing the transform, local content, detail plane and mark.
    const rawColor = {
        ...query,
        fingerprint: {
            ...query.fingerprint,
            colorVerification: raw.fingerprint.colorVerification
        }
    };
    return { ...row, correction, baseline, rawColor: score(rawColor), raw: score(raw) };
}

// Choose once per photo, independently of the labels and gallery scores.
function atBalanceLimit({ correction }) {
    const limit = lightingPolicy.maximumBalance;
    // Keep the experimental trigger tied to the original highlight estimate.
    const gains = correction.highlightBalance ?? correction.balance;
    return correction.applied && gains.some((v) => v >= limit || v <= 1 / limit);
}

export function describeAlignment(frames) {
    const scored = frames.filter((f) => !f.retake);
    const rejected = scored.filter((f) => f.baseline.expectedStage === "alignment");
    const groups = Object.groupBy(rejected, (f) => f.baseline.evidence.reason);
    const results = {};
    const previouslyCorrect = (f) => f.baseline.identified === f.expected;
    const variants = {
        baseline: (f) => f.baseline,
        rawColor: (f) => f.rawColor,
        raw: (f) => f.raw,
        rawColorAtLimit: (f) => (atBalanceLimit(f) ? f.rawColor : f.baseline)
    };
    for (const [key, select] of Object.entries(variants)) {
        const correct = (f) => select(f).identified === f.expected;
        results[key] = {
            correct: scored.filter(correct).length,
            wrong: scored.filter((f) => select(f).identified && !correct(f)).length,
            withheldWrong: scored.filter((f) => select(f).withheld).length,
            singleWrong: scored.reduce((n, f) => n + select(f).singleMatches.length, 0),
            gained: scored.filter((f) => correct(f) && !previouslyCorrect(f)).map((f) => f.file),
            lost: scored.filter((f) => !correct(f) && previouslyCorrect(f)).map((f) => f.file)
        };
    }
    return {
        frames: frames.length,
        scored: scored.length,
        withAlternatives: scored.filter((f) => f.alternatives > 0).length,
        negativePairs: scored.reduce((n, f) => n + f.alternatives, 0),
        atBalanceLimit: scored.filter(atBalanceLimit).length,
        borderBalanced: scored.filter((f) => f.correction.balanceSource === "border").length,
        corrected: scored.filter((f) => f.correction.applied).length,
        alignmentFailures: Object.fromEntries(
            Object.entries(groups).map(([reason, rows]) => [reason, rows.map((f) => f.file)])
        ),
        results
    };
}

export async function runAlignment(directory, solRing = false) {
    const { cropped, frames } = solRing
        ? { cropped: false, frames: await mapSolRing(directory, analyze) }
        : await mapPanel(directory, analyze);
    return { cropped, summary: describeAlignment(frames), frames };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const solRing = process.argv[2] === "--sol-ring";
    const directory = process.argv[solRing ? 3 : 2];
    console.log(JSON.stringify(await runAlignment(directory, solRing), null, 2));
}

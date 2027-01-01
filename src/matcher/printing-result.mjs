/**
 * @typedef {{ name: string, set: string, collectorNumber: string, language: string }} Printing
 * @typedef {{ printing: Printing, stage: "alignment" | "printing" | "mark",
 *   status: "match" | "no-match" | "insufficient-evidence" }} Candidate
 */

/**
 * A single positive can still have an unresolved competitor.
 * @param {Candidate[]} candidates
 * @returns {{status:"identified", printing:Printing, candidates:Candidate[]} |
 *   {status:"ambiguous"|"insufficient-evidence"|"no-match", printing:null, candidates:Candidate[]}}
 */
export function decidePrinting(candidates) {
    const matches = candidates.filter((candidate) => candidate.status === "match");
    const uncertain = candidates.some((candidate) => candidate.status === "insufficient-evidence");
    if (matches.length > 1) return { status: "ambiguous", printing: null, candidates };
    if (uncertain) return { status: "insufficient-evidence", printing: null, candidates };
    if (matches.length === 1)
        return { status: "identified", printing: matches[0].printing, candidates };
    return { status: "no-match", printing: null, candidates };
}

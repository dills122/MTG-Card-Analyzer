import { assert } from "chai";
import { probe, summarize, rescore, outcomes } from "../../scripts/diagnose-sol-ring.mjs";

const card = (set, collectorNumber) => ({
    frame: "2015",
    printing: { name: "Sol Ring", set, collectorNumber, language: "en" }
});
const original = card("C18", "222");
const reprint = card("PLST", "C18-222");
const other = card("C17", "223");
const winner = {
    printing: original.printing,
    status: "match",
    stage: "printing",
    scores: { symbol: 0.94, collector: 0.91, year: null }
};
const rival = {
    printing: other.printing,
    status: "insufficient-evidence",
    stage: "printing",
    scores: { symbol: 0.61, collector: 0.64, year: 0.96 }
};

describe("Sol Ring offline diagnostic", () => {
    it("requires one positive and a lead over every rival in both identifying regions", () => {
        assert.equal(probe([winner, rival], 0.1), winner.printing);
        assert.equal(probe([rival, winner], 0.1), winner.printing);
        assert.isNull(probe([rival], 0.1));
        assert.isNull(probe([winner, { ...rival, status: "match" }], 0.1));
        for (const key of ["symbol", "collector"]) {
            const close = {
                ...rival,
                printing: reprint.printing,
                scores: { ...rival.scores, [key]: 0.87 }
            };
            assert.isNull(probe([winner, close, rival], 0.1));
            assert.isNull(
                probe([winner, { ...rival, scores: { ...rival.scores, [key]: null } }], 0.1)
            );
            assert.isNull(
                probe([{ ...winner, scores: { ...winner.scores, [key]: null } }, rival], 0.1)
            );
        }
    });
    it("preserves alignment and mark abstentions", () => {
        for (const stage of ["alignment", "mark"])
            assert.isNull(probe([winner, { ...rival, stage }], 0.1));
    });
    it("rechecks the original when withholding its List reprint", () => {
        const prints = [original, reprint, other];
        const veto = { ...winner, stage: "mark", status: "no-match" };
        const candidates = [veto, { ...winner, printing: reprint.printing }, rival];
        const calls = [];
        const reduced = rescore(prints, candidates, [0, 2], (i, mark) => {
            calls.push([i, mark]);
            return winner;
        });
        assert.deepEqual(calls, [[0, null]]);
        assert.deepEqual(reduced, [winner, rival]);
        assert.deepEqual(
            rescore(prints, candidates, [0, 1], () => assert.fail()),
            candidates.slice(0, 2)
        );
    });
    it("keeps the mark veto separate from the margin experiment", () => {
        assert.equal(outcomes([winner, rival], "present")[0.1], "C18/222/en");
        assert.isNull(outcomes([winner, rival], "present").withMarkVeto);
        assert.equal(outcomes([winner, rival], "absent").withMarkVeto, "C18/222/en");
        assert.equal(
            outcomes([{ ...winner, printing: reprint.printing }], "present").withMarkVeto,
            "PLST/C18-222/en"
        );
    });
    it("counts frames, rival pairs and withheld errors separately", () => {
        const expected = "C18/222/en";
        const full = {
            baseline: null,
            0.05: expected,
            0.1: expected,
            0.15: null,
            withMarkVeto: null
        };
        const frame = {
            expected,
            mark: "present",
            singleMatches: [other.printing],
            status: "insufficient-evidence",
            full,
            withheld: { ...full, 0.1: "C17/223/en" },
            candidates: [winner, rival, { ...rival, printing: reprint.printing }]
        };
        const summary = summarize([frame, { retake: "no-complete-boundary" }]);
        assert.equal(summary.blockedFrames, 1);
        assert.equal(summary.singleWrong, 1);
        assert.equal(summary.singleWrongWithMarkVeto, 0);
        assert.equal(summary.negativePairs, 2);
        assert.deepEqual(summary.weakRegions, { "symbol+collector": 2 });
        assert.deepEqual(summary.results[0.1], {
            correct: 1,
            wrong: 0,
            recovered: 1,
            withheldWrong: 1
        });
        assert.equal(summary.results.baseline.correct, 0);
    });
});

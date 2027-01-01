import { formatPrintLabel } from "../matcher/print-candidate.mjs";

const label = (printing) =>
    printing.name + " — " + formatPrintLabel(printing) + " (" + printing.language + ")";

export function formatKnownScan({ status, printing, candidates, reason }) {
    if (status === "identified") return "Identified in gallery — " + label(printing);
    if (status === "no-match") return "No matching printing in this gallery.";
    if (status === "retake") {
        if (reason === "possible-glare") return "Retake the photo without glare on the card.";
        return "Retake the photo with all four edges of one upright card in view. Use --cropped for an edge-to-edge scan.";
    }
    const matches = candidates
        .filter((c) => c.status === "match")
        .map((c) => "Passed checks — " + label(c.printing));
    const unresolved = candidates
        .filter((c) => c.status === "insufficient-evidence")
        .map((c) => "Unresolved (" + c.stage + ") — " + label(c.printing));
    const message =
        status === "ambiguous"
            ? "Several printings match."
            : "Insufficient evidence. Retake the photo with the symbol and collector number in focus.";
    return [message, ...matches, ...unresolved].join("\n");
}

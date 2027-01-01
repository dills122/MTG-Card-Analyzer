# Why Sol Ring scans abstain

The scanner verified the right printing on **168 of 307 frames**. It returned 46 correct
answers and no wrong ones. In the other **122**, exactly one printing passed but at least
one rival remained uncertain. These frames cover 14 printings. They contain **583** unresolved
comparisons, between one and ten per frame.

## Where the decision stops

All 583 rivals passed alignment and reached print verification. All had measurements for both
the set symbol and the collector line. A score below 0.45 rules out a candidate. Each region
must reach 0.70 to support a match, and the mean must also pass. These rivals land in between.

| Identifying regions below 0.70 | Rival comparisons |
| ------------------------------ | ----------------: |
| Both                           |               420 |
| Symbol only                    |                96 |
| Collector line only            |                67 |

The year reached 0.70 on 558 rivals. It offers little separation here. For example, on C19 frame
0722 the correct symbol scored 0.954 against 0.684 for PLST C18-222, but the collector scores
were 0.887 and 0.839. The rival actually scored higher on the year (0.903 vs 0.862).
CMR was the most frequent blocker (91 frames), including every CLB and ZNC frame in this group.

The other 139 frames need different work. Six lacked a complete boundary. The correct reference
failed alignment on 129. Three failed print verification and one had insufficient print evidence.

## Diagnostic only

Keep the existing match requirements. When a single verified candidate is blocked, require it
to lead **every** uncertain rival on **both** symbol and collector scores by the indicated gap.
A missing identifier, unresolved alignment or unresolved mark still blocks a decision.
The last row additionally rejects a non-PLST answer when a List mark is visible.

| Rule                | Correct / 307 | Recovered / 122 | Wrong, all prints | Wrong, true print removed / 301 |
| ------------------- | ------------: | --------------: | ----------------: | ------------------------------: |
| Current             |            46 |               0 |                 0 |                               0 |
| 0.05                |           167 |             121 |                 0 |                               4 |
| 0.10                |           161 |             115 |                 0 |                               4 |
| 0.15                |           143 |              97 |                 0 |                               3 |
| 0.10 with mark veto |           161 |             115 |                 0 |                               0 |

Removing PLST C21-263 makes `expectedMark` stop requiring a blank border on the original C21.
On four marked frames (0180, 0241, 0723, 1143) the extra rivals in the 20-print gallery
prevent today's scanner from answering. With only C21 in the gallery, **today's scanner
misidentifies all four**. Testing each wrong reference alone gave four errors in 6,020
trials and zero with the veto. Recompute mark requirements for each gallery before comparing
decisions. Dropping a row from the original results would hide this failure.

### Check on other names

A separate local check used 24 original/List pairs from the image-fingerprint
`benchmarks/crop-local/mark-pairs.json.gz` manifest. For each normal reference scan, run
`prepareCapture(file, true)` and compare with the same-name pair, then with its opposite
printing alone. Seven scans triggered the glare check. All 41 scored inputs matched the
correct member of the pair. All 20 scored List scans were incorrectly accepted when only
their original was available. The visible-mark veto blocked all 20. These are catalog
scans used as queries, so this checks gallery behavior only.

**Next step** — Test the visible-mark veto independently of any score change. Include
obscured marks, unmarked cards with bright lower borders, and incomplete galleries in fresh
camera captures. Then evaluate the two-region lead on held-out card names and videos.
Leave production decisions unchanged until those tests pass.

## Reproduce offline

Use the local `mtg-camera-v1` directory with a version 1 `known-prints.json` gallery pointing
to 21 normal `<Scryfall UUID>.jpg` scans, plus the
[HanClinto Games Sol Ring dataset](https://huggingface.co/datasets/HanClinto/solring-eval/tree/11f4c7ba2201dfc67df88093ed49ca8013f23b14)
(CC BY-SA 4.0) under `solring-eval/data/frames`. The UUID prefix labels each frame for
evaluation. The scanner sees the same gallery on every frame and detects its own corners.

```sh
mkdir -p artifacts/regression
node scripts/diagnose-sol-ring.mjs /path/to/mtg-camera-v1 > artifacts/regression/sol-ring-controls.json
```

The report includes full-gallery candidate scores, withheld choices and wrong singleton matches.
Keep images and generated reports local. The 307 frames repeat 21 physical cards from one
artwork. The margins are exploratory and share the data used to develop the scanner.

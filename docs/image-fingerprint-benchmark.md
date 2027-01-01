# Image fingerprint mode benchmark

This benchmark compares the hashing modes available in `image-fingerprint@0.1.1` against the
project's reviewed local card corpus. It is intended to choose a production default for card-print
ranking, not to make a universal claim about perceptual-hash quality.

## Run it

```bash
pnpm benchmark:fingerprints

# Re-run only the selected production mode while tuning application policy
pnpm benchmark:fingerprints --mode pdq-v1-normalized
```

The command is offline and deterministic apart from runtime measurements. It uses the enabled
catalog in `test/regression/fixtures/manifest.json`, writes transformed images only to a temporary
directory, removes that directory on success or failure, and prints a JSON report.

## Method

The 2026-08-11 run used 151 enabled reference prints. A deterministic 34-print sample was tested
with eight queries per print: exact, good-photo, average-photo, poor-lighting, blur, rotation,
cropping, and low-resolution. Each of the 272 resulting full-card queries ranked against all 151
reference prints. This is stricter than production, where OCR first limits candidates to printings
of one card name.

The manifest currently contains only two names with multiple enabled printings: `Unsummon` and
`Island`. Their four source prints produced 32 set-symbol queries across the same eight variants,
ranked only against the other printing of the same name. The small set-symbol cohort is useful
directional evidence, but it is not large enough to support fine threshold tuning.

All modes used 256-bit fingerprints:

- Blockhash v1, 16 bits per side, precise method, historical `image-hash@7` decoding
- Blockhash v1, 16 bits per side, precise method, normalized decoding
- PDQ v1 with normalized decoding

## Results

| Mode                          |    Full-card top 1 | Full-card mean margin | Set-symbol top 1 | Set-symbol mean margin |
| ----------------------------- | -----------------: | --------------------: | ---------------: | ---------------------: |
| Blockhash, historical decoder |   270/272 (99.26%) |                0.1534 |   30/32 (93.75%) |             **0.3340** |
| Blockhash, normalized decoder |   270/272 (99.26%) |                0.1534 |   30/32 (93.75%) |             **0.3340** |
| **PDQ, normalized decoder**   | **272/272 (100%)** |            **0.2702** |   30/32 (93.75%) |                 0.3235 |

PDQ recovered both poor-lighting full-card cases that tied under Blockhash and increased the mean
gap between the correct print and the closest wrong print by 76%. It tied both Blockhash modes on
set-symbol top-1 accuracy. Blockhash's set-symbol margin was 0.0105 higher, but that result covers
only four source prints and all modes missed two cropped-symbol queries.

The three passes took 109.6, 108.6, and 112.1 seconds respectively on the test machine. Those
end-to-end timings include Jimp transformation and temporary PNG work and should not be read as an
isolated algorithm microbenchmark.

## Decision

Use normalized PDQ v1 as the production default. Store the full versioned fingerprint record and
compare it using Hamming distance plus the package's explicit starting policy (`maxDistance: 31`,
`minQuality: 50`).

The application-specific fallback is deliberately weaker than confirmation but no longer
unbounded. It requires both fingerprints to satisfy the quality policy and the closest candidate
to have at least 0.75 similarity. Candidates within 0.03 of the top score remain visible, up to
three results. When a set-symbol pass produces no candidate at that floor, the matcher retries the
original full-card image against full-card references rather than accepting a weak symbol guess.

## Application-policy calibration

A PDQ-only rerun on 2026-08-12 evaluated the conservative confirmation policy and the bounded
application fallback independently. “Correct” means that the selected cohort contained the exact
printing; “incorrect” means that a cohort was accepted without it.

| Input scope | Policy                    | Accepted | Correct | Incorrect | Abstained |
| ----------- | ------------------------- | -------: | ------: | --------: | --------: |
| Full card   | PDQ starting policy       |  243/272 |     243 |         0 |        29 |
| Full card   | 0.75 application fallback |  272/272 |     272 |         0 |         0 |
| Set symbol  | PDQ starting policy       |    19/32 |      19 |         0 |        13 |
| Set symbol  | 0.75 application fallback |    24/32 |      24 |         0 |         8 |

The two wrong set-symbol rankings were cropped variants with top similarities of 0.4922 and
0.5625. The 0.75 floor therefore withheld both. Every transformed full-card query ranked the
correct print first and cleared the fallback floor, which supports the full-card retry for this
application pipeline. This is evidence for the current reviewed corpus, not a universal PDQ
threshold.

Legacy raw Blockhash values are recognized as historical records but are intentionally
non-comparable with PDQ. A scan that encounters only legacy cache rows falls through to the remote
comparison path and stores fresh PDQ records; no destructive cache migration is required.

## Limits and next evidence

The synthetic variants measure controlled robustness, not arbitrary handheld framing or
perspective distortion. The package's own MTG calibration likewise warns that unrectified camera
frames are not reliable standalone PDQ inputs. Keep the application's crop and normalization path,
and repeat this benchmark after adding real captures or additional names with multiple reviewed
print references. Do not weaken regression expectations to accommodate a hash-mode change.

## Sol Ring camera diagnostic

The separate `scan-known` replay uses Crop-Local and printing details.
On the scanner from PR #269, 168 of 307 frames had a verified match.
The scanner returned 46 correct answers and no wrong ones. On the other
**122 frames**, it withheld the right match because one to ten competing
printings remained unresolved. These frames cover 14 printings.

### What blocked the decision

All 583 rivals passed alignment. Each had a measurable set symbol and
collector line. A score below 0.45 rejects a printing. A match requires
each measured region to reach 0.70 and the mean to pass a separate check.

| Regions below 0.70             | Rivals |
| ------------------------------ | -----: |
| Both symbol and collector line |    420 |
| Symbol only                    |     96 |
| Collector line only            |     67 |

The year reached 0.70 on 558 rivals. On C19 frame 0722 the correct symbol
scored 0.954 against 0.684 for PLST C18-222. The collector scores were
closer (0.887 vs 0.839) and the rival scored higher on the year (0.903 vs
0.862). CMR blocked 91 frames, including every CLB and ZNC frame in this
group.

Of the 139 frames without a verified match, six lacked a complete boundary.
The correct reference failed alignment on 129. Three failed print
verification and one had insufficient print evidence.

### Experimental decisions

Keep the match requirements and test whether a single verified candidate
leads every unresolved rival on both the symbol and collector line by the
gap shown below. A missing identifier, unresolved alignment or unresolved
mark still blocks a decision. The last row also rejects a non-PLST answer
when a List mark is visible.

All rules gave zero wrong answers with the complete gallery. The final
column counts wrong answers after removing the correct reference on each
of the 301 frames with a usable boundary.

| Rule             | Correct / 307 | Recovered / 122 | Wrong / 301 |
| ---------------- | ------------: | --------------: | ----------: |
| Baseline         |            46 |               0 |           0 |
| 0.05             |           167 |             121 |           4 |
| 0.10             |           161 |             115 |           4 |
| 0.15             |           143 |              97 |           3 |
| 0.10 + mark veto |           161 |             115 |           0 |

Removing PLST C21-263 removed the blank-border requirement on C21.
On marked frames 0180, 0241, 0723 and 1143, rivals in the 20-print
gallery kept the baseline scanner from answering. With C21 alone it
misidentified all four. Testing each wrong reference alone gave four
errors in 6,020 trials and zero with the veto. Recompute mark requirements
for each gallery. Dropping a row from the results hides this failure.

A separate check used 24 original/List pairs from the image-fingerprint
`benchmarks/crop-local/mark-pairs.json.gz` manifest. We used each normal
scan as a cropped query against its same-name pair, then against the
opposite printing alone. Seven scans triggered the glare check. All 41
scored inputs matched the right member of their pair. With only the
original available, all 20 scored List scans produced wrong answers.
The visible-mark veto prevented all 20 errors.

These catalog scans test gallery behavior. The video frames repeat 21
physical cards with the same artwork. Test the veto alone on fresh
captures with obscured marks, bright borders and incomplete galleries.
Validate margins on held-out names and videos before changing thresholds.

### Reproduce the camera replay

Use a local `mtg-camera-v1` directory with a version 1 `known-prints.json`
gallery pointing to 21 normal `<Scryfall UUID>.jpg` references. Place the
[Sol Ring dataset](https://huggingface.co/datasets/HanClinto/solring-eval)
by HanClinto Games (CC BY-SA 4.0, revision
`11f4c7ba2201dfc67df88093ed49ca8013f23b14`)
under `solring-eval` with its `data/frames` folder. UUID prefixes label
the frames for evaluation. The scanner detects its own corners and sees
the full gallery before any references are withheld.

```sh
mkdir -p artifacts/regression
node scripts/diagnose-sol-ring.mjs /path/to/mtg-camera-v1 \
  > artifacts/regression/sol-ring-controls.json
```

The script runs the scanner in your checkout. For the original results
above, use the diagnostic from PR #270. The scanner now rejects a visible
List mark on a non-PLST match even when its reprint is missing. The score
gaps remain experimental.

The report includes candidate scores, decisions with the true reference
withheld and wrong single-reference matches. Keep it and the images local.

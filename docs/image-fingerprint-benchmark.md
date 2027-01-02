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

## Two-region margin on other camera captures

Keep the proposed 0.10 lead experimental. None of the 36 photos produced
one verified printing with a measurable unresolved rival. The 0.05, 0.10
and 0.15 rules all gave the same decisions as the scanner after PR #271.
This run cannot tell us whether the Sol Ring gains generalize.

| Panel          | Photos | Scored | Correct | Ambiguous | Wrong, reduced |
| -------------- | -----: | -----: | ------: | --------: | -------------: |
| English        |     36 |     20 |      12 |         0 |           0/13 |
| Manual corners |     23 |     21 |       6 |         0 |           0/16 |
| Mixed          |     30 |     16 |       7 |         5 |           5/16 |

All complete galleries gave zero wrong identifications. The last column
removes the correct printing and counts only scored photos with at least
one remaining alternative. The last two rows reuse the first row's photos.

- **English.** Each of 26 names has one photographed edition. Some have
  repeated views. There are 96 English references. Twenty photos have a
  same-art alternative. The scanner missed 16 boundaries and rejected
  eight correct references at alignment. Of 43 wrong references tested
  alone, 38 failed alignment, four failed the mark check and one failed
  print verification. None produced a wrong answer.
- **Manual corners.** Rectifying 15 boundary failures to 488 × 680 by
  hand recovered six. Two triggered the glare check and seven failed
  alignment. One more photo had a clipped corner and was excluded. All
  eight original alignment failures persisted with manual corners.
- **Mixed.** Add one German edition per available name with
  the same set, number and art. Exclude three names with placeholder
  images. Feign Death, Hoarding Ogre, Grim Wanderer and two views of
  Pestilent Syphoner verified both languages. With English withheld,
  all five identified German even under the baseline. English led by at
  most 0.021 on the symbol. Two matches must stay ambiguous. Test the
  printed language code separately before accepting a language from
  an incomplete gallery.

For the next margin test, photograph several editions per name with the
same art and different symbols and collector lines. Count cases with one
verified answer and measurable rivals. Check the results again with the
true printing withheld. Keep repeated views grouped by physical card.

### Dark borders on patterned surfaces

A dark pattern can join a card to the background. After silhouette and
sleeve detection fail, the scanner looks for four lines with a dark band
inside and contrast outside. It checks the edges at full resolution before
rectifying the card. This fallback needs room around the card and skips
outlines covering more than half the photo.

We tuned the fallback on the same 23 phone JPEGs described below. It found
13 of the 14 missed boundaries. Six yielded the right printing, five still
failed alignment and two triggered glare warnings. The clipped Training
Grounds photo (img26) still needs a retake. The scanner identified 10 of
23 phone photos, up from four. These are development results.

The scanner also identified Veteran Dungeoneer from the other source.
That brought the English gallery from 12 to 19 correct answers in 36
photos. All 13 photos rejected at alignment also failed that check
with hand-marked corners. With the correct printing removed, none of
the 22 scored photos with alternatives yielded a wrong answer.

In the mixed gallery, 13 of 30 were correct and six were ambiguous.
Neither complete gallery gave a wrong answer. With English withheld,
six of 26 scored photos matched German, up from five of 16. The
additional case was Lae'zel, Vlaakith's Champion (img19). The margin
rule still had no eligible comparisons in either panel.

### Replay a local panel

The photos come from [NickThys] and [rootkow]. Use the 13 `test/picture*`
JPEGs from the first repository and `img1` through `img29` from the
second under `object-detection/images-and-labels`. Exclude duplicate
`img4` and group photos 14–18. The pinned revisions in that order are
`845cf81305b34a327996741a0c4b148f534f4a74` and
`50a297af8c365755f0a8564ba8f590f423b59d6b`.

[NickThys]: https://github.com/NickThys/MTG_Card_Scanner
[rootkow]: https://github.com/rootkow/mtg-card-scanner

The original run used full-resolution upright PNGs because the decoder
rejected all 23 phone JPEGs after EXIF rotation. We replayed the original
JPEGs after the orientation fix. All 23 produced identical upright pixels,
candidate scores and decisions. Four were identified, 14 lacked a complete
boundary and five failed alignment. Use the original JPEGs for new runs.

The English labels below follow filename order for the first source and
numeric order for the second. Each entry gives the set and collector
number. The phone photos skip the exclusions above.

```text
picture 01–07   AFR/312 AFR/175 AFR/219 AFR/40 AFR/55 AFR/90 AFR/219
picture 08–13   AFR/349 AFR/103 AFR/146 AFR/6 AFR/107 AFR/260
img 1–3         ONE/16 ULG/66 ULG/67
img 5–9         ONE/103 ONE/216 ONE/234 MAT/59 MAT/59
img 10–13       DST/163 DST/163 DST/163 CMM/310
img 19–24       CLB/29 CLB/124 ONE/294 TSR/26 ONE/97 DST/163
img 25–29       ONE/16 MAT/59 ONE/103 ONE/234 ONE/216
```

Use a local version 1 `known-prints.json` with Scryfall normal images.
Include supported paper printings for each name. Label each photograph
from the card before scoring. In `captures.json`, set `version` to 1 and
supply a `captures` array with `file` under `photos/`, its hex `sha256`,
`name`, uppercase `set`, string `collectorNumber` and `language` (default
`en`). Set the top-level `cropped` flag only for upright, rectified
inputs. The manual panel also records source hashes and clockwise
corners starting at the top left. Keep all images and reports local.

```sh
panel=/path/to/mtg-camera-margin-v1
mkdir -p artifacts/regression
node scripts/diagnose-camera-margin.mjs "$panel" \
  > artifacts/regression/camera-margin.json
node scripts/diagnose-camera-margin.mjs "$panel/manual" \
  > artifacts/regression/camera-corners.json
node scripts/diagnose-camera-margin.mjs "$panel/mixed" \
  > artifacts/regression/camera-mixed.json
```

## Why 13 expected printings failed alignment

On the English panel after PR #274, `alignment` covers three checks.
The 13 photos cover ten names, including four views of Blinkmoth Nexus.

- **Eight failed color.** Local geometry and content passed. Color
  agreement ranged from 0.165 to 0.589 against a 0.60 minimum. All eight
  passed the downstream stroke check when measured separately. That
  check alone cannot establish a printing or resolve a reprint mark.
- **Four failed content.** Blinkmoth Nexus (img10, 11, 24) and Deadly
  Dispute (img20) scored 0.530–0.634 against a 0.65 minimum. Hand-marked
  corners moved Deadly Dispute to a color rejection. Its year region
  still disagreed, even though its symbol and collector line matched.
- **One failed geometry.** Blinkmoth Nexus (img12) had six inliers but
  too little spatial coverage. No model spanned four zones in both images.
  Hand-marked corners got it past geometry and it then failed content.

To check for sleeve interference we moved the top edge of the four
488 × 680 Blinkmoth Nexus crops in by 20 pixels and the other edges by
10 pixels. We mapped those corners back to the originals before sampling.
Only img12 recovered. Content scores fell on the other three.

### Lighting experiments

The replay runs each choice against the whole gallery, then with the true
printing removed and with each wrong reference alone. `raw` omits lighting
correction. `rawColor` substitutes only the pre-correction color sketch,
keeping the corrected geometry, content, strokes and mark. The exploratory
`rawColorAtLimit` chooses that substitution for the entire photo only if a
white-balance gain reaches 1.08 or its reciprocal. It uses the existing
gain limits and never selects a view based on the winning score.

Each cell gives correct answers, wrong answers and wrong answers with
the true printing withheld. The mixed and manual panels reuse photos.

| Panel          |   Baseline |        Raw |  Raw color |   At limit |
| -------------- | ---------: | ---------: | ---------: | ---------: |
| English (36)   | 19 / 0 / 0 | 18 / 0 / 1 | 19 / 0 / 1 | 23 / 0 / 0 |
| Manual (23)    |  6 / 0 / 0 |  9 / 0 / 0 | 10 / 0 / 0 | 10 / 0 / 0 |
| Mixed (30)     | 13 / 0 / 6 | 16 / 2 / 2 | 17 / 2 / 2 | 16 / 0 / 5 |
| Sol Ring (307) | 46 / 0 / 0 | 43 / 0 / 0 | 41 / 0 / 0 | 46 / 0 / 0 |
| Tint test (9)  |  6 / 0 / 0 |  3 / 0 / 0 |  3 / 0 / 0 |  4 / 0 / 0 |

Always using the original colors lost four English answers and gained
four. It let the Lae'zel promo through when the original was missing
and selected German for both photos of Pestilent Syphoner in the full
mixed gallery. The conditional choice kept all 19 English answers and
recovered Clattering Skeletons, Sick and Tired, Sleeper's Guile and
Training Grounds. The same four improved with hand-marked corners.

We kept the raw-color rule experimental because we selected it after
inspecting these photos. It triggered on nine English photos and none
of the 302 usable Sol Ring frames. Five wrong answers remain with English
withheld in the mixed gallery. A controlled tint test exposed two losses
when the simulated color cast needed correction.

### Replay alignment

Use the local panels described above. The report separates actual
decisions from `detailProbe` scores on rejected transforms. A null
measurement means that the check did not run.

For the tint test, resize the E02 Unsummon scan to 488 pixels wide.
Use nine values of d from −0.16 to +0.16 in steps of 0.04. Multiply
the RGB bytes by (0.72 + d, 0.72, 0.72 − d), round and save as PNG.
Replay as cropped inputs against the two example printings. The
conditional rule lost d = −0.12 and −0.08.

```sh
panel=/path/to/mtg-camera-margin-v1
mkdir -p artifacts/regression
node scripts/diagnose-camera-alignment.mjs "$panel" \
  > artifacts/regression/alignment-english.json
for variant in manual mixed
do
  node scripts/diagnose-camera-alignment.mjs "$panel/$variant" \
    > "artifacts/regression/alignment-$variant.json"
done
node scripts/diagnose-camera-alignment.mjs --sol-ring /path/to/mtg-camera-v1 \
  > artifacts/regression/alignment-sol-ring.json
```

### Neutral border white balance

If a highlight gain hits its limit, the scanner checks whether the
adjusted highlights look neutral. It needs at least 16 bright samples
to reconsider the correction. If fewer than a quarter look neutral,
it estimates gains from the dark frame. A side needs at least 61 usable
samples out of 120. At least three sides must agree, and the gains must
stay inside the original limits. The scanner makes one choice per photo
before comparing any references.

The alignment report records `correction.highlightBalance` before the
fallback and `correction.balance` after it. `summary.borderBalanced`
counts photos using the border. The earlier lighting table describes the
scanner at PR #275. Rerun the same commands for the current baseline.

| Panel          | Used border | Correct before | Correct after |
| -------------- | ----------: | -------------: | ------------: |
| English (36)   |           5 |             19 |            22 |
| Manual (23)    |           4 |              6 |             9 |
| Mixed (30)     |           3 |             13 |            14 |
| Sol Ring (307) |           0 |             46 |            46 |
| Tint test (9)  |           0 |              6 |             6 |

The scanner recovered _Clattering Skeletons_, _Sick and Tired_ and
_Sleeper's Guile_. It kept every previously correct answer. The complete
galleries produced no wrong answers. The same six mixed-gallery photos
still matched German with English withheld.

We also tested the 32 scored English photos under nine simulated color
casts after rectification. We used the tint test above with a base of
0.84 in place of 0.72. An early version gained five answers but lost
eight. The final checks changed the correction for 18 of the 288 inputs.
Four gained a correct answer and none lost one. These are development
results on reused photos. Test new cards under different lighting before
relaxing the fallback criteria.

### Scanner handoff

Work paused after neutral-border white balance. On the 36 English photos,
the scanner identified 22 correctly and requested four retakes (two for
glare and two for missing boundaries). Ten failed alignment. Five failed
color agreement, four failed content agreement and one failed geometry.

When resuming, [replay the panels](#replay-alignment) and start with
Blinkmoth Nexus (img10, img11, img12 and img24). These four account for
three content failures and the geometry failure. A fixed sleeve inset
helped only img12. Compare the inner card edges with the sleeve edges
using paired sleeved and unsleeved photos under varied lighting.

Keep the missing-language check in the replay. With English withheld,
six photos still matched German printings. The original photos and
generated reports stay local.

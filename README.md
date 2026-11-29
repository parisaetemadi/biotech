# biotech-news

Daily biotech news digest, built from free RSS feeds by GitHub Actions. No API
key, no subscription, no model: everything here is keyword rules over headline
text, so the whole thing costs nothing to run.

The private dashboard in the `Personal` repo reads these files over HTTP. The
two repos share no code.

## What gets published

| File | What it holds | Refreshed |
| --- | --- | --- |
| `data/headlines.json` | Raw headlines, six outlets, 15 each | daily |
| `data/digest.json` | The digest: clustered stories, buckets, deals, companies, 14-day trend | daily |
| `data/trials.json` | Ten investigational drugs running the most late-stage industry trials | weekly |

## How the digest is built

```
fetch-headlines.mjs   six RSS feeds  ->  data/headlines.json
digest.mjs            rules only     ->  data/digest.json
```

1. **Cluster.** The same story at three outlets becomes one row crediting all
   three. Matching is on words that are *rare in that day's batch* — two
   write-ups of one deal share the names in it and little else, while "drug"
   and "trial" are in half the headlines and say nothing. Rare means a share
   of that day's batch, not a fixed count: at six outlets a big story's own
   name is in five headlines, and a fixed cutoff threw away the very word
   that identified it.
2. **Bucket.** Regulatory, trial data, deals, funding, cuts and
   setbacks, people and policy, science and tools. Weighted keywords, not a count: "FDA" has to outweigh
   three vague mentions of "data".
3. **Extract.** Deal size (`$3.3B`, `€22M`, `$450 million`), trial phase
   normalised from roman numerals, and the companies named, from a curated
   list.
4. **Rank.** Carried by more than one outlet, a number attached, an approval
   or a readout rather than a hire.
5. **Trend.** A rolling 14 days of bucket counts, so the page can say whether
   the week has been deal-heavy or data-heavy. One day's feed cannot.

## Sources

Fierce Biotech, Endpoints News, STAT News (biotech), BioPharma Dive, GEN,
Labiotech — all RSS. Endpoints and STAT are subscription sites; their
headlines and feed summaries are public, and the dashboard marks them.

Trials come from the ClinicalTrials.gov v2 API.

## Running it

```bash
node scripts/fetch-headlines.mjs
node scripts/digest.mjs
```

```bash
node scripts/digest.test.mjs
node scripts/trials-rank.test.mjs
```

The clustering and bucketing tests are scored against two fixtures of real
headlines with the duplicate pairs labelled by hand: `real-batch.json` (32
headlines from four outlets) and `wide-batch.json` (77 from six). Current
accuracy — bucketing 0.97 over 29 labelled headlines; clustering 5 of 7
labelled pairs on the narrow batch and 7 of 7 on the wide one, with no wrong
merges on either. The two it misses share only one distinctive word with
their twin.

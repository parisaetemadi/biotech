/* Tests for the headline digest. Run: node scripts/digest.test.mjs

   - Every judgement in biotech-digest.mjs is a keyword rule, so the only way
     to know a rule still works is to pin it against headlines shaped the way
     the feeds really write them. The strings below are real-world phrasing.
   - The bucket test is a scored harness over 24 labelled headlines rather
     than one happy case, and it fails if accuracy drops below 0.85. */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  classify, extractMoney, extractPhase, extractCompanies,
  titleWords, sameStory, cluster, prepare, cleanTitle, briefSummary, keyWords, buildDigest, mergeHistory
} from './digest.mjs';

let passed = 0;
const test = (name, fn) => {
  try { fn(); passed++; console.log(`  ok   ${name}`); }
  catch (e) { console.error(`  FAIL ${name}\n       ${e.message}`); process.exitCode = 1; }
};

console.log('classify');

const LABELLED = [
  ['FDA approves Vertex pain drug in landmark decision', 'regulatory'],
  ['Novartis gets a complete response letter for its kidney candidate', 'regulatory'],
  ['EMA panel backs Biogen Alzheimer drug after earlier rejection', 'regulatory'],
  ['FDA sets PDUFA date for Madrigal NASH follow-up', 'regulatory'],
  ['Lilly obesity pill hits primary endpoint in phase 3 trial', 'readout'],
  ['Topline data show Akero liver drug reversing fibrosis', 'readout'],
  ['Denali misses on key measure in phase 2 study', 'readout'],
  ['Interim results from the pivotal cohort disappoint', 'readout'],
  ['Bayer heads to Hansoh in $3.3B deal for phase 1 ADC', 'deal'],
  ['Pfizer acquires obesity biotech for $4.9 billion', 'deal'],
  ['Schrödinger signs €22M biologics collab with Enpicom', 'deal'],
  ['Merck licenses Chinese ADC in $2B pact', 'deal'],
  ['AstraZeneca and Roche team up on cardiometabolic programme', 'deal'],
  ['Neuro startup raises $75M Series B to push into the clinic', 'funding'],
  ['Gene editing outfit debuts on Nasdaq in oversubscribed IPO', 'funding'],
  ['Radiopharma player closes $120M crossover financing', 'funding'],
  ['Sarepta lays off 500 staff and discontinues two programmes', 'setback'],
  ['FDA places clinical hold on cell therapy after safety signal', 'setback'],
  ['Biotech winds down after its lead asset fails', 'setback'],
  ['Teva sues over patent on blockbuster inhaler', 'setback'],
  ['Moderna names new chief financial officer', 'people'],
  ['Longtime Genmab CEO steps down', 'people'],
  ['Congress revives drug pricing bill ahead of recess', 'people'],
  ['Medicare negotiation list adds 15 more medicines', 'people'],
  ['Poxvirus Machinery Mapped with Electron Microscopy Shows Paired Engines', 'science'],
  ['BCR-MERFISH Reveals Spatial Organization of Antibody-Producing Cells', 'science'],
  ['CGT Manufacturing Success in Asia Requires Standardization and Flexibility', 'science'],
  ['Kymera eczema pill meets goals in mid-stage trial', 'readout'],
  ['Phase 2 data for the AI-designed molecule read out this morning', 'readout']
];

test('labelled headlines land in the right bucket at least 85% of the time', () => {
  const wrong = LABELLED.filter(([text, want]) => classify(text).id !== want);
  const accuracy = (LABELLED.length - wrong.length) / LABELLED.length;
  assert.ok(accuracy >= 0.85,
    `accuracy ${accuracy.toFixed(2)}; missed:\n       ` +
    wrong.map(([t, want]) => `${want} -> ${classify(t).id}: ${t}`).join('\n       '));
  console.log(`       accuracy ${accuracy.toFixed(2)} over ${LABELLED.length} headlines`);
});

test('a headline with no keyword at all falls through to other', () => {
  assert.equal(classify('A quiet morning in the sector').id, 'other');
});

test('regulatory beats trial wording when both appear', () => {
  assert.equal(classify('FDA approves the phase 3 drug after reviewing trial data').id, 'regulatory');
});

console.log('extractMoney');

test('reads the common ways a deal size is written', () => {
  const cases = [
    ['$3.3B deal', 3300], ['$4.9 billion takeover', 4900], ['€22M collab', 23.8],
    ['raises $75M', 75], ['£500m payout', 635], ['$1.2bn upfront', 1200],
    ['a $450 million milestone', 450]
  ];
  cases.forEach(([text, usdM]) => {
    const got = extractMoney(text);
    assert.ok(got, `nothing found in ${text}`);
    assert.ok(Math.abs(got.usdM - usdM) < 1, `${text}: got ${got.usdM}, want ${usdM}`);
  });
});

test('keeps the string as written so the card can show it', () => {
  assert.equal(extractMoney('Bayer pays $3.3B upfront').raw, '$3.3B');
});

test('a headline with no number is not given one', () => {
  assert.equal(extractMoney('Pfizer acquires obesity biotech'), null);
});

test('a bare year is not mistaken for money', () => {
  assert.equal(extractMoney('Guidance cut for 2027'), null);
});

console.log('extractPhase');

test('normalises roman numerals and split phases', () => {
  assert.equal(extractPhase('a Phase III readout'), 'Phase 3');
  assert.equal(extractPhase('phase 1/2 trial'), 'Phase 1/2');
  assert.equal(extractPhase('Phase II/III study'), 'Phase 2/3');
  assert.equal(extractPhase('phase 1 ADC'), 'Phase 1');
  assert.equal(extractPhase('no phase here'), null);
});

console.log('extractCompanies');

test('finds the companies named and keeps the longer name', () => {
  assert.deepEqual(extractCompanies('Bayer heads to Hansoh for an ADC').sort(), ['Bayer', 'Hansoh']);
  assert.deepEqual(extractCompanies('Eli Lilly obesity pill wins out'), ['Eli Lilly']);
});

test('does not match a name inside another word', () => {
  assert.deepEqual(extractCompanies('Mercked up the schedule'), []);
});

console.log('cluster');

const item = (title, source, pubDate = '2026-11-28T10:00:00.000Z', description = '') =>
  ({ title, link: `https://x/${encodeURIComponent(title)}`, pubDate, description });

test('one story at three outlets becomes one row crediting all three', () => {
  const raw = { sources: {
    a: { name: 'Fierce Biotech', items: [item('Pfizer acquires obesity biotech Metsera for $4.9 billion', 'a')] },
    b: { name: 'Endpoints News', items: [item('Pfizer to acquire Metsera in $4.9 billion obesity deal', 'b')] },
    c: { name: 'STAT News', items: [item('Pfizer buys Metsera for $4.9 billion in obesity push', 'c')] }
  } };
  const digest = buildDigest(raw, []);
  assert.equal(digest.counts.headlines, 3);
  assert.equal(digest.counts.stories, 1);
  assert.equal(digest.stories[0].outlets.length, 3);
  assert.equal(digest.counts.multiOutlet, 1);
});

test('two unrelated stories are not merged', () => {
  const kept = cluster([
    { ...item('Pfizer acquires obesity biotech Metsera'), source: 'A', summary: '' },
    { ...item('FDA approves Vertex non-opioid painkiller'), source: 'B', summary: '' }
  ].map(prepare));
  assert.equal(kept.length, 2);
});

test('the longer summary survives the merge', () => {
  const kept = cluster([
    { ...item('Pfizer acquires obesity biotech Metsera'), source: 'A', summary: 'short' },
    { ...item('Pfizer acquires obesity biotech Metsera today'), source: 'B', summary: 'a much longer description of the same story' }
  ].map(prepare));
  assert.equal(kept.length, 1);
  assert.match(kept[0].summary, /much longer/);
});

console.log('cleanTitle');

test('strips numeric entities and an outlet\'s own paywall prefix', () => {
  assert.equal(cleanTitle('STAT+: Roche&#8217;s drug wins FDA nod'), 'Roche’s drug wins FDA nod');
  assert.equal(cleanTitle('Deal worth &#36;3B &amp; more'), 'Deal worth $3B & more');
});

test('leaves an ordinary headline alone', () => {
  const plain = 'FDA approves BridgeBio muscular dystrophy drug';
  assert.equal(cleanTitle(plain), plain);
});

console.log('briefSummary');

test('does not split a sentence inside a number', () => {
  const out = briefSummary('The agency said it expects to save $9.2 billion on drugs next year. More follows.');
  assert.ok(out.startsWith('The agency'), out);
});

test('keeps a space between the sentences it joins', () => {
  const out = briefSummary('First sentence here. Second one follows.');
  assert.equal(out, 'First sentence here. Second one follows.');
});

test('strips markup that reached the feed as escaped tags', () => {
  assert.equal(briefSummary('<img src="x.jpg"> Real text here.'), 'Real text here.');
});

test('marks a blurb the feed had already cut off', () => {
  const out = briefSummary('Wall Street analysts expect the launch to be slow given how few centres can');
  assert.ok(out.endsWith('…'), out);
});

test('an empty description gives an empty string, not undefined', () => {
  assert.equal(briefSummary(''), '');
  assert.equal(briefSummary(null), '');
});

test('decodes the named entities the feeds emit', () => {
  assert.equal(cleanTitle('Regeneron&rsquo;s rival'), 'Regeneron’s rival');
  assert.equal(cleanTitle('Sanofi &mdash; Insmed'), 'Sanofi — Insmed');
});

console.log('keyWords');

test('keeps names and figures, drops ordinary words', () => {
  const k = keyWords('Bayer goes to Hansoh for ADC deal worth $150M up front');
  assert.ok(k.has('hansoh'), [...k].join(','));
  assert.ok(!k.has('front'), [...k].join(','));
});

test('counts the first word, where a company name usually sits', () => {
  assert.ok(keyWords('Roche wins second FDA nod').has('roche'));
});

test('strips the possessive so the key matches the word', () => {
  assert.ok(keyWords('Roche’s drug wins a nod').has('roche'));
});

console.log('cluster — real batch');

/* One real day of 32 headlines across four outlets, with the pairs that are
   the same story labelled by hand. Measured rather than spot-checked: a
   single happy case told us nothing, and three separate clustering bugs
   (first match instead of best, entity junk acting as a rare word, a plain
   word-overlap ratio) only showed up against the whole batch. */
const REAL_BATCH = JSON.parse(readFileSync(new URL('./fixtures/real-batch.json', import.meta.url), 'utf8'));

// Each pair is two substrings that identify headlines belonging to one story.
const SAME_STORY_PAIRS = [
  ['head to Hansoh in $3.3B', 'Bayer goes to Hansoh'],
  ['first FDA-approved drug, from BridgeBio', 'FDA approves BridgeBio'],
  ['wins second FDA nod', 'oral SERD'],
  ['38-year history behind Insmed', '$41B Insmed buy'],
  ['savings from third round', 'Medicare sets 2028 prices'],
  ['FDA approves Cogent', 'Cogent prepares for first commercial launch'],
  ['Kymera eczema pill', 'competitor for Dupixent eczema']
];

// Pairs that share a company or a word but are plainly different stories.
const DIFFERENT_STORY_PAIRS = [
  ['head to Hansoh in $3.3B', 'Bayer pulls blockbuster drug'],
  ['Bristol Myers reports one Phase 3', 'Bristol Myers taps a new finance head'],
  ['FDA extends assessment of experimental Vertex', 'FDA approves BridgeBio'],
  ['FDA approves Cogent', 'wins second FDA nod'],
  ['Thermo Fisher Scientific nabs FDA', 'FDA issues noncompliance letters']
];

const realClusters = (() => {
  const items = REAL_BATCH.map(h => ({ ...h, link: `https://x/${encodeURIComponent(h.title)}` }));
  return cluster(items.map(prepare));
})();

const clusterOf = fragment => realClusters.find(c =>
  c.title.includes(fragment) || (c.merged || []).some(m => m.title.includes(fragment)));

test('every headline ends up in exactly one cluster', () => {
  // Counted by headlines absorbed, not outlets: one outlet running the same
  // story twice merges without adding to the outlet list.
  const total = realClusters.reduce((n, c) => n + 1 + c.merged.length, 0);
  assert.equal(total, REAL_BATCH.length,
    `${total} placed out of ${REAL_BATCH.length}`);
});

test('finds most of the hand-labelled duplicate pairs', () => {
  const found = SAME_STORY_PAIRS.filter(([a, b]) => {
    const ca = clusterOf(a), cb = clusterOf(b);
    return ca && cb && ca === cb;
  });
  const recall = found.length / SAME_STORY_PAIRS.length;
  console.log(`       recall ${found.length}/${SAME_STORY_PAIRS.length} (${recall.toFixed(2)})`);
  assert.ok(recall >= 0.7,
    'missed: ' + SAME_STORY_PAIRS.filter(p => !found.includes(p)).map(p => p[0]).join('; '));
});

test('merges none of the hand-labelled different pairs', () => {
  const wrong = DIFFERENT_STORY_PAIRS.filter(([a, b]) => {
    const ca = clusterOf(a), cb = clusterOf(b);
    return ca && cb && ca === cb;
  });
  assert.equal(wrong.length, 0,
    'wrongly merged: ' + wrong.map(([a, b]) => `${a} + ${b}`).join('; '));
});

console.log('cluster — wide batch (six outlets)');

/* The same day pulled from six outlets instead of four: 77 headlines, where
   a widely covered story's own name appears in five of them. The fixed
   rarity cutoff disqualified exactly that word, and the Sanofi/Insmed buyout
   published as three separate rows in the deals table. */
const WIDE_BATCH = JSON.parse(readFileSync(new URL('./fixtures/wide-batch.json', import.meta.url), 'utf8'));

const WIDE_SAME = [
  ['Sanofi inks massive $41B Insmed buyout', 'Sanofi to buy Insmed for $41B'],
  ['With Planned $41B Insmed Acquisition', 'Sanofi, with $41B Insmed buy'],
  ['38-year history behind Insmed', 'Sanofi to buy Insmed for $41B'],
  ['head to Hansoh in $3.3B', 'Bayer goes to Hansoh'],
  ['first FDA-approved drug, from BridgeBio', 'FDA approves BridgeBio'],
  ['wins second FDA nod', 'oral SERD'],
  ['Kymera eczema pill', 'Kymera Therapeutics reports mid-stage eczema']
];

const WIDE_DIFFERENT = [
  ['head to Hansoh in $3.3B', 'Bayer pulls blockbuster drug'],
  ['Sanofi to buy Insmed for $41B', 'FDA approves BridgeBio'],
  ['Kymera eczema pill', 'wins second FDA nod'],
  ['FDA approves BridgeBio', 'oral SERD'],
  ['New biotech aims to develop next generation CAR-T', '10 U.S. biotech incubators']
];

const wideClusters = cluster(
  WIDE_BATCH.map(h => ({ ...h, link: `https://x/${encodeURIComponent(h.title)}` })).map(prepare)
);

const wideClusterOf = fragment => wideClusters.find(c =>
  c.title.includes(fragment) || (c.merged || []).some(m => m.title.includes(fragment)));

test('every wide-batch headline ends up in exactly one cluster', () => {
  const total = wideClusters.reduce((n, c) => n + 1 + c.merged.length, 0);
  assert.equal(total, WIDE_BATCH.length, `${total} placed out of ${WIDE_BATCH.length}`);
});

test('a story five outlets ran is still one story', () => {
  const found = WIDE_SAME.filter(([a, b]) => {
    const ca = wideClusterOf(a), cb = wideClusterOf(b);
    return ca && cb && ca === cb;
  });
  const recall = found.length / WIDE_SAME.length;
  console.log(`       recall ${found.length}/${WIDE_SAME.length} (${recall.toFixed(2)})`);
  assert.ok(recall >= 0.7,
    'missed: ' + WIDE_SAME.filter(p => !found.includes(p)).map(p => p[0]).join('; '));
});

test('the wider pull merges none of the labelled different pairs', () => {
  const wrong = WIDE_DIFFERENT.filter(([a, b]) => {
    const ca = wideClusterOf(a), cb = wideClusterOf(b);
    return ca && cb && ca === cb;
  });
  assert.equal(wrong.length, 0, 'wrongly merged: ' + wrong.map(([a, b]) => `${a} + ${b}`).join('; '));
});

test('one deal publishes one row, whatever the headline count', () => {
  const digest = buildDigest({ sources: { all: { name: 'All', items: WIDE_BATCH.map(h => ({ ...h, description: h.summary, link: `https://x/${encodeURIComponent(h.title)}` })) } } }, []);
  const insmed = digest.deals.filter(d => /Insmed/i.test(d.title));
  assert.ok(insmed.length <= 1, `${insmed.length} rows for one deal: ` + insmed.map(d => d.raw).join(', '));
});

console.log('buildDigest');

const SAMPLE = { sources: {
  fierce: { name: 'Fierce Biotech', items: [
    item('Bayer becomes latest Big Pharma to head to Hansoh in $3.3B deal for phase 1 ADC', 'f'),
    item('Sarepta lays off 500 staff and discontinues two gene therapy programmes', 'f'),
    item('Moderna names new chief financial officer', 'f')
  ] },
  endpoints: { name: 'Endpoints News', items: [
    item('Bayer licenses Hansoh phase 1 ADC in $3.3B agreement', 'e'),
    item('FDA approves Vertex non-opioid painkiller in landmark decision', 'e'),
    item('Obesity startup raises $75M Series B', 'e')
  ] }
} };

test('counts, buckets and shares describe the same set of stories', () => {
  const d = buildDigest(SAMPLE, []);
  assert.equal(d.counts.headlines, 6);
  assert.equal(d.counts.stories, 5);
  const bucketTotal = d.buckets.reduce((n, b) => n + b.count, 0);
  assert.equal(bucketTotal, d.counts.stories);
  assert.ok(d.buckets.every(b => b.count > 0));
});

test('the lead story is the one two outlets ran with a number on it', () => {
  const d = buildDigest(SAMPLE, []);
  assert.match(d.leads[0].title, /Bayer/);
  assert.equal(d.leads[0].outlets.length, 2);
});

test('deals are ordered by size and keep the original string', () => {
  const d = buildDigest(SAMPLE, []);
  assert.deepEqual(d.deals.map(x => x.raw), ['$3.3B', '$75M']);
});

test('history keeps one entry per day and at most fourteen', () => {
  const day = n => ({ date: `2026-11-${String(n).padStart(2, '0')}`, stories: n, buckets: {} });
  const long = mergeHistory(Array.from({ length: 20 }, (_, i) => day(i + 1)), day(28));
  assert.equal(long.length, 14);
  assert.equal(long.at(-1).date, '2026-11-28');

  const sameDay = mergeHistory([day(28)], { date: '2026-11-28', stories: 99, buckets: {} });
  assert.equal(sameDay.length, 1);
  assert.equal(sameDay[0].stories, 99);
});

test('an empty feed produces a digest rather than a crash', () => {
  const d = buildDigest({ sources: {} }, []);
  assert.equal(d.counts.stories, 0);
  assert.deepEqual(d.buckets, []);
  assert.equal(d.window, null);
  assert.equal(d.history.length, 1);
});

console.log(`\n${passed} passed`);

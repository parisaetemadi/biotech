/* Turns the day's raw headlines into a digest the dashboard can draw.

   - Reads data/headlines.json (written by fetch-headlines.mjs) and writes
     data/digest.json. No network, no API key, no model: every
     judgement here is a keyword rule, so it costs nothing to run daily.
   - Clusters the same story across outlets, so "three outlets ran it" becomes
     the measure of what mattered rather than a count of cards.
   - Pulls the facts a biotech headline actually carries: which bucket it
     belongs to, the deal size, the trial phase, the companies named.
   - Keeps a rolling 14 days of bucket counts so the page can show whether
     this week is deal-heavy or data-heavy, which one day's feed cannot say.
   - Exports its pure functions for scripts/digest.test.mjs; main()
     only runs when the file is executed directly. */

import { readFile, writeFile, mkdir } from 'node:fs/promises';

const BUCKETS = [
  { id: 'regulatory', weight: 2, label: 'Regulatory', patterns: [
    /\bfda\b/, /\bema\b/, /\bchmp\b/, /\bmhra\b/, /approv/, /\bcrl\b/,
    /complete response letter/, /\bpdufa\b/, /breakthrough (?:therapy|designation)/,
    /fast track/, /orphan drug/, /priority review/, /\breject/, /\blabel\b/,
    /clearance/, /advisory committee/, /\badcomm\b/, /\bbla\b/, /\bnda\b/, /\bind\b/
  ] },
  { id: 'readout', weight: 1, label: 'Trial data', patterns: [
    /\bphase\s*[1-4i]/, /topline/, /readout/, /primary endpoint/, /\bdata\b/,
    /\btrial\b/, /\bstudy\b/, /interim/, /met the/, /\bmissed\b/, /\bfailed\b/,
    /\bresults\b/, /open-label/, /pivotal/, /\bcohort\b/
  ] },
  { id: 'deal', weight: 1.6, label: 'Deals & M&A', patterns: [
    /acquir/, /acquisition/, /\bmerger\b/, /\bbuys?\b/, /\bbought\b/, /takeover/,
    /licens/, /\bdeal\b/, /partnership/, /partners with/, /collaborat/, /\bpact\b/,
    /teams? up/, /snaps up/, /option to/, /\bjoint venture\b/, /\bdivest/, /\bspin\s?-?out\b/
  ] },
  { id: 'funding', weight: 1.6, label: 'Funding & IPOs', patterns: [
    /\braise[sd]?\b/, /\bseries [a-f]\b/, /\bipo\b/, /financing/, /\bfunding\b/,
    /venture/, /oversubscribed/, /crossover/, /\bgrant\b/, /\bdebuts? on\b/,
    /\bnasdaq\b/, /\bvaluation\b/, /\bseed\b/
  ] },
  { id: 'setback', weight: 1.4, label: 'Cuts & setbacks', patterns: [
    /layoff/, /\bcuts?\b/, /restructur/, /discontinu/, /\bhalts?\b/, /\bpaus/,
    /clinical hold/, /bankrupt/, /\bshut/, /\baxes\b/, /\bscrap/, /lawsuit/,
    /\bsues\b/, /patent/, /recall/, /\bwinds? down\b/, /\bdelay/, /safety signal/
  ] },
  { id: 'people', weight: 1.4, label: 'People & policy', patterns: [
    /\bceo\b/, /\bcfo\b/, /\bcso\b/, /\bchief\b/, /\bappoints?\b/, /\bhires?\b/,
    /steps down/, /\bnames\b/, /\bresign/, /\bboard\b/, /\bcongress\b/,
    /\bmedicare\b/, /\bmedicaid\b/, /\btariff/, /\bpolicy\b/, /\bpricing\b/
  ] },
  // Last and lightest on purpose. GEN and Labiotech publish research and
  // technique pieces that no other bucket describes, but a phase 2 readout
  // that happens to say "model" is still a readout, so this only wins when
  // nothing else matched much.
  { id: 'science', weight: 0.8, label: 'Science & tools', patterns: [
    /\breveal/, /\bmapp(?:ed|ing)\b/, /\bgenetics\b/, /\bgenomic/, /microscopy/,
    /\bcell types?\b/, /\bassay\b/, /\bimaging\b/, /manufactur/, /\bspatial\b/,
    /\bsequencing\b/, /\bin mice\b/, /\bbiomarker/, /\bstandardi[sz]/,
    /\bworkflows?\b/, /\bantibody-producing\b/, /\belectron\b/, /\bcryo-?em\b/
  ] },
];

const COMPANIES = [
  'AbbVie', 'Abcellera', 'Agios', 'Akero', 'Alector', 'Alkermes', 'Alnylam',
  'Amgen', 'Apellis', 'Arcus', 'Argenx', 'Arrowhead', 'Astellas', 'AstraZeneca',
  'Avidity', 'Bayer', 'Beam', 'BeiGene', 'Biogen', 'BioMarin', 'BioNTech',
  'Blueprint Medicines', 'Boehringer Ingelheim', 'BridgeBio', 'Bristol Myers Squibb',
  'Bristol-Myers', 'Caribou', 'Cogent Biosciences', 'Cogent', 'Catalent', 'Celldex', 'Cerevel', 'Charles River',
  'Corcept', 'CRISPR Therapeutics', 'Cytokinetics', 'Daiichi Sankyo',
  'Denali', 'DiaMedica', 'Editas', 'Eisai', 'Eli Lilly', 'Lilly', 'Exelixis', 'Galapagos',
  'Genentech', 'Genmab', 'Gilead', 'GSK', 'GlaxoSmithKline', 'Hansoh',
  'Iambic', 'Illumina', 'Incyte', 'Invivyd', 'Insmed', 'Intellia', 'Ionis', 'Ipsen', 'Iqvia',
  'Johnson & Johnson', 'Jazz Pharmaceuticals', 'Karuna', 'Kymera', 'Legend Biotech',
  'Madrigal', 'Merck', 'Mineralys', 'Moderna', 'Neurocrine', 'Novartis',
  'Novo Nordisk', 'Nuvalent', 'Otsuka', 'Pharming', 'Pfizer', 'Protagonist', 'Prothena',
  'Recursion', 'Regeneron', 'Relay', 'Replimune', 'Revolution Medicines',
  'Rhythm', 'Roche', 'Sage Therapeutics', 'Sanofi', 'Sarepta', 'Schrödinger',
  'Scholar Rock', 'Servier', 'Shionogi', 'Soleno', 'Summit Therapeutics',
  'Sumitomo', 'Takeda', 'Tempus', 'Tourmaline', 'Teva', 'Thermo Fisher', 'Travere',
  'Ultragenyx', 'UCB', 'Vaxcyte', 'Verona', 'Vertex', 'Viking Therapeutics',
  'Vir Biotechnology', 'Wave Life Sciences', 'Xenon', 'Zealand Pharma', 'Zentalis'
];

// Only so deals can be put in order of size. Not accounting: the rate is
// fixed here rather than fetched, and the card shows the original string.
const FX_TO_USD = { $: 1, '€': 1.08, '£': 1.27, '¥': 0.0065 };
const SCALE = { k: 0.001, m: 1, b: 1000, bn: 1000, t: 1e6, thousand: 0.001, million: 1, billion: 1000, trillion: 1e6 };

const TITLE_NOISE = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'its', 'after', 'over',
  'into', 'says', 'said', 'new', 'first', 'more', 'than', 'amid', 'what', 'how',
  'will', 'could', 'about', 'their', 'while', 'been', 'have', 'they'
]);

// Feeds that reach us with entities still in them, and the "STAT+:" style
// prefix an outlet puts on its own paywalled items, which is not part of the
// story and matched every other item from that outlet.
// Feed summaries arrive with markup and half-sentences in them. Two sentences
// is the whole brief: enough to know whether the story matters, short enough
// that four of them fit on a card.
const SUMMARY_MAX = 260;

export function briefSummary(text) {
  const plain = cleanTitle(String(text || '').replace(/<[^>]*>/g, ' '));
  if (!plain) return '';
  let out = '';
  // Split on boundaries rather than match sentences. A sentence ends only
  // where punctuation is followed by a space and a new sentence's first
  // character — splitting on any full stop cut "$9.2 billion" in half, and
  // matching instead of splitting silently dropped everything before it, so
  // the summary began "2 billion on drugs...".
  for (const sentence of plain.split(/(?<=[.!?])\s+(?=["“'(\[]?[A-Z0-9$€£])/)) {
    if (out && (out + sentence).length + 1 > SUMMARY_MAX) break;
    // The split consumed the space between sentences; put one back.
    out += (out ? ' ' : '') + sentence;
    if (out.length > 150) break;
  }
  out = (out || plain).trim();
  // Nothing ended a sentence, so this is a truncated feed blurb: cut it at a
  // word and say so, rather than stopping mid-word as though it were whole.
  if (out.length > SUMMARY_MAX || (out === plain && !/[.!?]$/.test(out))) {
    out = out.slice(0, SUMMARY_MAX).replace(/\s+\S*$/, '') + '…';
  }
  return out;
}

export function cleanTitle(title) {
  return String(title || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&(?:rsquo|apos|#39);/g, '’').replace(/&lsquo;/g, '‘')
    .replace(/&(?:ldquo|rdquo);/g, '"').replace(/&mdash;/g, '—')
    .replace(/&ndash;/g, '–').replace(/&hellip;/g, '…')
    .replace(/^\s*[A-Z][A-Za-z ]{1,12}\+\s*:\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function titleWords(title) {
  return cleanTitle(title).toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/)
    // A pure number is never the subject of a story, and a year or a stray
    // entity code is rare by definition, so it would weigh heavily.
    .filter(w => w.length > 3 && !TITLE_NOISE.has(w) && !/^\d+$/.test(w));
}

export function sameStory(a, b, threshold = 0.6) {
  if (!a.length || !b.length) return false;
  const other = new Set(b);
  const hits = a.filter(w => other.has(w)).length;
  return hits / Math.min(a.length, b.length) >= threshold;
}

// How many of the day's headlines each word appears in. Two outlets writing up
// one deal rarely share much beyond the names in it — "Bayer goes to Hansoh
// for ADC deal worth $150M up front" and "Bayer becomes latest Big Pharma to
// head to Hansoh in $3.3B deal for phase 1 ADC" overlap on four words out of
// fifteen — so a plain ratio left them as two cards. Counting only the words
// that are rare in today's batch finds them: "hansoh" and "adc" are in two
// headlines, "drug" and "trial" are in a dozen and say nothing.
export function docFrequency(storiesWords) {
  const df = new Map();
  storiesWords.forEach(words => new Set(words).forEach(w => df.set(w, (df.get(w) || 0) + 1)));
  return df;
}

const RARE_SHARE = 0.08;
const RARE_MIN_DF = 3;
const RARE_SHARED_MIN = 2;

// Rarity is a share of the batch, not a fixed count. At four outlets a widely
// covered name appeared in three headlines; at six it appears in five, and a
// fixed cutoff of three then disqualified the very word that identified the
// story — the Sanofi/Insmed buyout came out as three separate rows in the
// deals table, each with the same $41B on it.
export function rareCutoff(batchSize) {
  return Math.max(RARE_MIN_DF, Math.ceil(batchSize * RARE_SHARE));
}

// Words that name something: capitalised, or carrying a digit. The first
// word counts too — it is where "Roche" and "Medicare" sit, and dropping it
// as "capitalised either way" lost four of seven labelled pairs. Only words
// that already overlap are tested against this, and those are never ordinary
// sentence words. Rare words alone merged "New biotech aims to
// develop next generation CAR-T" into "10 U.S. biotech incubators supporting
// the next generation of startups" — "next" and "generation" are rare in a
// day's batch and name nothing. An entity has to be shared as well.
export function keyWords(title) {
  return new Set(
    cleanTitle(title).split(/\s+/)
      // The possessive first: "Roche’s" became the key "roches", which never
      // matched the word "roche" that the overlap had actually found.
      .map(w => w.replace(/[’'`]s\b/, '').replace(/[^A-Za-z0-9-]/g, ''))
      .filter(w => w.length > 3 && (/^[A-Z]/.test(w) || /\d/.test(w)))
      .map(w => w.toLowerCase())
  );
}

export function sharedRareWords(a, b, df, cutoff = RARE_MIN_DF) {
  const other = new Set(b);
  return a.filter(w => other.has(w) && (df.get(w) || 0) <= cutoff);
}

export function classify(text) {
  const hay = String(text || '').toLowerCase();
  let best = null;
  for (const bucket of BUCKETS) {
    const hits = bucket.patterns.reduce((n, re) => n + (re.test(hay) ? 1 : 0), 0);
    if (hits === 0) continue;
    // Weighted, not counted. "Data", "trial" and "study" appear in almost
    // every biotech headline, so a plain count made every approval story a
    // trial-data story; a decisive marker like "FDA" or "acquires" has to
    // outweigh three vague ones. Ties go to the bucket listed first.
    const score = hits * bucket.weight;
    if (!best || score > best.score) best = { id: bucket.id, label: bucket.label, score };
  }
  return best ? { id: best.id, label: best.label } : { id: 'other', label: 'Everything else' };
}

export function extractMoney(text) {
  const str = String(text || '');
  const symbol = str.match(/([$€£¥])\s?(\d+(?:[.,]\d+)?)\s*(k|m|b|bn|t|thousand|million|billion|trillion)?\b/i);
  if (!symbol) return null;
  const [, cur, num, rawScale] = symbol;
  const scale = SCALE[(rawScale || 'm').toLowerCase()] ?? 1;
  const value = parseFloat(num.replace(',', '.'));
  if (!isFinite(value)) return null;
  return {
    raw: symbol[0].replace(/\s+/g, ' ').trim(),
    currency: cur,
    usdM: Math.round(value * scale * (FX_TO_USD[cur] ?? 1) * 10) / 10
  };
}

const ROMAN = { i: '1', ii: '2', iii: '3', iv: '4' };

export function extractPhase(text) {
  const m = String(text || '').match(/\bphase\s*(1|2|3|4|i{1,3}|iv)\b(?:\s*\/\s*(1|2|3|4|i{1,3}|iv)\b)?/i);
  if (!m) return null;
  const norm = part => ROMAN[String(part).toLowerCase()] || String(part);
  return `Phase ${norm(m[1])}${m[2] ? `/${norm(m[2])}` : ''}`;
}

export function extractCompanies(text) {
  const str = String(text || '');
  const found = [];
  for (const name of COMPANIES) {
    const re = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
    if (re.test(str)) found.push(name);
  }
  // "Eli Lilly" also matches "Lilly"; keep the longer name only.
  return found.filter(a => !found.some(b => b !== a && b.toLowerCase().includes(a.toLowerCase())));
}

export function flatten(raw) {
  return Object.values(raw?.sources || {})
    .flatMap(src => (src.items || []).map(item => ({
      title: cleanTitle(item.title),
      link: item.link,
      pubDate: item.pubDate,
      summary: briefSummary(item.description || ''),
      source: src.name
    })))
    .filter(item => item.title && item.link);
}

// Rare-word agreement alone merges any two stories about one big company —
// Bristol Myers reporting a phase 3 result and Bristol Myers hiring a finance
// chief share two rare words and nothing else. Requiring the same bucket
// separates them, and a story the rules could not bucket is allowed to join
// one that they could.
function bucketsAgree(a, b) {
  return a.bucket === b.bucket;
}

export function cluster(prepared) {
  const df = docFrequency(prepared.map(p => p.words));
  const cutoff = rareCutoff(prepared.length);
  const items = [...prepared].sort((a, b) => new Date(b.pubDate || 0) - new Date(a.pubDate || 0));

  const kept = [];
  for (const item of items) {
    // The best match, not the first one found. Taking the first put a Roche
    // breast-cancer approval onto a Cogent stomach-cancer approval, because
    // that pair came up earlier in the list and shared just enough.
    let twin = null;
    let twinStrength = 0;
    for (const k of kept) {
      if (!bucketsAgree(k, item)) continue;
      const shared = sharedRareWords(k.words, item.words, df, cutoff);
      // Both routes need a shared name. Word overlap alone merged a CAR-T
      // startup into a list of incubators on "next" and "generation".
      if (!shared.some(w => k.keys.has(w) && item.keys.has(w))) continue;
      const rare = shared.length;
      const ratioMatch = sameStory(k.words, item.words, 0.5);
      if (!ratioMatch && rare < RARE_SHARED_MIN) continue;
      const strength = rare + (ratioMatch ? RARE_SHARED_MIN : 0);
      if (strength > twinStrength) { twin = k; twinStrength = strength; }
    }
    if (!twin) { kept.push({ ...item, outlets: [item.source], merged: [] }); continue; }

    if (!twin.outlets.includes(item.source)) twin.outlets.push(item.source);
    // Kept so the page can show how the other outlets worded it, and so the
    // clustering harness can tell which headlines were absorbed into which.
    twin.merged.push({ title: item.title, link: item.link, source: item.source });
    if ((item.summary || '').length > (twin.summary || '').length) twin.summary = item.summary;
    // One outlet leads on the money up front, another on the total. The bigger
    // number is the size of the deal, so it is the one kept.
    if (item.money && (!twin.money || item.money.usdM > twin.money.usdM)) twin.money = item.money;
    if (!twin.phase && item.phase) twin.phase = item.phase;
    twin.companies = [...new Set([...twin.companies, ...item.companies])];
    // The headline that carries the number is the more useful one to show.
    // titleMoney always describes the title currently displayed, so it moves
    // only when the title does — carrying the largest figure across the
    // cluster instead left a feature piece showing as the day's biggest deal.
    const better = (item.titleMoney && !twin.titleMoney) ||
      (Boolean(item.titleMoney) === Boolean(twin.titleMoney) && item.title.length > twin.title.length);
    if (better) {
      twin.merged[twin.merged.length - 1] = { title: twin.title, link: twin.link, source: twin.source };
      twin.title = item.title;
      twin.link = item.link;
      twin.source = item.source;
      twin.titleMoney = item.titleMoney;
    }
  }
  return kept;
}

export function prepare(item) {
  const text = `${item.title} ${item.summary || ''}`;
  const bucket = classify(text);
  const money = extractMoney(text);
  return {
    ...item,
    words: titleWords(item.title),
    keys: keyWords(item.title),
    bucket: bucket.id,
    bucketLabel: bucket.label,
    money,
    // Money found in the headline itself, kept apart from money anywhere in
    // the text. A drug priced at "nearly $1 million a year" inside a summary
    // is not a deal, and tagging the approval with it read as one.
    titleMoney: extractMoney(item.title),
    phase: extractPhase(text),
    companies: extractCompanies(text)
  };
}

// What to read first: carried by more than one outlet, a number attached, and
// an approval or a readout rather than a hire.
export function enrich(story) {
  const { words, keys, ...rest } = story;
  return {
    ...rest,
    // Recomputed from the story as it will be shown. The union across merged
    // write-ups put Pfizer beside the Sanofi/Insmed deal, because another
    // outlet's blurb mentioned it.
    companies: extractCompanies(`${story.title} ${story.summary || ''}`),
    score: story.outlets.length * 3
      + (story.money ? 2 : 0)
      + (story.bucket === 'regulatory' || story.bucket === 'readout' ? 2 : 0)
      + (story.bucket === 'deal' ? 1 : 0)
  };
}

export function tally(stories) {
  const counts = new Map();
  stories.forEach(s => counts.set(s.bucket, (counts.get(s.bucket) || 0) + 1));
  const total = stories.length || 1;
  return [...BUCKETS, { id: 'other', label: 'Everything else' }]
    .map(b => ({ id: b.id, label: b.label, count: counts.get(b.id) || 0, share: Math.round((counts.get(b.id) || 0) / total * 100) }))
    .filter(b => b.count > 0)
    .sort((a, b) => b.count - a.count);
}

export function nameTally(stories) {
  const seen = new Map();
  stories.forEach(story => story.companies.forEach(name => {
    const row = seen.get(name) || { name, mentions: 0, buckets: new Set(), topStory: null };
    row.mentions++;
    row.buckets.add(story.bucketLabel);
    if (!row.topStory || story.score > row.topStory.score) row.topStory = story;
    seen.set(name, row);
  }));
  return [...seen.values()]
    .map(r => ({ name: r.name, mentions: r.mentions, buckets: [...r.buckets], title: r.topStory?.title, link: r.topStory?.link }))
    .sort((a, b) => b.mentions - a.mentions || a.name.localeCompare(b.name))
    .slice(0, 12);
}

export function mergeHistory(previous, today) {
  const rest = (previous || []).filter(entry => entry.date !== today.date);
  return [...rest, today]
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(-14);
}

export function buildDigest(raw, previousHistory = [], now = new Date()) {
  const headlines = flatten(raw);
  const stories = cluster(headlines.map(prepare)).map(enrich).sort((a, b) => b.score - a.score || new Date(b.pubDate || 0) - new Date(a.pubDate || 0));
  const buckets = tally(stories);
  const date = now.toISOString().slice(0, 10);

  // Only deals and financings. A policy story can carry the biggest number on
  // the page — Medicare's negotiated-price savings ran to $9.2B — and listing
  // it as the day's largest transaction is simply wrong.
  const deals = stories
    .filter(s => s.titleMoney && (s.bucket === 'deal' || s.bucket === 'funding'))
    .sort((a, b) => b.titleMoney.usdM - a.titleMoney.usdM)
    .slice(0, 8)
    .map(s => ({
      raw: s.titleMoney.raw,
      usdM: s.titleMoney.usdM,
      title: s.title,
      link: s.link,
      source: s.source,
      // From the headline shown, not the union of every merged write-up: that
      // put Pfizer in the "who" column of the Sanofi/Insmed deal.
      companies: extractCompanies(s.title),
      bucketLabel: s.bucketLabel
    }));

  const dates = headlines.map(h => Date.parse(h.pubDate)).filter(n => isFinite(n));

  return {
    generatedAt: now.toISOString(),
    date,
    counts: {
      headlines: headlines.length,
      stories: stories.length,
      sources: Object.keys(raw?.sources || {}).length,
      multiOutlet: stories.filter(s => s.outlets.length > 1).length
    },
    window: dates.length
      ? { from: new Date(Math.min(...dates)).toISOString(), to: new Date(Math.max(...dates)).toISOString() }
      : null,
    buckets,
    leads: stories.slice(0, 5),
    stories: stories.slice(0, 40),
    deals,
    companies: nameTally(stories),
    phases: ['Phase 1', 'Phase 1/2', 'Phase 2', 'Phase 2/3', 'Phase 3', 'Phase 4']
      .map(p => ({ phase: p, count: stories.filter(s => s.phase === p).length }))
      .filter(p => p.count > 0),
    history: mergeHistory(previousHistory, {
      date,
      stories: stories.length,
      buckets: Object.fromEntries(buckets.map(b => [b.id, b.count]))
    })
  };
}

async function readJson(path) {
  try { return JSON.parse(await readFile(path, 'utf8')); }
  catch { return null; }
}

async function main() {
  const raw = await readJson('data/headlines.json');
  if (!raw) throw new Error('data/headlines.json not found — run fetch-headlines.mjs first');
  const previous = await readJson('data/digest.json');
  const digest = buildDigest(raw, previous?.history || []);

  await mkdir('data', { recursive: true });
  await writeFile('data/digest.json', JSON.stringify(digest, null, 2) + '\n');
  console.log(`Wrote data/digest.json: ${digest.counts.stories} stories from ${digest.counts.headlines} headlines, ` +
    `${digest.counts.multiOutlet} run by more than one outlet, ${digest.deals.length} with a number attached.`);
  digest.buckets.forEach(b => console.log(`  ${b.label.padEnd(18)} ${String(b.count).padStart(3)}  ${b.share}%`));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(err => { console.error(err); process.exit(1); });
}

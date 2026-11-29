/* Pulls the day's biotech headlines into data/headlines.json.

   - Six trade outlets by RSS, 15 items each. No key, no paid feed service:
     the XML is parsed here with regexes because the shapes involved are small
     and a dependency would need updating more often than the parser does.
   - Writes raw headlines only. All judgement happens in digest.mjs, so a
     parser fix never changes how a story is classified.
   - A source that fails is recorded with its error and the others still
     publish; one dead feed must not empty the page. */

import { writeFile, mkdir } from 'node:fs/promises';

const SOURCES = [
  { id: 'fierce', name: 'Fierce Biotech', rss: 'https://www.fiercebiotech.com/rss/xml' },
  { id: 'endpoints', name: 'Endpoints News', rss: 'https://endpts.com/feed/' },
  { id: 'statnews', name: 'STAT News (Biotech)', rss: 'https://www.statnews.com/category/biotech/feed/' },
  { id: 'biopharmadive', name: 'BioPharma Dive', rss: 'https://www.biopharmadive.com/feeds/news/' },
  { id: 'gen', name: 'GEN', rss: 'https://www.genengnews.com/feed/' },
  { id: 'labiotech', name: 'Labiotech', rss: 'https://www.labiotech.eu/feed/' }
];

// The digest earns its keep by noticing that several outlets ran the same
// story, and eight each was too few to see the overlap.
const ITEMS_PER_SOURCE = 15;

function stripCdata(str = '') {
  return str.replace(/^<!\[CDATA\[/, '').replace(/\]\]>$/, '').trim();
}

function stripTags(str = '') {
  return str.replace(/<[^>]+>/g, '').trim();
}

function decodeEntities(str = '') {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    // Numeric entities are most of what these feeds emit — &#8217; for a
    // curly apostrophe above all. Left undecoded they reach the digest as a
    // bare "8217", a token rare enough to look like a shared subject and
    // merge two unrelated stories.
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)));
}

// Decode first, then strip. The other way round leaves an escaped &lt;img&gt;
// in the text, decodes it into a real tag, and the dashboard renders a broken
// image inside the summary.
function extractTag(block, tag) {
  const match = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  if (!match) return '';
  return stripTags(decodeEntities(stripTags(stripCdata(match[1])))).replace(/\s+/g, ' ').trim();
}

// Not every feed emits a standard RFC822 pubDate — Fierce Biotech's is like
// "Aug 24, 2026 10:19am" with no space before am/pm, which JS's Date parser
// silently rejects. Normalize to ISO where possible; keep the raw string
// (rather than dropping the date) if it still can't be parsed.
function normalizePubDate(raw) {
  if (!raw) return raw;
  const spaced = raw.replace(/(\d)(am|pm)\b/i, '$1 $2');
  const d = new Date(spaced);
  return isNaN(d.getTime()) ? raw : d.toISOString();
}

function parseRss(xml) {
  const items = [...xml.matchAll(/<item[^>]*>([\s\S]*?)<\/item>/gi)].map(m => m[1]);
  return items.slice(0, ITEMS_PER_SOURCE).map(block => ({
    title: extractTag(block, 'title'),
    link: extractTag(block, 'link'),
    pubDate: normalizePubDate(extractTag(block, 'pubDate') || extractTag(block, 'dc:date')),
    description: extractTag(block, 'description').slice(0, 400)
  })).filter(item => item.title && item.link);
}

async function fetchSource(src) {
  const res = await fetch(src.rss, {
    headers: { 'User-Agent': 'Mozilla/5.0 (dashboard-cron; +personal use)', Accept: 'application/rss+xml, text/xml' }
  });
  if (!res.ok) throw new Error(`http ${res.status}`);
  const xml = await res.text();
  const items = parseRss(xml);
  if (items.length === 0) throw new Error('no items parsed');
  return items;
}

async function main() {
  const generatedAt = new Date().toISOString();
  const sources = {};

  for (const src of SOURCES) {
    try {
      sources[src.id] = { name: src.name, items: await fetchSource(src) };
    } catch (err) {
      console.error(`[biotech] ${src.name}: ${err.message}`);
      sources[src.id] = { name: src.name, items: [], error: err.message };
    }
  }

  await mkdir('data', { recursive: true });
  await writeFile('data/headlines.json', JSON.stringify({ generatedAt, sources }, null, 2) + '\n');
  const total = Object.values(sources).reduce((n, s) => n + s.items.length, 0);
  console.log(`Wrote data/headlines.json with ${total} items across ${SOURCES.length} sources.`);
}

main().catch(err => { console.error(err); process.exit(1); });

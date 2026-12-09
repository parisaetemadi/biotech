/* Publishes data/targets.json: the disease → damaged molecule → drug → company
   map the dashboard's Target map page reads.

   - The curated half lives beside this file in data/targets-seed-*.json: which
     molecule is broken in each disease, whether it is a gene, an RNA, a protein
     or a surface antigen, which drugs are aimed at it, who sells them and what
     they earned. That half is judgement and has to be written by a person.
   - The checkable half is fetched here, so no claim on the page rests only on
     that curation: PubMed supplies the real papers behind each target and each
     undrugged lesion (PMID, title, journal, year) and ClinicalTrials.gov supplies the live trial count
     for every drug plus the largest ongoing studies in each disease.
   - Anything a source will not confirm is written as null. The page prints a
     dash; it never fills a gap with a guess.
   - Neither API needs a key. Both are rate-limited politely below. */

import { writeFile, readFile } from 'node:fs/promises';

const EUT = 'https://eutils.ncbi.nlm.nih.gov/entrez/eutils';
const CTG = 'https://clinicaltrials.gov/api/v2/studies';
const UA = { 'User-Agent': 'parisaetemadi-biotech-targets/1.0' };
const TOOL = '&tool=parisaetemadi-biotech-targets';   // NCBI asks callers to identify themselves
const PAUSE_PUBMED = 700;   // NCBI allows 3 a second; a long run gets throttled well before that
const PAUSE_CTG = 150;
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ClinicalTrials.gov condition terms, where the page's disease name is not one
   the registry would recognise. */
const COND = {
  'Non-small cell lung cancer': 'non-small cell lung cancer',
  'Leukaemia (CLL and AML)': 'chronic lymphocytic leukemia OR acute myeloid leukemia',
  'Lymphoma': 'non-Hodgkin lymphoma',
  'Kidney cancer (renal cell carcinoma)': 'renal cell carcinoma',
  'Gastric and oesophageal cancer': 'gastric cancer',
  'Liver cancer (hepatocellular carcinoma)': 'hepatocellular carcinoma',
  'Cervical and HPV-driven cancer': 'cervical cancer',
  'Brain cancer (glioma)': 'glioma OR glioblastoma',
  'Bladder and urothelial cancer': 'urothelial carcinoma',
  'Obesity and type 2 diabetes': 'obesity OR type 2 diabetes',
  'Cardiovascular disease': 'atherosclerotic cardiovascular disease',
  'Spinal muscular atrophy and Duchenne': 'spinal muscular atrophy OR Duchenne muscular dystrophy',
  'Asthma, COPD and atopic disease': 'asthma OR COPD',
  'Autoimmune disease (psoriasis, IBD, arthritis, lupus)': 'psoriasis OR Crohn disease OR rheumatoid arthritis OR lupus erythematosus',
  "Alzheimer's disease": 'Alzheimer disease',
  'Amyotrophic lateral sclerosis': 'amyotrophic lateral sclerosis',
  'Chronic hepatitis B': 'hepatitis B, chronic',
  'Major depression': 'major depressive disorder',
  'ADHD': 'attention deficit disorder with hyperactivity',
  'Schizophrenia': 'schizophrenia',
  'Addiction (opioid, alcohol, stimulant)': 'opioid-related disorders OR alcoholism OR substance-related disorders',
};

async function getJSON(url, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { headers: UA });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (err) {
      if (i === tries - 1) { console.error('  !', url.slice(0, 80), String(err)); return null; }
      await sleep(3000 * (i + 1));
    }
  }
}

/* Real references for a target. A query naming every trial can come back empty,
   so it falls back to the first few words — the drug and the target — rather
   than leaving the claim uncited. */
async function search(term, n) {
  const s = await getJSON(`${EUT}/esearch.fcgi?db=pubmed&retmode=json&sort=relevance&retmax=${n}`
    + `&term=${encodeURIComponent(term)}${TOOL}`);
  await sleep(PAUSE_PUBMED);
  return s?.esearchresult?.idlist ?? [];
}

async function summaries(ids) {
  const d = await getJSON(`${EUT}/esummary.fcgi?db=pubmed&retmode=json&id=${ids.join(',')}${TOOL}`);
  await sleep(PAUSE_PUBMED);
  const r = d?.result ?? {};
  return (r.uids ?? []).map(id => ({
    pmid: id,
    title: (r[id].title ?? '').replace(/\.$/, ''),
    journal: r[id].source ?? '',
    year: (r[id].pubdate ?? '').slice(0, 4),
  }));
}

async function papers(query, n = 3) {
  let ids = await search(query, n);
  if (!ids.length) {
    const words = query.split(' ');
    if (words.length > 3) ids = await search(words.slice(0, 3).join(' '), n);
  }
  return ids.length ? summaries(ids) : [];
}

/* A lesion's own references. `pk` is the term the paper must actually contain —
   PubMed's relevance sort on a bare AND query will happily return a paper about
   a different gene in the same disease, which is worse than no citation.
   `"term"[Title/Abstract]` makes that impossible; the ladder then loosens the
   rest of the query, never the key term, so a thin topic still gets a paper. */
export async function lesionPapers(pq, pk, n = 2) {
  const alias = pk.split(' OR ').map(x => x.trim());
  const tiab = alias.length > 1
    ? '(' + alias.map(x => `"${x}"[Title/Abstract]`).join(' OR ') + ')'
    : `"${pk}"[Title/Abstract]`;
  const rest = pq.split(' ').filter(w => !pk.toLowerCase().includes(w.toLowerCase()));
  for (const term of [`${tiab} AND (${pq})`, `${tiab} AND (${rest.slice(0, 3).join(' ')})`, tiab]) {
    // More candidates than are kept, so the ones that name the lesion in their
    // title can be preferred: PubMed's relevance order puts a paper that only
    // mentions it in the abstract first often enough to matter.
    const ids = await search(term, n * 3);
    if (!ids.length) continue;
    const all = await summaries(ids);
    const named = all.filter(p => alias.some(a => p.title.toLowerCase().includes(a.toLowerCase())));
    return [...named, ...all.filter(p => !named.includes(p))].slice(0, n);
  }
  return [];
}

async function liveCount(drug) {
  const u = `${CTG}?query.intr=${encodeURIComponent(drug)}`
    + `&filter.overallStatus=RECRUITING,NOT_YET_RECRUITING,ACTIVE_NOT_RECRUITING`
    + `&countTotal=true&pageSize=1&fields=NCTId`;
  const d = await getJSON(u);
  await sleep(PAUSE_CTG);
  return d?.totalCount ?? null;
}

/* The biggest live industry studies in a disease. Academic master protocols
   enrol tens of thousands and would otherwise fill the table, so the lead
   sponsor has to be a company — this table is about who is spending. */
async function diseaseTrials(cond, n = 8) {
  const fields = [
    'protocolSection.identificationModule.nctId',
    'protocolSection.identificationModule.briefTitle',
    'protocolSection.statusModule.overallStatus',
    'protocolSection.statusModule.startDateStruct',
    'protocolSection.designModule.phases',
    'protocolSection.designModule.enrollmentInfo',
    'protocolSection.sponsorCollaboratorsModule.leadSponsor',
    'protocolSection.armsInterventionsModule.interventions',
  ].join(',');
  const u = `${CTG}?query.cond=${encodeURIComponent(cond)}`
    + `&filter.overallStatus=RECRUITING,NOT_YET_RECRUITING`
    + `&aggFilters=${encodeURIComponent('phase:2 3,studyType:int')}`
    + `&countTotal=true&pageSize=60&sort=EnrollmentCount:desc&fields=${fields}`;
  const d = await getJSON(u);
  await sleep(PAUSE_CTG);
  if (!d) return { rows: [], total: null };
  const rows = [];
  for (const s of d.studies ?? []) {
    const p = s.protocolSection ?? {};
    const sp = p.sponsorCollaboratorsModule?.leadSponsor ?? {};
    if (sp.class !== 'INDUSTRY') continue;
    rows.push({
      nct: p.identificationModule?.nctId,
      title: p.identificationModule?.briefTitle,
      phase: (p.designModule?.phases ?? []).join(', ').replaceAll('PHASE', 'Phase '),
      n: p.designModule?.enrollmentInfo?.count ?? null,
      sponsor: sp.name,
      drugs: (p.armsInterventionsModule?.interventions ?? [])
        .filter(i => ['DRUG', 'BIOLOGICAL', 'GENETIC', 'COMBINATION_PRODUCT'].includes(i.type))
        .map(i => i.name).slice(0, 3),
      status: (p.statusModule?.overallStatus ?? '').replaceAll('_', ' ').toLowerCase()
        .replace(/^./, c => c.toUpperCase()),
      start: p.statusModule?.startDateStruct?.date ?? null,
    });
    if (rows.length >= n) break;
  }
  return { rows, total: d.totalCount ?? null };
}

const read = async f => JSON.parse(await readFile(new URL(`../data/${f}`, import.meta.url), 'utf8'));

/* The undrugged lesions carry their own references. The bottleneck claim on the
   page — a deleted gene with nothing to block, a flat protein, a scar that does
   not reverse — is the part a reader is most likely to doubt, so each lesion
   gets two papers from its own `pq` rather than inheriting the disease's. */
async function lesionRefs(lesions) {
  const out = [];
  for (const l of lesions) {
    const { pq, pk, ...rest } = l;
    const refs = pq && pk ? await lesionPapers(pq, pk) : [];
    if (!refs.length) console.error('  ! no papers for lesion', rest.k);
    out.push({ ...rest, drugged: false, papers: refs });
  }
  return out;
}

async function main() {
  const seeds = [...await read('targets-seed-cancer.json'), ...await read('targets-seed-other.json')];
  const maps = await read('targets-seed-map.json');
  const companies = await read('targets-seed-companies.json');
  const out = [];

  for (const dis of seeds) {
    const m = maps[dis.d] ?? {};
    console.log('·', dis.d);
    const targets = [];
    for (const t of dis.t) {
      const drugs = [];
      for (const { ct, ...dr } of t.drugs) drugs.push({ ...dr, ctq: ct, live: await liveCount(ct) });
      targets.push({
        k: t.k, lvl: t.lvl, sub: t.sub, bio: t.bio,
        loc: m.loc?.[t.k] ?? 'cyto',
        freq: m.freq?.[t.k] ?? '',
        drugged: drugs.length > 0,
        drugs,
        papers: await papers(t.pq),
      });
    }
    const cond = COND[dis.d] ?? dis.d;
    const { rows, total } = await diseaseTrials(cond);
    out.push({
      d: dis.d, g: dis.g, note: dis.note, cell: m.cell ?? '', cellSub: m.cellSub ?? '', targets,
      lesions: await lesionRefs(m.lesions ?? []),
      edges: m.edges ?? [], cond, trials: rows, trialTotal: total,
    });
  }

  const doc = { generatedAt: new Date().toISOString().replace(/\.\d+Z$/, '+00:00'), companies, diseases: out };
  const path = new URL('../data/targets.json', import.meta.url);
  await writeFile(path, JSON.stringify(doc, null, 1));
  const n = (f) => out.reduce((s, d) => s + f(d), 0);
  console.log(`wrote ${out.length} diseases, ${n(d => d.targets.length)} targets, `
    + `${n(d => d.targets.reduce((a, t) => a + t.drugs.length, 0))} drugs, `
    + `${n(d => d.targets.reduce((a, t) => a + t.papers.length, 0))} target papers, `
    + `${n(d => d.lesions.reduce((a, l) => a + l.papers.length, 0))} lesion papers, `
    + `${n(d => d.trials.length)} trial records`);
}

// imported by the reference harness, which calls lesionPapers on its own
if (process.argv[1]?.endsWith('update-targets.mjs')) main();

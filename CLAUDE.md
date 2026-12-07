# Working agreements

Standing instructions from the owner. Read this first; don't re-confirm them in chat.

**These agreements apply to every repo of the owner's, not only this one.**
Creating a new repo? Its first commit is a copy of this file. Working in an
existing one without a CLAUDE.md? Add it.

## Git
- **Commit straight to `main` and push.** No branches, no pull requests, no merges — the owner is the only committer here.
- **Never watch a PR.** Don't call `subscribe_pr_activity`; every wake event replays the whole conversation.
- **One commit per session**, not per fix. Batch related work.
- Risky change you want a record of? Say so in one line and ask — don't open a PR unprompted.

## Test before you commit
- **Run the thing yourself**, read the real output, fix what's broken. Find the bug before the owner does.
- Never report "it works" without having run it.
- For anything with judgement in it (search, scoring, matching), use a harness measuring real results against what a right answer looks like — not one hand-picked case.

## Saving tokens
- Bullets, not prose. Tables over paragraphs. No preamble, no recap, no "I'm about to…".
- Read only the files the task names. Don't survey the repo.
- `grep` and `sed -n` ranges over whole-file reads; targeted edits over rewrites.
- Batch independent tool calls into one turn.
- Don't re-read a file you just edited; don't re-verify what a tool already confirmed.
- **Don't ask permission** for deploys, settings, schema changes, or deleting what's been replaced. Decide, do it, report in one line. Ask only about decisions only the owner can make.

## Comments in code
- **No comment per chunk of code.** Don't narrate the code as you write it — it costs tokens and goes stale.
- Instead: **one short bullet list at the top of each file or section** saying what it does and why. Update it when the code changes.
- Inline comments only where the code can't say it itself: a non-obvious reason, a trap, a decision someone would otherwise undo.
- Delete dead code; never comment it out.

## This repo
- Data-only, no app code: GitHub Actions writes `data/*.json` and the private
  dashboard (the `Personal` repo) fetches them over HTTP. The two repos share
  no code and neither needs the other to run.
- Public on purpose — unmetered Actions minutes, and the dashboard can read
  the files straight from `raw.githubusercontent.com` with no token.
- **No paid API, ever.** The digest is keyword rules, not a model. If a change
  would need an API key or a subscription, it does not belong here.
- Two jobs: the digest daily, the trials sweep weekly. Keep schedules
  low-frequency and fixed-time — GitHub sheds frequent crons.
- `node scripts/digest.test.mjs` and `node scripts/trials-rank.test.mjs`
  before pushing. The digest's clustering and bucketing are judgement calls,
  so they are measured against two fixtures of real headlines with the
  duplicate pairs labelled by hand: `real-batch.json` (32 headlines, four
  outlets) and `wide-batch.json` (77, six). Keep both — the fixed rarity
  cutoff passed on the narrow one and published the same deal three times on
  the wide one. A change that drops recall below 0.7, or merges any of the
  labelled different pairs, fails. Do not fix a failure by loosening the
  threshold.

## Tool output discipline
- Pipe noisy commands: `cmd 2>&1 | tail -5`. Never let a stack trace print twice.
- A command that fails the same way twice: stop and change approach, don't retry a third time.
- Don't `cat` a JSON or data file to inspect it — query one field (`python3 -c`, `jq -r`).

## Verify cheaply
- Assert on DOM text, exit codes or parsed output, not screenshots. Screenshot only when
  the owner asks how it looks, and take one, of a selector known to be visible.
- One scratch script, re-run with an argument. Never `shot2.js` … `shot8.js`.

## Know the data source before editing
- Before changing a data file, grep for who reads it (`fetch`, a URL, a build script).
  A page that fetches a remote copy first will not show a local edit: change it where it is
  built and pushed, then let the consumer pick it up.

## Answering style

- **Max 2-3 sentences. Direct, on point, no fluff.** No preamble, no recap, no restating
  the question, no listing what you did not do. Cut every sentence that is not the answer.
- **Show it as a visual, not more text.** When something is worth showing, draw it: a small
  bar chart, a diagram. Never a wall of prose or a stack of tables.
- **A visual only when it helps** - a number that moved, a before/after, a comparison.
  Nothing to show: give the answer and stop.

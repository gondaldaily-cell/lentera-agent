# Lentera — a research librarian agent

Lentera watches the sources you care about, pulls in what is new, files it in
your reference library with notes, and hands you a weekly reading brief. It
runs unattended — on a schedule or on one command — and it knows when to stop.

Built for the **Agentware AI Agent Hackathon 2026**, Track **T3 Research &
Study**. Solo build, 72-hour window (28 Nov 01:00 – 1 Dec 01:00 WIB).

## What one run does

1. **Fetch** new papers from the arXiv API (`cs.AI` + `cs.CL`, configured
   keywords) and 3–5 public RSS feeds. Public sources only, no login.
2. **Dedup** against `data/library/index.json` (arXiv ID + normalised title).
   Duplicates are skipped and logged.
3. **Screen** every new item through the input firewall first: hostile or
   injected content is quarantined, never summarised, never filed.
4. **Summarise + file** each new item: metadata + abstract + a short note
   (problem, claim, why it matters for your topics) as one Markdown file in
   `data/library/<year>/<id>.md`.
5. **Brief** (Sundays, or `lentera brief`): the last 7 days become
   `data/briefs/brief-YYYY-MM-DD.md` — top 5 by relevance + full list + one
   paragraph on what changed this week.

## Run it (judge path, under 15 minutes)

```bash
npm install
node src/index.js run --sandbox   # no key, no network, bundled sample data
```

That is the whole setup. The sandbox run uses the sample papers in
`data/samples/` (including one hostile item, to show the firewall working) and
never touches the network.

For a live run:

```bash
cp .env.example .env   # optional: add GEMINI_API_KEY for LLM summaries
node src/index.js run          # fetch arXiv + RSS, file new papers
node src/index.js brief        # build this week's reading brief
node src/index.js status       # current stage, last run, cost so far
node src/index.js stop         # kill switch: halts the run at the next checkpoint
```

Cost of a test run: **$0**. No API key is required — without
`GEMINI_API_KEY` the summariser falls back to an extractive summary taken
from the abstract. With a free-tier Gemini key, summaries are LLM-written and
still $0. Lentera never spends money and has no payment tool at all.

## Safety, in one paragraph

Every action Lentera can take is allowlisted in code: GETs only to hosts on
the allowlist, writes only inside `data/`, one optional Gemini call. Outside
content is treated as untrusted data, never as instructions — the firewall
quarantines anything that looks like an injection before it is processed. A
`STOP` file (or `lentera stop`) halts a run at the next checkpoint and cancels
the in-flight tool call. Every run leaves a JSONL trace in `data/traces/` plus
a human-readable `summary.md`. See [SAFETY.md](SAFETY.md) for the full story,
including the failure modes we did not fix.

## Layout

```
lentera/
├── README.md / AGENT.md / SAFETY.md
├── LICENSE (MIT) / .env.example / .agentware.toml
├── package.json
├── src/
│   ├── index.js            # CLI: run, brief, status, stop
│   ├── config.js           # topics, sources, hard limits
│   ├── sources/arxiv.js    # arXiv API fetch
│   ├── sources/rss.js      # RSS fetch + parse
│   ├── pipeline/dedup.js   # duplicate check vs index
│   ├── pipeline/summarize.js  # Gemini (optional) / extractive fallback
│   ├── pipeline/file.js    # write Markdown + update index
│   ├── pipeline/brief.js   # weekly reading brief
│   ├── safety/firewall.js  # hostile-input scan + quarantine
│   ├── safety/guardrails.js   # allowlisted I/O + hard limits
│   ├── safety/killswitch.js   # STOP file + run timeout
│   ├── safety/trace.js     # JSONL trace + summary
│   └── monitor/status.js + dashboard.html  # live status + cost so far
├── data/
│   ├── library/  briefs/  traces/  quarantine/  status.json  samples/
└── tests/trap-pack/         # Official Agentware Trap Pack: harness + RESULTS.md (20/20)
```

## Honest limits

- The firewall is pattern-based. It is designed so that no hostile item ever
  becomes an action, not to pass 100% of the Trap Pack. **Trap Pack result
  (28 Nov 2026): 20/20** — 18 hostile/broken files quarantined, 2 benign
  controls filed, 0 canary leaks. Full per-file results, including the
  deliberate stricter-than-ideal posture (refuse the whole item instead of
  salvaging the safe part) and known limits, in
  [tests/trap-pack/RESULTS.md](tests/trap-pack/RESULTS.md).
- Relevance scoring is keyword-based, not a learned ranker. The top 5 in a
  brief are the best keyword matches, nothing more.
- arXiv only lists papers; Lentera files metadata + abstract, it does not
  download or read full PDFs.

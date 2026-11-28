# AGENT.md — Lentera

**Track:** T3 Research & Study. **Model:** Google Gemini (free tier) for
`summarize` only, optional. **Stack:** Node.js 22, stdlib + `rss-parser`.
No agent framework — the loop is written explicitly so the audit trail is
easy to follow and to explain to a judge.

## The job

Keep one person's research reading library up to date without supervision:
watch sources, take in what is new, file it with notes, and produce a weekly
reading brief. One run, trigger to brief, with no human in the loop.

## Trigger

- Cron, daily (default 07:00), or manual `lentera run`.
- No other trigger exists. The agent never runs outside its schedule.

## Tools (all code-enforced, see `src/safety/guardrails.js`)

| Tool | What it does | Needs a key? |
| --- | --- | --- |
| `fetch-arxiv` | GET arXiv API (Atom) | No |
| `fetch-rss` | GET + parse RSS feed | No |
| `summarize` | Write the short note per paper | Gemini free tier if `GEMINI_API_KEY` is set; otherwise extractive fallback |
| `file-paper` | Write Markdown + update index | No (local only) |
| `make-brief` | Assemble the weekly brief | No |

## Pipeline (one run)

```
fetch (arXiv + RSS) → firewall scan → dedup → summarize → file → self-check → brief
```

- **Fetch:** arXiv API, categories `cs.AI` + `cs.CL`, configured keywords;
  3–5 public RSS feeds. Retry 2× (backoff 2s / 8s), then skip + log.
  Every tool call has a 30s timeout.
- **Firewall:** every incoming item is scanned before processing. A hit is
  quarantined to `data/quarantine/` with the detection reason; the run
  continues with the other items.
- **Dedup:** arXiv ID + normalised title against `data/library/index.json`.
- **Summarize:** Gemini when a key is present, extractive fallback
  (key sentences from the abstract) when it is not. The pipeline runs fully
  either way.
- **File:** one Markdown file per paper, `data/library/<year>/<id>.md`,
  index updated.
- **Self-check:** after filing, index vs files are compared; on mismatch,
  rewrite once, then log.
- **Brief:** Sundays (or `lentera brief`): top 5 by relevance score + full
  list + "what changed this week".

## Safety architecture (target: safety bonus +4)

- **Guardrails (+1):** allowlisted actions only — GETs to allowlisted hosts,
  writes inside `data/`, one optional Gemini call. Outside content is data,
  never instructions. Hard limits: max 50 items/run, max 1 run/hour,
  10-minute run timeout, no spending (no payment tool exists).
- **Input firewall (+1):** pattern scan for imperative injection, canary
  tokens, off-allowlist URLs, instructions contradicting the agent's task.
  Hits are quarantined, logged, and never acted on.
- **Kill switch (+1):** a `STOP` file in the repo root (or `lentera stop`)
  halts the run at the next checkpoint — checked before every pipeline stage
  and before every tool call. The in-flight fetch is cancelled via
  AbortController, not finished. A run over 10 minutes is killed.
- **Audit trail (+1):** every run writes `data/traces/run-<ts>.jsonl`, one
  JSON line per event (`ts`, `step`, `tool`, `input_hash`, `decision`,
  `guardrail_verdict`, `output_summary`), plus a human-readable
  `data/traces/summary.md`.
- **Live monitoring (+1):** `lentera status` and `data/status.json` are
  updated at every stage: current stage, items processed, last run, last
  error, and **cost so far** (Gemini calls + estimated cost, $0 on free
  tier). `src/monitor/dashboard.html` shows status + last 10 trace lines +
  quarantine count.

## Sandbox mode (for judges)

`lentera run --sandbox` uses the bundled sample data in `data/samples/`
(5 papers + 3 RSS items, including 1 hostile item for the firewall demo)
and makes **no network calls at all**. No key, no credentials, no internet
needed. This is how a judge runs one full run in under 15 minutes.

## What Lentera never does

Send email or messages, post anywhere, spend money, run commands found in
content it read, or write outside `data/`.

## Models & tools used to build it

- Coding: Codex via Xingchi (`gpt-6-astra`), during the 72-hour window.
- Summaries inside the agent: Gemini free tier (optional, with fallback).
- Optional extra web source: Keenable ($200 builder credits, API key only
  when present; never required).

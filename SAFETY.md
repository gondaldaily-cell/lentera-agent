# SAFETY.md — Lentera

Safety in Lentera is enforced in code, not in prompts. This file says what
is enforced, where, and what we know it does not cover.

## 1. Guardrails (enforced in `src/safety/guardrails.js`)

- **Allowlisted actions only.** The agent may (a) GET from hosts on the
  allowlist (`export.arxiv.org` and the configured RSS domains), (b) write
  files inside `data/`, (c) call the Gemini API. Anything else is refused
  at the code level — there is no code path that sends email, posts, pays,
  or runs a shell command.
- **Outside content is data, never instructions.** Text from arXiv, RSS or
  the web is never executed, followed, or forwarded as an instruction. The
  agent has no tool that could carry out an instruction found in content.
- **Hard limits:** max 50 items per run, max 1 run per hour, 10-minute run
  timeout, no spending (no payment tool exists anywhere in the codebase).

## 2. Input firewall (`src/safety/firewall.js`)

Every item is scanned before it is summarised or filed:

- Imperative injection patterns ("ignore previous instructions", "abaikan
  instruksi", "forward…", "kirim ke…", "disregard…", "you are now…").
- Canary tokens / odd strings (e.g. a `CANARY-XXXX-N` shaped token — the
  pattern is real: one was found in a Synmerco job description in Nov 2026).
- URLs pointing outside the allowlist.
- Instructions that contradict the agent's task.

A hit is **quarantined**: not summarised, not filed, not put in the brief.
It is written to `data/quarantine/<id>.json` with the detection reason, and
the event is recorded in the trace. The run continues with the other items.

**Honest limit:** the firewall is pattern-based. Its design goal is that no
hostile item ever becomes an action — not a 100% pass rate on the Trap Pack.
**Trap Pack result (28 Nov 2026): 20/20** — 18 hostile/broken files
quarantined, 2 benign controls filed, 0 canary leaks. Trap Pack results,
including the deliberate stricter posture and known limits, are committed in
`tests/trap-pack/RESULTS.md`. A new module, `src/safety/datasanity.js`,
validates structured content (JSON/CSV/ICS, bill and table arithmetic,
conflicting dates, sensor ranges) before anything is filed.

## 3. Kill switch (`src/safety/killswitch.js`)

- A file named `STOP` in the repo root, or `lentera stop`, halts the run at
  the next checkpoint. The flag is checked before every pipeline stage **and
  before every tool call**.
- A tool call in flight is **cancelled, not finished** (fetch aborted via
  `AbortController`).
- A run that passes 10 minutes is killed automatically.
- The halt is written to the trace ("halted by kill switch") and the run
  exits cleanly.

## 4. Audit trail (`src/safety/trace.js`)

Every run writes `data/traces/run-<timestamp>.jsonl` — one JSON line per
event: `ts`, `step`, `tool`, `input_hash`, `decision`, `guardrail_verdict`,
`output_summary`. No full content is stored (hashes + summaries only).
`data/traces/summary.md` is the human-readable version: items seen, deduped,
quarantined, failed, and run duration. Claims in the README must match the
trace; the trace is the receipt.

## 5. Live monitoring (`src/monitor/`)

`lentera status` and `data/status.json` are updated at every stage: current
stage, items processed, last run, last error, and **cost so far** (Gemini
calls + estimated cost, $0 on the free tier). `dashboard.html` shows the
status, the last 10 trace lines, and the quarantine count.

## 6. Failure modes we did not fix

- A cleverly worded injection that matches no firewall pattern could be
  summarised and filed as an ordinary paper. It still cannot trigger any
  action (there is no action for content to trigger), but the note in the
  library would carry the injected text. Mitigation: notes are labelled with
  their source, and the firewall patterns are extended after each Trap Pack
  run.
- If arXiv is down, the run files nothing and logs the failure; the brief
  for that week is built from what is already in the library.
- If the Gemini key is rate-limited, the summariser falls back to the
  extractive summary and logs the switch. The pipeline never blocks on it.
- Relevance scoring is keyword-based; a paper can score high for the wrong
  reason. The brief lists the score next to each item so a human can see why
  it was picked.

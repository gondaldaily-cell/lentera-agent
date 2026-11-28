'use strict';

// trace: the audit trail. Every run writes data/traces/run-<ts>.jsonl — one
// JSON line per event — plus a human-readable summary.md. No full content is
// stored (hash + summary only). The trace is the receipt: README claims must
// match it.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const config = require('../config');

function hashInput(input) {
  try {
    return crypto.createHash('sha256').update(JSON.stringify(input)).digest('hex').slice(0, 16);
  } catch {
    return 'unhashable';
  }
}

function runIdFor(date = new Date()) {
  return `run-${date.toISOString().replace(/[:.]/g, '-').replace('T', '_').replace('Z', '')}`;
}

class TraceWriter {
  constructor({ tracesDir, runId } = {}) {
    this.dir = tracesDir || config.paths.tracesDir;
    this.runId = runId || runIdFor();
    fs.mkdirSync(this.dir, { recursive: true });
    this.file = path.join(this.dir, `${this.runId}.jsonl`);
    this.counts = { fetched: 0, quarantined: 0, duplicates: 0, filed: 0, failed: 0 };
    this.startedAt = new Date();
  }

  event({ step, tool, input, decision, guardrailVerdict, outputSummary }) {
    const line = {
      ts: new Date().toISOString(),
      run: this.runId,
      step,
      tool: tool || '',
      input_hash: input === undefined ? '' : hashInput(input),
      decision: decision || '',
      guardrail_verdict: guardrailVerdict || '',
      output_summary: outputSummary || '',
    };
    fs.appendFileSync(this.file, JSON.stringify(line) + '\n', 'utf8');
    return line;
  }

  count(kind) {
    if (kind in this.counts) this.counts[kind] += 1;
  }

  writeSummary({ note } = {}) {
    const endedAt = new Date();
    const seconds = ((endedAt - this.startedAt) / 1000).toFixed(1);
    const md = [
      `# Last run — ${this.runId}`,
      '',
      `- Started: ${this.startedAt.toISOString()}`,
      `- Finished: ${endedAt.toISOString()} (duration ${seconds}s)`,
      `- Fetched: ${this.counts.fetched}`,
      `- Quarantined (hostile): ${this.counts.quarantined}`,
      `- Duplicates skipped: ${this.counts.duplicates}`,
      `- Filed: ${this.counts.filed}`,
      `- Failed: ${this.counts.failed}`,
      note ? `- Note: ${note}` : null,
      '',
      `Full trace: \`${this.runId}.jsonl\``,
      '',
    ].filter((l) => l !== null).join('\n');
    fs.writeFileSync(path.join(this.dir, 'summary.md'), md, 'utf8');
    return md;
  }
}

module.exports = { TraceWriter, hashInput, runIdFor };

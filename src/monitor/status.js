'use strict';

// monitor: live status (data/status.json) + the static dashboard snapshot
// (data/dashboard.html). Updated at every stage of a run: current stage,
// items processed, last run, last error, and cost so far (Gemini calls +
// estimated cost — $0 on the free tier).

const fs = require('node:fs');
const path = require('node:path');
const config = require('../config');

const DEFAULT_STATUS = {
  stage: 'idle',
  itemsProcessed: 0,
  lastRun: '',
  lastRunStartedAt: '',
  lastError: '',
  geminiCalls: 0,
  estimatedCostUsd: 0,
  quarantineCount: 0,
  updatedAt: '',
};

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

class StatusStore {
  constructor({ statusFile, tracesDir, quarantineDir } = {}) {
    this.file = statusFile || config.paths.statusFile;
    this.tracesDir = tracesDir || config.paths.tracesDir;
    this.quarantineDir = quarantineDir || config.paths.quarantineDir;
    this.data = this.load();
  }

  load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      return { ...DEFAULT_STATUS, ...JSON.parse(raw) };
    } catch {
      return { ...DEFAULT_STATUS };
    }
  }

  update(patch) {
    this.data = { ...this.data, ...patch, updatedAt: new Date().toISOString() };
    const dir = path.dirname(this.file);
    fs.mkdirSync(dir, { recursive: true });
    const tmp = `${this.file}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2) + '\n', 'utf8');
    fs.renameSync(tmp, this.file);
    return this.data;
  }

  addGeminiCalls(n) {
    // Free tier: $0. The estimate stays 0 while GEMINI_API_KEY is a free-tier key.
    this.update({ geminiCalls: (this.data.geminiCalls || 0) + (n || 0), estimatedCostUsd: 0 });
  }

  refreshQuarantineCount() {
    let count = 0;
    try { count = fs.readdirSync(this.quarantineDir).filter((f) => f.endsWith('.json')).length; } catch { count = 0; }
    this.update({ quarantineCount: count });
    return count;
  }

  renderDashboard({ templatePath, outPath } = {}) {
    const tplPath = templatePath || path.join(__dirname, 'dashboard.html');
    const out = outPath || path.join(path.dirname(this.file), 'dashboard.html');
    let tpl;
    try {
      tpl = fs.readFileSync(tplPath, 'utf8');
    } catch {
      return null;
    }
    // Last 10 trace lines, newest first.
    let traceLines = [];
    try {
      const files = fs.readdirSync(this.tracesDir)
        .filter((f) => f.endsWith('.jsonl'))
        .sort().reverse();
      if (files.length) {
        const lines = fs.readFileSync(path.join(this.tracesDir, files[0]), 'utf8')
          .trim().split('\n').filter(Boolean).slice(-10).reverse();
        traceLines = lines.map((l) => {
          try {
            const e = JSON.parse(l);
            return `${e.ts} · ${e.step} · ${e.tool} · ${e.decision} · ${e.output_summary || ''}`;
          } catch { return l; }
        });
      }
    } catch { traceLines = []; }
    const html = tpl
      .replaceAll('__STATUS_JSON__', escapeHtml(JSON.stringify(this.data, null, 2)))
      .replaceAll('__QUARANTINE_COUNT__', String(this.data.quarantineCount || 0))
      .replaceAll('__UPDATED_AT__', escapeHtml(this.data.updatedAt || ''))
      .replaceAll('__TRACE_LINES__', traceLines.map((t) => `<li>${escapeHtml(t)}</li>`).join('\n') || '<li>(no trace lines yet)</li>')
      .replaceAll('__STAGE__', escapeHtml(this.data.stage || 'idle'));
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, html, 'utf8');
    return out;
  }
}

module.exports = { StatusStore, DEFAULT_STATUS };

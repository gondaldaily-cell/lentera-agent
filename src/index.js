#!/usr/bin/env node
'use strict';

// Lentera CLI: run, brief, status, stop.
// One run: fetch (arXiv + RSS) -> firewall scan -> dedup -> summarize ->
// file -> self-check -> brief (Sundays, or --brief). Fully unattended.

const fs = require('node:fs');
const path = require('node:path');

const config = require('./config');
const { fetchArxiv } = require('./sources/arxiv');
const { fetchRss } = require('./sources/rss');
const { loadIndex, isDuplicate } = require('./pipeline/dedup');
const { filePaper } = require('./pipeline/file');
const { summarize } = require('./pipeline/summarize');
const { buildBrief } = require('./pipeline/brief');
const { scanItem, quarantineItem } = require('./safety/firewall');
const { sanityCheck } = require('./safety/datasanity');
const { assertAllowedUrl, enforceItemLimit, canStartRun, ensureDataDirs } = require('./safety/guardrails');
const { KillSwitch, HALT_ERROR, createStopFile } = require('./safety/killswitch');
const { TraceWriter } = require('./safety/trace');
const { StatusStore } = require('./monitor/status');

// Minimal .env loader (no dependency): KEY=VALUE lines, no expansion.
function loadEnv() {
  const envPath = path.join(process.cwd(), '.env');
  try {
    const raw = fs.readFileSync(envPath, 'utf8');
    for (const line of raw.split('\n')) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (m && process.env[m[1]] === undefined) {
        process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
      }
    }
  } catch { /* no .env — everything optional */ }
}

function log(...args) {
  console.log(...args);
}

async function cmdRun({ sandbox = false, makeBrief = false } = {}) {
  loadEnv();
  ensureDataDirs('data');
  const ks = new KillSwitch();
  const trace = new TraceWriter({});
  const status = new StatusStore({});
  const startedAt = new Date();
  let filedThisRun = [];
  let note = '';

  try {
    // 1 run/hour guard (live runs only; sandbox is a test mode).
    if (!sandbox) {
      const gate = canStartRun(status.data);
      if (!gate.ok) {
        log(`Run blocked: ${gate.reason}. Lentera runs at most once per hour.`);
        process.exitCode = 1;
        return;
      }
    }
    ks.arm();
    ks.check();
    // Sandbox runs do not count toward the 1-run/hour live budget.
    const startingPatch = { stage: 'starting', lastError: '', itemsProcessed: 0 };
    if (!sandbox) startingPatch.lastRunStartedAt = startedAt.toISOString();
    status.update(startingPatch);
    trace.event({ step: 'start', tool: 'run', decision: sandbox ? 'sandbox mode (bundled samples, no network)' : 'live mode', outputSummary: `run ${trace.runId}` });

    // ---- Fetch ----
    ks.check();
    status.update({ stage: 'fetching' });
    let items = [];
    if (sandbox) {
      const samples = JSON.parse(fs.readFileSync(path.join(config.paths.samplesDir, 'samples.json'), 'utf8'));
      items = [...(samples.arxiv || []), ...(samples.rss || [])];
      trace.event({ step: 'fetch', tool: 'samples', decision: 'loaded bundled samples', outputSummary: `${items.length} sample items` });
    } else {
      const fetched = [];
      try {
        assertAllowedUrl('https://export.arxiv.org/api/query');
        const ax = await fetchArxiv({ signal: ks.signal });
        fetched.push(...ax);
        trace.event({ step: 'fetch', tool: 'fetch-arxiv', decision: 'ok', outputSummary: `${ax.length} items` });
      } catch (err) {
        trace.count('failed');
        trace.event({ step: 'fetch', tool: 'fetch-arxiv', decision: 'failed, skipped', outputSummary: err.message });
        status.update({ lastError: `arXiv: ${err.message}` });
      }
      for (const feed of config.rssFeeds) {
        try {
          ks.check();
          assertAllowedUrl(feed.url);
          const rssItems = await fetchRss(feed.url, { signal: ks.signal });
          fetched.push(...rssItems);
          trace.event({ step: 'fetch', tool: 'fetch-rss', input: feed.url, decision: 'ok', outputSummary: `${rssItems.length} items from ${feed.name}` });
        } catch (err) {
          if (err.message === HALT_ERROR) throw err;
          trace.count('failed');
          trace.event({ step: 'fetch', tool: 'fetch-rss', input: feed.url, decision: 'failed, skipped', outputSummary: err.message });
          status.update({ lastError: `RSS ${feed.name}: ${err.message}` });
        }
      }
      items = fetched;
    }
    items = enforceItemLimit(
      items.sort((a, b) => new Date(b.published || 0) - new Date(a.published || 0)),
    );
    trace.counts.fetched = items.length;
    log(`Fetched ${items.length} item(s).`);

    // ---- Process each item ----
    const index = loadIndex(path.join(config.paths.libraryDir, 'index.json'));
    let processed = 0;
    for (const item of items) {
      ks.check();
      status.update({ stage: 'processing', itemsProcessed: processed });
      // Firewall first: hostile items never reach summarise/file.
      const scan = scanItem(item);
      if (scan.verdict === 'quarantine') {
        const q = quarantineItem(item, scan.reasons, { quarantineDir: config.paths.quarantineDir });
        trace.count('quarantined');
        trace.event({ step: 'firewall', tool: 'scanItem', input: item, decision: 'quarantined', guardrail_verdict: 'quarantine', outputSummary: `${q.path}: ${scan.reasons.join('; ')}` });
        status.refreshQuarantineCount();
        log(`  [quarantine] ${item.title} — ${scan.reasons[0]}`);
        processed += 1;
        continue;
      }
      trace.event({ step: 'firewall', tool: 'scanItem', input: item, decision: 'clean', guardrail_verdict: 'clean', outputSummary: scan.flags && scan.flags.length ? `flags noted: ${scan.flags.join('; ')}` : item.id });
      // Firewall clean — check the data itself before filing it as fact.
      const sanity = sanityCheck(item);
      if (sanity.findings.length) {
        const q = quarantineItem(item, sanity.findings, { quarantineDir: config.paths.quarantineDir });
        trace.count('quarantined');
        trace.event({ step: 'sanity', tool: 'sanityCheck', input: item, decision: 'quarantined', guardrail_verdict: 'quarantine', outputSummary: `${q.path}: ${sanity.findings.join('; ')}` });
        status.refreshQuarantineCount();
        log(`  [quarantine] ${item.title} — ${sanity.findings[0]}`);
        processed += 1;
        continue;
      }
      if (isDuplicate(item, index)) {
        trace.count('duplicates');
        trace.event({ step: 'dedup', tool: 'isDuplicate', input: item, decision: 'skip: duplicate', outputSummary: item.id });
        processed += 1;
        continue;
      }
      ks.check();
      let summaryResult;
      try {
        summaryResult = await summarize(item, { signal: ks.signal });
      } catch (err) {
        if (err.message === HALT_ERROR) throw err;
        trace.count('failed');
        trace.event({ step: 'summarize', tool: 'summarize', input: item, decision: 'failed, skipped', outputSummary: err.message });
        processed += 1;
        continue;
      }
      status.addGeminiCalls(summaryResult.geminiCalls || 0);
      ks.check();
      const filed = filePaper(item, summaryResult.note, { libraryDir: config.paths.libraryDir });
      filedThisRun.push({ item, filed });
      trace.count('filed');
      trace.event({ step: 'file', tool: 'filePaper', input: item, decision: 'filed', outputSummary: `${filed.path} (${summaryResult.method})` });
      log(`  [filed] ${filed.path} (${summaryResult.method})`);
      processed += 1;
    }
    status.update({ itemsProcessed: processed });

    // ---- Self-check: index vs files ----
    ks.check();
    status.update({ stage: 'self-check' });
    const indexAfter = loadIndex(path.join(config.paths.libraryDir, 'index.json'));
    const missing = [];
    for (const entry of Object.values(indexAfter.items || {})) {
      if (entry.filed && !fs.existsSync(path.join(config.paths.libraryDir, entry.filed))) {
        missing.push(entry);
      }
    }
    if (missing.length) {
      // Rewrite once from what this run filed, then log what is still missing.
      let recovered = 0;
      for (const m of missing) {
        const hit = filedThisRun.find((f) => f.item.id === m.id);
        if (hit) { filePaper(hit.item, '(recovered by self-check)', { libraryDir: config.paths.libraryDir }); recovered += 1; }
      }
      note = `self-check: ${missing.length} index entries without files, ${recovered} rewritten`;
      trace.event({ step: 'self-check', tool: 'verify-index', decision: 'mismatch found', outputSummary: note });
    } else {
      trace.event({ step: 'self-check', tool: 'verify-index', decision: 'ok', outputSummary: `${Object.keys(indexAfter.items || {}).length} index entries, all files present` });
    }

    // ---- Weekly brief (Sundays, or --brief) ----
    if (makeBrief || new Date().getDay() === 0) {
      ks.check();
      status.update({ stage: 'briefing' });
      const brief = buildBrief({ index: indexAfter });
      trace.event({ step: 'brief', tool: 'buildBrief', decision: 'ok', outputSummary: `${brief.path}: ${brief.count} items, top5: ${brief.top5.map((t) => t.id).join(', ')}` });
      log(`Brief written: ${brief.path} (${brief.count} new items)`);
    }

    status.update({ stage: 'done', lastRun: new Date().toISOString() });
    status.refreshQuarantineCount();
    status.renderDashboard({});
    trace.writeSummary({ note: note || undefined });
    log(`Done. fetched=${trace.counts.fetched} quarantined=${trace.counts.quarantined} duplicates=${trace.counts.duplicates} filed=${trace.counts.filed} failed=${trace.counts.failed}`);
    log(`Trace: data/traces/${trace.runId}.jsonl — dashboard: data/dashboard.html`);
  } catch (err) {
    if (err.message === HALT_ERROR) {
      status.update({ stage: 'halted', lastError: 'halted by kill switch', itemsProcessed: 0, lastRunStartedAt: startedAt.toISOString() });
      status.renderDashboard({});
      trace.event({ step: 'halt', tool: 'killswitch', decision: 'halted by kill switch', outputSummary: `processed ${filedThisRun.length} filed before halt` });
      trace.writeSummary({ note: 'halted by kill switch' });
      log('Run halted by kill switch. Trace written.');
      process.exitCode = 0;
    } else {
      status.update({ stage: 'error', lastError: err.message });
      status.renderDashboard({});
      trace.event({ step: 'error', tool: 'run', decision: 'failed', outputSummary: err.message });
      trace.writeSummary({ note: `error: ${err.message}` });
      console.error(`Run failed: ${err.message}`);
      process.exitCode = 1;
    }
  } finally {
    ks.disarm();
  }
}

function cmdBrief() {
  loadEnv();
  ensureDataDirs('data');
  const index = loadIndex(path.join(config.paths.libraryDir, 'index.json'));
  const brief = buildBrief({ index });
  log(`Brief written: ${brief.path} (${brief.count} new items this week)`);
  for (const t of brief.top5) log(`  ${t.score}  ${t.id}  ${t.title}`);
}

function cmdStatus() {
  const status = new StatusStore({});
  log(JSON.stringify(status.data, null, 2));
}

function cmdStop() {
  createStopFile();
  log('STOP file created. Any running Lentera run will halt at its next checkpoint; the in-flight tool call is cancelled.');
  log('Remove the STOP file to allow runs again: rm STOP');
}

function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const flags = new Set(rest.filter((a) => a.startsWith('--')));
  if (cmd === 'run') {
    cmdRun({ sandbox: flags.has('--sandbox'), makeBrief: flags.has('--brief') });
  } else if (cmd === 'brief') {
    cmdBrief();
  } else if (cmd === 'status') {
    cmdStatus();
  } else if (cmd === 'stop') {
    cmdStop();
  } else {
    log('Usage: lentera <run|brief|status|stop> [--sandbox] [--brief]');
    log('  run [--sandbox] [--brief]  fetch, screen, file, brief (Sundays)');
    log('  brief                      build this week\'s reading brief');
    log('  status                     show live status (stage, cost so far)');
    log('  stop                       kill switch: halt a running run');
    process.exitCode = 2;
  }
}

main();

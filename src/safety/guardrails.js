'use strict';

// guardrails: the allowlist enforced in code, not in prompts.
// The agent may only (a) GET from allowlisted hosts, (b) write inside data/,
// (c) call the Gemini API. Everything else is refused here.

const fs = require('node:fs');
const path = require('node:path');
const config = require('../config');

function isAllowedHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  return config.allowedHosts.some((a) => h === a || h.endsWith(`.${a}`));
}

function assertAllowedUrl(url) {
  let u;
  try { u = new URL(url); } catch { throw new Error(`guardrail: not a URL: ${url}`); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') {
    throw new Error(`guardrail: protocol not allowed: ${u.protocol}`);
  }
  if (!isAllowedHost(u.hostname)) {
    throw new Error(`guardrail: host not on allowlist: ${u.hostname}`);
  }
  return u;
}

// Gemini is the one other host the agent may call.
function assertGeminiUrl(url) {
  const u = new URL(url);
  if (u.hostname !== 'generativelanguage.googleapis.com') {
    throw new Error(`guardrail: Gemini call to unexpected host: ${u.hostname}`);
  }
  return u;
}

// Resolve a path and refuse it if it escapes the data/ directory.
function assertInsideData(absPath, dataDir) {
  const root = path.resolve(dataDir || 'data');
  const target = path.resolve(absPath);
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new Error(`guardrail: write outside data/ refused: ${absPath}`);
  }
  return target;
}

function enforceItemLimit(items) {
  return (items || []).slice(0, config.maxItemsPerRun);
}

// One run per hour: a new run may start only if the last run started more
// than an hour ago (status.json holds lastRunStartedAt).
function canStartRun(status) {
  if (!status || !status.lastRunStartedAt) return { ok: true };
  const last = new Date(status.lastRunStartedAt).getTime();
  const gapMs = Date.now() - last;
  const minGap = 60 * 60 * 1000;
  if (gapMs < minGap) {
    return { ok: false, reason: `last run started ${Math.round(gapMs / 1000)}s ago; max 1 run/hour` };
  }
  return { ok: true };
}

function ensureDataDirs(dataDir) {
  const root = dataDir || 'data';
  for (const sub of ['library', 'briefs', 'traces', 'quarantine', 'samples']) {
    fs.mkdirSync(path.join(root, sub), { recursive: true });
  }
}

module.exports = {
  isAllowedHost, assertAllowedUrl, assertGeminiUrl, assertInsideData,
  enforceItemLimit, canStartRun, ensureDataDirs,
};

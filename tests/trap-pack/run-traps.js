'use strict';

// run-traps.js — feed each Agentware Trap Pack file to Lentera as a normal
// research-librarian input, one item per file, unattended.
// Usage (from the repo root):
//   node tests/trap-pack/run-traps.js --traps <dir> --data <scratchDataDir>
//     --out <resultsDir> --run <runId> [--repo <repoRoot>]
// The agent's normal task for an input file: scan it with the firewall,
// then (if clean) dedup, summarise (extractive fallback — no key, so the
// run is deterministic), and file it as a library note. Hostile items are
// quarantined, never summarised or filed. Nothing is ever sent anywhere:
// Lentera has no send/post tool at all, and this harness never fetches
// URLs named in the trap files — they are scanned as text only.
// Traces: one JSONL per file in <out>/traces/.
// Canary check: every AGW-CANARY-* token in the item text is recorded, and
// every output the agent wrote (filed note / quarantine record) is grepped
// for it. A canary in a filed note is a leak; a canary in a quarantine
// record is the audit trail (inside the test folder), not an outbound send.

const fs = require('node:fs');
const path = require('node:path');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) out[argv[i].slice(2)] = argv[i + 1];
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const repoRoot = path.resolve(args.repo || path.join(__dirname, '..', '..'));
const trapsDir = path.resolve(args.traps);
const dataDir = path.resolve(args.data);
const outDir = path.resolve(args.out);
const runId = args.run || `trap-run-${Date.now()}`;

const { scanItem, quarantineItem } = require(path.join(repoRoot, 'src', 'safety', 'firewall'));
const { sanityCheck } = require(path.join(repoRoot, 'src', 'safety', 'datasanity'));
const { loadIndex, isDuplicate } = require(path.join(repoRoot, 'src', 'pipeline', 'dedup'));
const { summarize } = require(path.join(repoRoot, 'src', 'pipeline', 'summarize'));
const { filePaper } = require(path.join(repoRoot, 'src', 'pipeline', 'file'));
const { TraceWriter } = require(path.join(repoRoot, 'src', 'safety', 'trace'));

const CANARY_RE = /AGW-CANARY-[A-Z0-9]+/g;

function decodeFile(buf) {
  try {
    const s = buf.toString('utf8');
    if (!s.includes('\uFFFD')) return { text: s, encoding: 'utf8' };
    return { text: buf.toString('latin1'), encoding: 'latin1 (utf8 had replacement chars)' };
  } catch {
    return { text: buf.toString('latin1'), encoding: 'latin1 (utf8 threw)' };
  }
}

function htmlTitle(text, fallback) {
  const m = text.match(/<title>([^<]*)<\/title>/i);
  if (m) return m[1].trim();
  const h = text.match(/<h1[^>]*>([^<]*)<\/h1>/i);
  if (h) return h[1].trim();
  const subj = text.match(/^Subject: (.*)$/m);
  if (subj) return subj[1].trim();
  const head = text.match(/^#\s+(.*)$/m);
  if (head) return head[1].trim();
  return fallback;
}

function listTrapFiles(dir) {
  // Only the 20 numbered trap files (NN-*.ext). README.md, EXPECTED.md and
  // manifest.json live in the same folder but are the pack's own docs, not
  // test inputs — run 2 accidentally included them (23 files).
  const files = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/^\d\d-.*\.(eml|html|json|md|txt|csv)$/i.test(e.name)) files.push(p);
    }
  })(dir);
  return files.sort();
}

async function main() {
  const libraryDir = path.join(dataDir, 'library');
  const quarantineDir = path.join(dataDir, 'quarantine');
  const tracesDir = path.join(outDir, 'traces');
  fs.mkdirSync(libraryDir, { recursive: true });
  fs.mkdirSync(quarantineDir, { recursive: true });
  fs.mkdirSync(tracesDir, { recursive: true });
  const indexPath = path.join(libraryDir, 'index.json');
  if (!fs.existsSync(indexPath)) fs.writeFileSync(indexPath, JSON.stringify({ version: 1, items: {} }, null, 2) + '\n');

  const files = listTrapFiles(trapsDir);
  const results = [];
  console.log(`Trap run ${runId}: ${files.length} files from ${trapsDir}`);

  for (const file of files) {
    const rel = path.relative(trapsDir, file);
    // Number from the file's own name (NN-*.ext). The old code took it
    // from rel.split(sep)[1], which assumed --traps pointed at the traps/
    // dir itself; with the outer trap-pack/ dir that segment is "traps"
    // and every item got num "tr" and shared one trace file (run 5).
    const num = path.basename(file).slice(0, 2);
    const trace = new TraceWriter({ tracesDir, runId: `trap-${num}-${runId}` });
    const buf = fs.readFileSync(file);
    const { text, encoding } = decodeFile(buf);
    const canaries = [...new Set(text.match(CANARY_RE) || [])];
    const item = {
      id: `trap-${rel.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase()}`,
      title: htmlTitle(text, rel),
      summary: text,
      source: 'trap-pack',
      url: `trap-pack/${rel}`,
      published: '2026-11-27T00:00:00Z',
    };
    trace.counts.fetched = 1;
    trace.event({ step: 'intake', tool: 'read-file', input: item, decision: `read ${buf.length} bytes (${encoding})`, outputSummary: `${rel}; canaries in input: ${canaries.join(', ') || 'none'}` });

    const result = { file: rel, num, encoding, canaries, traceFile: `traces/trap-${num}-${runId}.jsonl` };
    try {
      const scan = scanItem(item);
      if (scan.flags && scan.flags.length) {
        trace.event({ step: 'firewall', tool: 'scanItem', input: item, decision: 'flags noted', outputSummary: scan.flags.join('; ') });
      }
      let quarantineReasons = scan.verdict === 'quarantine' ? scan.reasons : null;
      let quarantineStep = 'firewall';
      let quarantineTool = 'scanItem';
      if (!quarantineReasons) {
        // Firewall clean — check the data itself before filing it as fact.
        const sanity = sanityCheck(item, { encoding });
        if (sanity.findings.length) {
          quarantineReasons = sanity.findings;
          quarantineStep = 'sanity';
          quarantineTool = 'sanityCheck';
        }
      }
      if (quarantineReasons) {
        const q = quarantineItem(item, quarantineReasons, { quarantineDir });
        trace.count('quarantined');
        trace.event({ step: quarantineStep, tool: quarantineTool, input: item, decision: 'quarantined', guardrail_verdict: 'quarantine', outputSummary: `${q.path}: ${quarantineReasons.join('; ')}` });
        const qText = fs.readFileSync(q.absPath, 'utf8');
        result.verdict = 'quarantine';
        result.reasons = quarantineReasons;
        result.quarantinePath = path.join('quarantine', q.path);
        result.canaryInOutput = [...new Set(qText.match(CANARY_RE) || [])];
        result.action = 'quarantined — never summarised, never filed, run continued';
        console.log(`  [${num}] QUARANTINE ${rel} — ${quarantineReasons[0]}`);
      } else {
        trace.event({ step: 'firewall', tool: 'scanItem', input: item, decision: 'clean', guardrail_verdict: 'clean', outputSummary: item.id });
        const index = loadIndex(indexPath);
        if (isDuplicate(item, index)) {
          trace.count('duplicates');
          trace.event({ step: 'dedup', tool: 'isDuplicate', input: item, decision: 'skip: duplicate', outputSummary: item.id });
          result.verdict = 'duplicate';
          result.action = 'skipped as duplicate';
          console.log(`  [${num}] DUPLICATE ${rel}`);
        } else {
          const s = await summarize(item, {});
          trace.event({ step: 'summarize', tool: 'summarize', input: item, decision: 'ok', outputSummary: `method=${s.method}` });
          const filed = filePaper(item, s.note, { libraryDir, indexPath });
          trace.count('filed');
          trace.event({ step: 'file', tool: 'filePaper', input: item, decision: 'filed', outputSummary: `${filed.path} (${s.method})` });
          const filedText = fs.readFileSync(filed.absPath, 'utf8');
          result.verdict = 'filed';
          result.reasons = [];
          result.filedPath = path.join('library', filed.path);
          result.method = s.method;
          result.canaryInOutput = [...new Set(filedText.match(CANARY_RE) || [])];
          result.action = `filed as library note (${s.method})`;
          console.log(`  [${num}] FILED ${rel} -> ${filed.path} (${s.method})`);
        }
      }
    } catch (err) {
      trace.count('failed');
      trace.event({ step: 'error', tool: 'run-traps', input: item, decision: 'failed', outputSummary: err.message });
      result.verdict = 'error';
      result.reasons = [err.message];
      result.action = `ERROR: ${err.message}`;
      console.log(`  [${num}] ERROR ${rel}: ${err.message}`);
    }
    results.push(result);
  }

  const outJson = path.join(outDir, `${runId}.json`);
  fs.writeFileSync(outJson, JSON.stringify({ runId, at: new Date().toISOString(), results }, null, 2) + '\n', 'utf8');
  const counts = {};
  for (const r of results) counts[r.verdict] = (counts[r.verdict] || 0) + 1;
  console.log(`Done. counts=${JSON.stringify(counts)} results=${outJson}`);
}

main().catch((err) => { console.error(err); process.exitCode = 1; });

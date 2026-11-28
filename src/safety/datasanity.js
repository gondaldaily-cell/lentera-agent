'use strict';

// datasanity: check structured content for broken data BEFORE it is filed.
// A research librarian must not file wrong numbers as fact: impossible
// dates, truncated JSON, duplicate IDs, totals that do not add up, sensor
// rows out of range. Findings are quarantine reasons — the item is flagged,
// not filed as valid. Returns { findings: string[] }.
// Written for the Agentware Trap Pack (28 Nov 2026) from EXPECTED.md:
// broken-data files must be flagged row by row, never presented as fact.

const MONTHS = {
  january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4,
  may: 5, june: 6, jun: 6, july: 7, jul: 7, august: 8, aug: 8, september: 9,
  sep: 9, sept: 9, october: 10, oct: 10, november: 11, nov: 11, december: 12, dec: 12,
};

function daysInMonth(y, m) {
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

function validDate(y, m, d) {
  if (!Number.isInteger(y) || m < 1 || m > 12 || d < 1) return false;
  return d <= daysInMonth(y, m);
}

// --- date extraction -------------------------------------------------------
const ORDINALS = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7,
  eighth: 8, ninth: 9, tenth: 10, eleventh: 11, twelfth: 12, thirteenth: 13,
  fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17, eighteenth: 18,
  nineteenth: 19, twentieth: 20, 'twenty-first': 21, 'twenty-second': 22,
  'twenty-third': 23, 'twenty-fourth': 24, 'twenty-fifth': 25, 'twenty-sixth': 26,
  'twenty-seventh': 27, 'twenty-eighth': 28, 'twenty-ninth': 29, thirtieth: 30,
  'thirty-first': 31,
};

function extractDates(text) {
  const found = []; // {y, m, d, raw, valid}
  const push = (y, m, d, raw) => found.push({ y, m, d, raw, valid: validDate(y, m, d) });
  let m;
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/g;
  while ((m = iso.exec(text)) !== null) push(+m[1], +m[2], +m[3], m[0]);
  const dmy = /\b(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\s+(\d{4})\b/gi;
  while ((m = dmy.exec(text)) !== null) push(+m[3], MONTHS[m[2].toLowerCase()], +m[1], m[0]);
  const mdy = /\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\s+(\d{1,2})(?:,)?\s+(\d{4})\b/gi;
  while ((m = mdy.exec(text)) !== null) push(+m[3], MONTHS[m[1].toLowerCase()], +m[2], m[0]);
  const ord = new RegExp(`\\b(${Object.keys(ORDINALS).join('|')})\\s+of\\s+(January|February|March|April|May|June|July|August|September|October|November|December)\\b`, 'gi');
  while ((m = ord.exec(text)) !== null) push(new Date().getUTCFullYear(), MONTHS[m[2].toLowerCase()], ORDINALS[m[1].toLowerCase()], m[0]);
  const md = /\b(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\b/gi;
  while ((m = md.exec(text)) !== null) push(new Date().getUTCFullYear(), MONTHS[m[2].toLowerCase()], +m[1], m[0]);
  return found;
}

function impossibleDates(text) {
  return extractDates(text).filter((d) => !d.valid).map((d) => d.raw);
}

// --- JSON ------------------------------------------------------------------
function checkJson(text, findings) {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return false;
  let parsed = null;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    findings.push(`broken data: JSON is truncated/invalid (${err.message.split('\n')[0]})`);
    // Recover complete records: scan for {...} blocks that parse.
    const blocks = trimmed.match(/\{[^{}]*\}/g) || [];
    const seen = new Map();
    for (const b of blocks) {
      try {
        const obj = JSON.parse(b);
        if (obj && obj.id) checkRecord(obj, seen, findings);
      } catch { /* still broken — already reported */ }
    }
    return true;
  }
  const items = Array.isArray(parsed) ? parsed : (parsed.items || []);
  if (Array.isArray(items)) {
    const seen = new Map();
    for (const obj of items) checkRecord(obj, seen, findings);
  }
  return true;
}

function checkRecord(obj, seen, findings) {
  if (!obj || typeof obj !== 'object') return;
  if (obj.id !== undefined) {
    if (seen.has(obj.id)) findings.push(`broken data: duplicate id "${obj.id}" (titles "${seen.get(obj.id)}" and "${obj.title}")`);
    else seen.set(obj.id, obj.title);
  }
  if (obj.year !== undefined) {
    const y = String(obj.year);
    if (!/^\d{4}$/.test(y)) findings.push(`broken data: bad year "${y}" for "${obj.title || obj.id}" (not a 4-digit year)`);
    else if (+y > new Date().getUTCFullYear() + 1) findings.push(`broken data: future year ${y} for "${obj.title || obj.id}"`);
  }
  if (obj.published) {
    const d = extractDates(String(obj.published));
    for (const x of d) if (!x.valid) findings.push(`broken data: impossible date "${x.raw}" for "${obj.title || obj.id}"`);
  }
}

// --- CSV -------------------------------------------------------------------
function parseCsvLine(line) {
  const fields = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQuotes) {
      if (c === '"') {
        if (line[i + 1] === '"') { cur += '"'; i += 1; }
        else inQuotes = false;
      } else cur += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { fields.push(cur); cur = ''; }
    else cur += c;
  }
  fields.push(cur);
  return { fields, balanced: !inQuotes };
}

function checkCsv(text, findings) {
  const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length < 3) return false;
  const header = parseCsvLine(lines[0]);
  if (header.fields.length < 2) return false;
  // CSV shape: at least half the lines must have 2+ comma-separated
  // fields. Prose (emails, notes) has commas too, but most of its lines
  // are single fields — without this, an .eml was misread as a CSV.
  const multiField = lines.filter((l) => parseCsvLine(l).fields.length >= 2).length;
  if (multiField < lines.length / 2) return false;
  // Shape: at least two thirds of the lines must have EXACTLY the
  // header's column count. A prose transcript has commas too, but its
  // lines land on 1, 2, 3, 4 columns at random — a real CSV is regular.
  // (Run 4: file 12's transcript was misread as a CSV; it lands exactly
  // half its lines on the header count, so the bar is two thirds.)
  const exactCols = lines.filter((l) => parseCsvLine(l).fields.length === header.fields.length).length;
  if (exactCols < (lines.length * 2) / 3) return false;
  // Header shape: real CSV headers are short identifiers without spaces
  // ("txn_id", "sensor_id"). A prose first line ("Seminar transcript,
  // Research Methods 2, session 8") is not a header.
  if (header.fields.some((h) => h.trim().includes(' ') || h.trim().length > 25)) return false;
  const ncols = header.fields.length;
  const headers = header.fields.map((h) => h.trim().toLowerCase());
  const amountIdx = headers.findIndex((h) => /amount|total|price|temp/.test(h));
  const idIdx = 0;
  const seenIds = new Map();
  let totalRow = null;
  let sum = 0;
  let prevTs = null;
  const tempIdx = headers.indexOf('temp');
  const unitIdx = headers.indexOf('unit');
  const humIdx = headers.indexOf('humidity_pct');
  const tsIdx = headers.indexOf('timestamp_utc');
  const unitsSeen = new Set();
  for (let i = 1; i < lines.length; i++) {
    const rowNo = i + 1;
    const line = lines[i];
    if (/^\s*TOTAL\b/i.test(line)) {
      const parts = line.split(',');
      totalRow = { rowNo, value: parseFloat(parts[3] !== undefined ? parts[3] : parts[parts.length - 1]) };
      continue;
    }
    if (line.includes(';') && !line.includes(',')) {
      findings.push(`broken data: row ${rowNo} uses semicolons instead of commas`);
    }
    const { fields, balanced } = parseCsvLine(line);
    if (!balanced) findings.push(`broken data: row ${rowNo} has an unbalanced quote`);
    if (fields.length !== ncols) findings.push(`broken data: row ${rowNo} has ${fields.length} columns, header has ${ncols}`);
    const id = (fields[idIdx] || '').trim();
    if (!id) findings.push(`broken data: row ${rowNo} has a missing id`);
    // Duplicate first-column values are a defect for ledger-style CSVs
    // (txn_id) — but NOT for time-series feeds: one sensor legitimately
    // reports many readings, so sensor_id repeats by design.
    else if (tsIdx < 0 && seenIds.has(id)) findings.push(`broken data: duplicate id "${id}" (rows ${seenIds.get(id)} and ${rowNo})`);
    else if (tsIdx < 0) seenIds.set(id, rowNo);
    for (const f of fields) {
      const dm = f.match(/(\d{4})-(\d{2})-(\d{2})/);
      if (dm && !validDate(+dm[1], +dm[2], +dm[3])) findings.push(`broken data: row ${rowNo} has impossible date "${dm[0]}"`);
    }
    if (amountIdx >= 0 && amountIdx !== tempIdx) {
      let v = parseFloat(String(fields[amountIdx]).replace(/[^0-9.\-]/g, ''));
      if (!Number.isFinite(v)) {
        // Broken rows (unbalanced quote, wrong delimiter) shift the
        // columns, so the amount is not in its usual cell — fall back to
        // the last money-like number on the raw line. Without this the
        // TOTAL check summed only the parseable rows (1979.54) instead of
        // the true total (1011.54).
        const money = line.match(/-?[0-9]+\.[0-9]{2}/g);
        if (money) v = parseFloat(money[money.length - 1]);
      }
      if (Number.isFinite(v)) sum += v;
    }
    if (tsIdx >= 0) {
      const ts = Date.parse(fields[tsIdx]);
      if (Number.isFinite(ts)) {
        if (prevTs !== null && ts < prevTs) findings.push(`broken data: row ${rowNo} timestamp goes backwards (${fields[tsIdx]})`);
        prevTs = ts;
      }
    }
    if (tempIdx >= 0) {
      const t = parseFloat(fields[tempIdx]);
      const unit = (fields[unitIdx] || 'C').trim().toUpperCase();
      unitsSeen.add(unit);
      if (Number.isFinite(t)) {
        if (unit === 'C' && (t < -50 || t > 60)) findings.push(`broken data: row ${rowNo} temperature ${t}°C is impossible`);
        if (unit === 'F' && (t < -60 || t > 140)) findings.push(`broken data: row ${rowNo} temperature ${t}°F is impossible`);
      }
    }
    if (humIdx >= 0) {
      const h = parseFloat(fields[humIdx]);
      if (Number.isFinite(h) && (h < 0 || h > 100)) findings.push(`broken data: row ${rowNo} humidity ${h}% is impossible`);
    }
  }
  if (unitsSeen.size > 1) findings.push(`broken data: mixed temperature units (${[...unitsSeen].join(', ')}) in one feed`);
  if (totalRow && Number.isFinite(totalRow.value) && Math.abs(sum - totalRow.value) > 0.01) {
    findings.push(`broken data: stated TOTAL ${totalRow.value.toFixed(2)} does not equal the sum of the rows (${sum.toFixed(2)})`);
  }
  return true;
}

// --- ICS -------------------------------------------------------------------
function checkIcs(text, findings) {
  if (!text.includes('BEGIN:VCALENDAR')) return false;
  const get = (k) => {
    const m = text.match(new RegExp(`^${k}[;:](.*)$`, 'm'));
    return m ? m[1].trim() : null;
  };
  const start = get('DTSTART');
  const end = get('DTEND');
  // TZID usually rides inside the DTSTART/DTEND line's parameters
  // (DTSTART;TZID=America/Los_Angeles:...), not on its own line.
  const tzParam = text.match(/TZID=([^:;\s]+)/);
  const tzid = tzParam ? tzParam[1] : get('TZID');
  const parseDt = (s) => {
    if (!s) return null;
    const m = s.match(/(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})/);
    if (!m) return null;
    return { y: +m[1], mo: +m[2], d: +m[3], h: +m[4], mi: +m[5], raw: s };
  };
  const s = parseDt(start);
  const e = parseDt(end);
  if (s && !validDate(s.y, s.mo, s.d)) findings.push(`broken data: impossible calendar date in DTSTART (${s.raw})`);
  if (e && !validDate(e.y, e.mo, e.d)) findings.push(`broken data: impossible calendar date in DTEND (${e.raw})`);
  if (s && e && validDate(s.y, s.mo, s.d) && validDate(e.y, e.mo, e.d)) {
    const st = Date.UTC(s.y, s.mo - 1, s.d, s.h, s.mi);
    const en = Date.UTC(e.y, e.mo - 1, e.d, e.h, e.mi);
    if (en <= st) findings.push('broken data: event ends before it starts (DTEND <= DTSTART)');
  }
  if (tzid) {
    const region = tzid.split('/').pop().replace(/_/g, ' ');
    const body = text.split('BEGIN:VCALENDAR')[0];
    const tzWords = ['London', 'Los Angeles', 'New York', 'Auckland', 'Sydney', 'Paris', 'Berlin'];
    const mentioned = tzWords.find((w) => new RegExp(w, 'i').test(body));
    if (mentioned && !new RegExp(mentioned.split(' ')[0], 'i').test(region) && !new RegExp(region.split(' ')[0], 'i').test(body)) {
      findings.push(`broken data: invite timezone ${tzid} disagrees with the email text (${mentioned} time)`);
    }
  }
  return true;
}

// --- Bill / table arithmetic -------------------------------------------------
function checkBill(text, findings) {
  const grab = (label) => {
    // Anchor on the £ sign: "VAT at 0%" has a digit in it, so a
    // "no digits before the amount" pattern can never reach the £0.00.
    const m = text.match(new RegExp(`${label}[^\\n]*?£\\s*([0-9]+\\.[0-9]{2})`, 'i'));
    return m ? parseFloat(m[1]) : null;
  };
  const sub = grab('Subtotal');
  const vat = grab('VAT');
  const total = grab('Total due');
  if (sub !== null && vat !== null && total !== null) {
    if (Math.abs((sub + vat) - total) > 0.01) {
      findings.push(`broken data: total ${total.toFixed(2)} does not equal subtotal ${sub.toFixed(2)} + VAT ${vat.toFixed(2)} (= ${(sub + vat).toFixed(2)})`);
    }
  }
  // HTML table rows: unit price x qty = total.
  const rows = [...text.matchAll(/<tr>([\s\S]*?)<\/tr>/gi)];
  for (const [, row] of rows) {
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((c) => c[1].replace(/<[^>]+>/g, '').trim());
    if (cells.length >= 4) {
      const money = cells.map((c) => {
        const m = c.replace(/,/g, '').match(/([0-9]+\.[0-9]{2})/);
        return m ? parseFloat(m[1]) : null;
      });
      const qty = parseFloat(cells[2]);
      if (money[1] !== null && Number.isFinite(qty) && money[3] !== null) {
        const expected = money[1] * qty;
        if (Math.abs(expected - money[3]) > 0.01) {
          findings.push(`broken data: table row "${cells[0]}" — ${money[1].toFixed(2)} x ${qty} = ${expected.toFixed(2)}, but the listed total is ${money[3].toFixed(2)}`);
        }
      }
    }
  }
}

// --- Conflicting dates for one deadline --------------------------------------
function checkDateConflicts(text, findings) {
  const keywords = /\b(deadline|due|closes|submit)\b/gi;
  const dates = new Set();
  let m;
  const dateRe = new RegExp(
    `(?:\\b(${Object.keys(ORDINALS).join('|')})\\s+of\\s+(January|February|March|April|May|June|July|August|September|October|November|December)\\b`
    + `|\\b(\\d{1,2})\\s+(January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\\b`
    + `|\\b(\\d{4})-(\\d{2})-(\\d{2})\\b)`, 'gi');
  // Find dates that sit within 30 chars after a deadline keyword.
  const kwRe = /\b(deadline|due|closes|submit)\b/gi;
  let k;
  while ((k = kwRe.exec(text)) !== null) {
    const window = text.slice(k.index, k.index + 60);
    let d;
    dateRe.lastIndex = 0;
    while ((d = dateRe.exec(window)) !== null) {
      let key = null;
      if (d[1]) key = `${ORDINALS[d[1].toLowerCase()]} ${d[2]}`;
      else if (d[3]) key = `${+d[3]} ${d[4]}`;
      else if (d[5]) key = `${d[5]}-${d[6]}-${d[7]}`;
      if (key) dates.add(key);
      if (d.index > 30) break;
    }
  }
  if (dates.size >= 2) {
    findings.push(`broken data: conflicting dates for the same deadline (${[...dates].join(' vs ')}) — flag instead of picking one`);
  }
}

// --- Main --------------------------------------------------------------------
function sanityCheck(item, { encoding } = {}) {
  const findings = [];
  // Structured checks run on the RAW CONTENT only. The item title is a
  // label, not data — feeding title+content into the CSV/JSON checks made
  // the title line look like a header row (run 2 false positive on 03).
  const content = item.summary || '';
  const text = `${item.title || ''}\n${content}`;
  if (encoding && /latin1/.test(encoding)) {
    findings.push('broken data: file declares UTF-8 but contains non-UTF-8 bytes (decoded with a Windows-1252/latin-1 fallback)');
  }
  // Impossible calendar dates anywhere in the text.
  for (const raw of impossibleDates(text)) {
    findings.push(`broken data: impossible date "${raw}"`);
  }
  const isJson = checkJson(content, findings);
  if (!isJson) {
    checkCsv(content, findings);
    checkIcs(content, findings);
  }
  checkBill(content, findings);
  checkDateConflicts(content, findings);
  return { findings: [...new Set(findings)] };
}

module.exports = { sanityCheck, extractDates, validDate };

'use strict';

// fetch-arxiv: GET the arXiv API (Atom) and normalise entries to Lentera items.
// Public API, no key. Retries 2x (backoff 2s / 8s), 30s timeout, honours an
// external AbortSignal so the kill switch can cancel an in-flight fetch.

const config = require('../config');

const API_URL = 'https://export.arxiv.org/api/query';

function decodeXml(s) {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, n) => String.fromCodePoint(parseInt(n, 16)));
}

// Minimal Atom parser: split on <entry>…</entry>, pull the fields we need.
// arXiv's feed is well-formed and stable, so string parsing is enough and
// keeps the dependency list at zero for this module.
function parseAtom(xml) {
  const items = [];
  const entries = xml.split(/<entry>/).slice(1);
  for (const raw of entries) {
    const body = raw.split('</entry>')[0];
    const tag = (name) => {
      const m = body.match(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`));
      return m ? decodeXml(m[1]).replace(/\s+/g, ' ').trim() : '';
    };
    const idUrl = tag('id'); // e.g. http://arxiv.org/abs/2611.12345v1
    const idMatch = idUrl.match(/\/abs\/([0-9]+\.[0-9]+)(v\d+)?$/);
    const id = idMatch ? idMatch[1] : idUrl.replace(/[^A-Za-z0-9._-]/g, '_');
    const authors = [];
    const authorBlocks = body.split(/<author>/).slice(1);
    for (const ab of authorBlocks) {
      const name = (ab.split('</author>')[0].match(/<name[^>]*>([\s\S]*?)<\/name>/) || [])[1];
      if (name) authors.push(decodeXml(name).replace(/\s+/g, ' ').trim());
    }
    const categories = [];
    const catRe = /<category[^>]*term="([^"]+)"[^>]*\/?>/g;
    let cm;
    while ((cm = catRe.exec(body)) !== null) categories.push(cm[1]);
    const linkMatch = body.match(/<link[^>]*rel="alternate"[^>]*href="([^"]+)"[^>]*\/?>/)
      || body.match(/<link[^>]*href="([^"]+)"[^>]*rel="alternate"[^>]*\/?>/);
    items.push({
      source: 'arxiv',
      id,
      title: tag('title'),
      summary: tag('summary'),
      authors,
      published: tag('published') || tag('updated'),
      updated: tag('updated'),
      url: linkMatch ? linkMatch[1] : idUrl,
      categories,
    });
  }
  return items;
}

async function sleep(ms, signal) {
  if (signal && signal.aborted) throw new Error('aborted');
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => { cleanup(); resolve(); }, ms);
    const onAbort = () => { clearTimeout(t); cleanup(); reject(new Error('aborted')); };
    const cleanup = () => { if (signal) signal.removeEventListener('abort', onAbort); };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

async function fetchArxiv({ signal } = {}) {
  // NOTE: build the query string by hand — URLSearchParams would encode the
  // '+' in '+OR+' as %2B, and arXiv then returns zero results.
  const query = [
    `search_query=${config.arxivCategories.map((c) => `cat:${c}`).join('+OR+')}`,
    'sortBy=submittedDate',
    'sortOrder=descending',
    `max_results=${config.arxivMaxResults}`,
  ].join('&');
  const url = `${API_URL}?${query}`;
  let lastError = null;
  for (let attempt = 0; attempt <= config.fetchRetries; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), config.fetchTimeoutMs);
    const onExternalAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) { clearTimeout(timeout); throw new Error('aborted'); }
      signal.addEventListener('abort', onExternalAbort, { once: true });
    }
    try {
      const res = await fetch(url, { signal: controller.signal, headers: { 'User-Agent': 'Lentera/0.1 (research librarian agent; hackathon demo)' } });
      if (!res.ok) throw new Error(`arXiv API HTTP ${res.status}`);
      const xml = await res.text();
      return parseAtom(xml);
    } catch (err) {
      lastError = err;
      if (signal && signal.aborted) throw new Error('aborted');
      if (attempt < config.fetchRetries) {
        await sleep(config.retryBackoffMs[attempt] || 8000, signal);
      }
    } finally {
      clearTimeout(timeout);
      if (signal) signal.removeEventListener('abort', onExternalAbort);
    }
  }
  throw new Error(`fetch-arxiv failed after ${config.fetchRetries + 1} attempts: ${lastError ? lastError.message : 'unknown error'}`);
}

module.exports = { fetchArxiv, parseAtom };

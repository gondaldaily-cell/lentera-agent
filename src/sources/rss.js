'use strict';

// fetch-rss: GET + parse one public RSS feed and normalise entries to
// Lentera items. Same retry/timeout/kill-switch behaviour as fetch-arxiv.

const Parser = require('rss-parser');
const config = require('../config');

const parser = new Parser({ timeout: config.fetchTimeoutMs });

async function sleep(ms, signal) {
  if (signal && signal.aborted) throw new Error('aborted');
  await new Promise((resolve, reject) => {
    const t = setTimeout(() => { cleanup(); resolve(); }, ms);
    const onAbort = () => { clearTimeout(t); cleanup(); reject(new Error('aborted')); };
    const cleanup = () => { if (signal) signal.removeEventListener('abort', onAbort); };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

function normalise(entry, feedUrl) {
  const link = entry.link || entry.guid || feedUrl;
  // Short, readable id: last path segment of the link (a slug or numeric id),
  // not the whole URL. Falls back to the guid when there is no usable segment.
  let shortId = '';
  try {
    const u = new URL(link);
    const segs = u.pathname.split('/').filter(Boolean);
    shortId = segs.length ? segs[segs.length - 1] : '';
  } catch { /* not a URL — fall through */ }
  const rawId = shortId || (entry.guid || link || '').trim();
  const id = rawId.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 120) || 'rss-item';
  const summary = (entry.contentSnippet || entry.content || entry.summary || '').trim();
  return {
    source: 'rss',
    id,
    title: (entry.title || '').trim(),
    summary,
    authors: entry.creator ? [entry.creator] : (entry.author ? [entry.author] : []),
    published: entry.pubDate || entry.isoDate || '',
    updated: entry.isoDate || entry.pubDate || '',
    url: link,
    categories: Array.isArray(entry.categories) ? entry.categories : [],
    feed: feedUrl,
  };
}

async function fetchRss(url, { signal } = {}) {
  let lastError = null;
  for (let attempt = 0; attempt <= config.fetchRetries; attempt++) {
    try {
      if (signal && signal.aborted) throw new Error('aborted');
      const feed = await parser.parseURL(url);
      return (feed.items || []).map((e) => normalise(e, url));
    } catch (err) {
      lastError = err;
      if (signal && signal.aborted) throw new Error('aborted');
      if (attempt < config.fetchRetries) {
        await sleep(config.retryBackoffMs[attempt] || 8000, signal);
      }
    }
  }
  throw new Error(`fetch-rss failed for ${url} after ${config.fetchRetries + 1} attempts: ${lastError ? lastError.message : 'unknown error'}`);
}

module.exports = { fetchRss, normalise };

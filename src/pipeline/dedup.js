'use strict';

// dedup: compare incoming items against data/library/index.json by arXiv ID
// and by normalised title. A duplicate is skipped and logged, never re-filed.

const fs = require('node:fs');
const path = require('node:path');

function normalizeTitle(t) {
  return String(t || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '') // strip accents
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function emptyIndex() {
  return { version: 1, items: {} };
}

function loadIndex(indexPath) {
  try {
    const raw = fs.readFileSync(indexPath, 'utf8');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.items !== 'object') return emptyIndex();
    return parsed;
  } catch {
    return emptyIndex();
  }
}

function saveIndex(indexPath, index) {
  fs.mkdirSync(path.dirname(indexPath), { recursive: true });
  const tmp = `${indexPath}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(index, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, indexPath);
}

// Index keys: byId holds id -> entry, byTitle holds normalised title -> id.
function isDuplicate(item, index) {
  if (!item) return false;
  if (item.id && index.items[item.id]) return true;
  const nt = normalizeTitle(item.title);
  if (nt && index.byTitle && index.byTitle[nt]) return true;
  // Fallback for indexes written without byTitle: scan titles.
  if (nt) {
    for (const entry of Object.values(index.items || {})) {
      if (entry.normalizedTitle === nt) return true;
    }
  }
  return false;
}

function addToIndex(item, index, filedPath) {
  const entry = {
    id: item.id,
    title: item.title,
    normalizedTitle: normalizeTitle(item.title),
    source: item.source,
    url: item.url,
    published: item.published || '',
    filed: filedPath,
    addedAt: new Date().toISOString(),
  };
  index.items[item.id] = entry;
  index.byTitle = index.byTitle || {};
  if (entry.normalizedTitle) index.byTitle[entry.normalizedTitle] = item.id;
  return index;
}

module.exports = { normalizeTitle, loadIndex, saveIndex, isDuplicate, addToIndex, emptyIndex };

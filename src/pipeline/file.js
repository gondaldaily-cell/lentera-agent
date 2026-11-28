'use strict';

// file-paper: write one Markdown file per paper into data/library/<year>/<id>.md
// and update index.json. Writes are atomic (temp file + rename) and stay
// inside the library directory — never outside data/.

const fs = require('node:fs');
const path = require('node:path');
const { loadIndex, saveIndex, addToIndex } = require('./dedup');

function sanitizeId(id) {
  return String(id || 'unknown').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 120) || 'unknown';
}

function yearOf(item) {
  const d = new Date(item.published || item.updated || Date.now());
  const y = d.getUTCFullYear();
  return Number.isFinite(y) ? String(y) : String(new Date().getUTCFullYear());
}

function yamlScalar(v) {
  const s = String(v == null ? '' : v).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, ' ');
  return `"${s}"`;
}

function renderMarkdown(item, note) {
  const frontmatter = [
    '---',
    `id: ${yamlScalar(item.id)}`,
    `title: ${yamlScalar(item.title)}`,
    `source: ${yamlScalar(item.source)}`,
    `url: ${yamlScalar(item.url)}`,
    `published: ${yamlScalar(item.published || '')}`,
    `authors: [${(item.authors || []).map(yamlScalar).join(', ')}]`,
    '---',
    '',
  ].join('\n');
  const abstract = (item.summary || '').trim() || '(no abstract)';
  const noteText = (note || '').trim() || '(no note)';
  return `${frontmatter}# ${item.title || item.id}\n\n## Abstract\n\n${abstract}\n\n## Note\n\n${noteText}\n`;
}

function filePaper(item, note, { libraryDir, indexPath } = {}) {
  const libDir = libraryDir || 'data/library';
  const idxPath = indexPath || path.join(libDir, 'index.json');
  const year = yearOf(item);
  const safeId = sanitizeId(item.id);
  const dir = path.join(libDir, year);
  fs.mkdirSync(dir, { recursive: true });
  const relPath = path.join(year, `${safeId}.md`);
  const absPath = path.join(libDir, relPath);
  const tmp = `${absPath}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, renderMarkdown(item, note), 'utf8');
  fs.renameSync(tmp, absPath);
  const index = loadIndex(idxPath);
  addToIndex(item, index, relPath);
  saveIndex(idxPath, index);
  return { path: relPath, absPath };
}

module.exports = { filePaper, renderMarkdown, sanitizeId, yearOf };

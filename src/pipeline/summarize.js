'use strict';

// summarize: write the short note for one item.
// Gemini (free tier) when GEMINI_API_KEY is set; otherwise an extractive
// fallback built from the abstract. The pipeline runs fully either way.
// Returns { note, method, geminiCalls } — the caller counts calls for the
// "cost so far" monitor (free tier = $0).

const config = require('../config');

// Model verified live 28 Nov 2026: gemini-2.5-flash returns 404 for this key
// ("no longer available to new users"); gemini-3-flash-preview works.
// Override with GEMINI_MODEL if a newer stable model is preferred.
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3-flash-preview';
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

function splitSentences(text) {
  return String(text || '')
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 20);
}

function matchedTopics(item) {
  const hay = `${item.title || ''} ${item.summary || ''}`.toLowerCase();
  const hits = [];
  for (const t of config.topics) {
    if (hay.includes(t.toLowerCase())) hits.push(t);
  }
  for (const k of config.keywords) {
    if (hay.includes(k) && !hits.includes(k)) hits.push(k);
  }
  return hits.slice(0, 4);
}

function extractiveNote(item) {
  const sentences = splitSentences(item.summary);
  const problem = sentences[0] || item.title || '(no abstract)';
  const claimIdx = sentences.findIndex((s) => /we (propose|present|show|introduce|demonstrate|develop)/i.test(s));
  const claim = claimIdx >= 0 ? sentences[claimIdx] : (sentences[1] || sentences[0] || '');
  const topics = matchedTopics(item);
  const why = topics.length
    ? `Matches library topics: ${topics.join(', ')}.`
    : 'General background reading for the library topics.';
  return [
    `Problem: ${problem}`,
    `Claim: ${claim}`,
    `Why it matters: ${why}`,
  ].join('\n');
}

async function geminiNote(item, apiKey, signal) {
  const prompt = [
    'You are a research librarian writing a filing note for a paper.',
    'Reply with exactly three short lines, no extra text:',
    'Problem: <one sentence, what problem does it solve>',
    'Claim: <one sentence, its main claim or method>',
    'Why it matters: <one sentence, why it matters for research on AI agents, LLM safety, prompt injection, or autonomous agents>',
    '',
    `Title: ${item.title}`,
    `Abstract: ${item.summary}`,
  ].join('\n');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), config.fetchTimeoutMs);
  const onExternalAbort = () => controller.abort();
  if (signal) signal.addEventListener('abort', onExternalAbort, { once: true });
  try {
    const res = await fetch(`${GEMINI_URL}?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
    const data = await res.json();
    const text = (data.candidates && data.candidates[0] && data.candidates[0].content
      && data.candidates[0].content.parts || [])
      .map((p) => p.text || '').join('').trim();
    if (!text) throw new Error('Gemini returned no text');
    return text;
  } finally {
    clearTimeout(timeout);
    if (signal) signal.removeEventListener('abort', onExternalAbort);
  }
}

async function summarize(item, { apiKey, signal } = {}) {
  const key = apiKey || process.env.GEMINI_API_KEY || '';
  if (key) {
    try {
      const note = await geminiNote(item, key, signal);
      return { note, method: 'gemini', geminiCalls: 1 };
    } catch (err) {
      // Fall through to the extractive summary; the pipeline never blocks.
      return { note: extractiveNote(item) + `\n(Gemini unavailable: ${err.message} — extractive fallback used.)`, method: 'extractive', geminiCalls: 0, geminiError: err.message };
    }
  }
  return { note: extractiveNote(item), method: 'extractive', geminiCalls: 0 };
}

module.exports = { summarize, extractiveNote, matchedTopics, splitSentences };

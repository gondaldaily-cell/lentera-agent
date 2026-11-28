'use strict';

// Lentera configuration: topics, sources and hard limits.
// Change topics/feeds here — no need to touch the pipeline code.

module.exports = {
  // Topics the library is about. Used for relevance scoring in the brief.
  topics: ['AI agents', 'LLM safety', 'prompt injection', 'autonomous agents'],

  // Extra keywords that raise an item's relevance score (lowercase match).
  keywords: [
    'ai agent', 'ai agents', 'autonomous agent', 'llm safety', 'prompt injection',
    'indirect prompt injection', 'guardrail', 'kill switch', 'audit trail',
    'tool use', 'function calling', 'multi-agent', 'agent safety',
    'agentic', 'reasoning agent', 'computer use',
  ],

  // arXiv API
  arxivCategories: ['cs.AI', 'cs.CL'],
  arxivMaxResults: 50,

  // Public RSS feeds (all verified live, 200 + parseable RSS/XML, 28 Nov 2026).
  // arXiv's own /rss/ endpoints redirect to an empty page, so they are NOT used.
  rssFeeds: [
    { name: 'MIT Technology Review', url: 'https://www.technologyreview.com/feed/' },
    { name: 'Google DeepMind Blog', url: 'https://deepmind.google/blog/rss.xml' },
    { name: 'BAIR Blog', url: 'https://bair.berkeley.edu/blog/feed.xml' },
  ],

  // Hosts the agent is allowed to GET from. Enforced in safety/guardrails.js.
  allowedHosts: [
    'export.arxiv.org',
    'arxiv.org',
    'www.technologyreview.com',
    'deepmind.google',
    'bair.berkeley.edu',
  ],

  // Hard limits (see SAFETY.md).
  maxItemsPerRun: 50,
  maxRunsPerHour: 1,
  runTimeoutMs: 10 * 60 * 1000, // 10 minutes
  fetchTimeoutMs: 30 * 1000, // 30 seconds per tool call
  fetchRetries: 2,
  retryBackoffMs: [2000, 8000],

  // Paths, relative to the repo root.
  paths: {
    libraryDir: 'data/library',
    indexFile: 'data/library/index.json',
    briefsDir: 'data/briefs',
    tracesDir: 'data/traces',
    quarantineDir: 'data/quarantine',
    statusFile: 'data/status.json',
    samplesDir: 'data/samples',
    stopFile: 'STOP',
  },
};

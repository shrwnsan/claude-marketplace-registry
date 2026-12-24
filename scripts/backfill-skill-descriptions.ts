#!/usr/bin/env ts-node

/**
 * One-shot backfill for junk skill descriptions (wave-1 parser fix).
 *
 * scan-marketplaces.ts:801 (pre-fix) skipped only the `---` delimiter lines,
 * so the first YAML key inside SKILL.md front matter ("name: <slug>") was
 * published as the plugin description — 16,042 of 23,263 public shard
 * records as of 2026-12-24. The parser fix stops new junk; this script
 * repairs the persisted records in one pass instead of waiting ~5 weeks of
 * nightly deep-fetch rotation.
 *
 * Repairs BOTH persistence layers that generate-data.ts merges:
 *   1. data/marketplaces/raw.json        (live load path: mp.plugins[].description)
 *   2. data/plugins/valid-plugins.json   (carry-forward baseline)
 * After running this script, regenerate the site data: npm run generate:data.
 *
 * For each junk-shaped description, the SKILL.md is re-fetched from
 * raw.githubusercontent.com/<repo>/HEAD/<path>/SKILL.md and re-parsed with
 * scripts/lib/skill-frontmatter.ts. Semantics are fail-closed but
 * outage-safe:
 *   - parse success with text  -> description replaced
 *   - parse anomaly / no text  -> description cleared (never re-junked)
 *   - 404                      -> cleared (SKILL.md no longer exists there)
 *   - network/5xx failure      -> left untouched (a transient outage must not
 *     blank the corpus); if a run has ZERO successes and >20% failures the
 *     run aborts before writing anything.
 *
 * Usage:
 *   npx ts-node scripts/backfill-skill-descriptions.ts            # dry run
 *   npx ts-node scripts/backfill-skill-descriptions.ts --write    # apply
 */

import fs from 'fs';
import path from 'path';
import { extractSkillDescription } from './lib/skill-frontmatter';

const WRITE = process.argv.includes('--write');
const ROOT = path.join(__dirname, '..');
const RAW_PATH = path.join(ROOT, 'data', 'marketplaces', 'raw.json');
const VALID_PATH = path.join(ROOT, 'data', 'plugins', 'valid-plugins.json');

/** Concurrency for raw.githubusercontent fetches (CDN-backed, generous). */
const CONCURRENCY = 8;
const FETCH_TIMEOUT_MS = 15_000;
const FETCH_RETRIES = 1;
/** Abort threshold: zero successes with more than this failure share. */
const ABORT_FAILURE_SHARE = 0.2;

/** The old extractor published any first line that was not `---`/blank/#. */
function isJunkDescription(description: unknown): boolean {
  if (typeof description !== 'string' || description === '') return false;
  return /^[A-Za-z][A-Za-z0-9_-]*:\s/.test(description.trim());
}

/** Normalize a manifestPath for use as a URL path segment under the repo root.
 * Catalog values are scanner-authored ("./skills/pdf", "."), but they were
 * originally derived from third-party repo trees, so validate defensively:
 * reject traversal segments and anything outside the safe path alphabet
 * rather than interpolating unvalidated text into the fetch URL. Returns
 * null for unsafe input (treated like a fetch failure: record untouched). */
export function normalizeSkillPath(manifestPath: string): string | null {
  const cleaned = (manifestPath || '').trim();
  const path = cleaned.replace(/^\.\//, '').replace(/\/+$/, '');
  if (path === '' || path === '.') return '';
  if (!/^[\w./-]+$/.test(path)) return null;
  if (/(^|\/)\.\.(\/|$)/.test(path)) return null;
  return path;
}

/** owner/repo from a GitHub URL, restricted to the characters GitHub allows. */
export function repoFromUrl(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const match = /github\.com[/:]([^/]+)\/([^/#?]+?)(?:\.git)?(?:[/?#]|$)/.exec(url);
  const repo = match ? `${match[1]}/${match[2]}` : null;
  if (!repo || !/^[\w.-]+\/[\w.-]+$/.test(repo)) return null;
  return repo;
}

type FetchOutcome =
  { kind: 'ok'; content: string } | { kind: 'gone' } | { kind: 'transient'; reason: string };

async function fetchSkillMd(repo: string, skillPath: string): Promise<FetchOutcome> {
  const rel = skillPath === '' ? '' : `${skillPath}/`;
  const url = `https://raw.githubusercontent.com/${repo}/HEAD/${rel}SKILL.md`;
  for (let attempt = 0; attempt <= FETCH_RETRIES; attempt++) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);
      if (res.status === 404) return { kind: 'gone' };
      if (res.ok) return { kind: 'ok', content: await res.text() };
      return { kind: 'transient', reason: `HTTP ${res.status}` };
    } catch (error) {
      if (attempt === FETCH_RETRIES) {
        const reason = error instanceof Error ? error.message : String(error);
        return { kind: 'transient', reason };
      }
    }
  }
  return { kind: 'transient', reason: 'unreachable' }; // unreachable
}

const fetchCache = new Map<string, FetchOutcome>();
async function fetchSkillMdCached(repo: string, skillPath: string): Promise<FetchOutcome> {
  const key = `${repo}#${skillPath}`;
  const cached = fetchCache.get(key);
  if (cached) return cached;
  const outcome = await fetchSkillMd(repo, skillPath);
  fetchCache.set(key, outcome);
  return outcome;
}

interface RepairCounts {
  targets: number;
  fixed: number;
  cleared: number;
  untouchedTransient: number;
  fetchFailures: number;
}

/** Repair one record in place; returns the new description, or null when left untouched. */
async function repairTarget(
  repo: string,
  skillPath: string,
  current: { description?: unknown },
  counts: RepairCounts
): Promise<string | null> {
  const outcome = await fetchSkillMdCached(repo, skillPath);
  if (outcome.kind === 'ok') {
    const parsed = extractSkillDescription(outcome.content);
    if (parsed !== null) {
      counts.fixed++;
      return parsed;
    }
    counts.cleared++;
    return '';
  }
  if (outcome.kind === 'gone') {
    counts.cleared++;
    return '';
  }
  counts.untouchedTransient++;
  counts.fetchFailures++;
  return null;
}

/** Minimal bounded-concurrency worker pool over one fetch cache. */
async function mapPool<T>(items: T[], worker: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const runners = Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++];
      await worker(item);
    }
  });
  await Promise.all(runners);
}

async function run(): Promise<void> {
  const counts: RepairCounts = {
    targets: 0,
    fixed: 0,
    cleared: 0,
    untouchedTransient: 0,
    fetchFailures: 0,
  };

  // Collect targets first (cheap, synchronous), then fetch with bounded
  // concurrency. The fetch cache dedupes targets shared between the two
  // files, so raw.json + valid-plugins.json overlap costs nothing extra.

  // Pass 1 targets: raw.json — the live generate-data load path.
  const raw: Array<Record<string, unknown>> = JSON.parse(fs.readFileSync(RAW_PATH, 'utf-8'));
  const rawTargets: Array<{ record: Record<string, unknown>; repo: string; skillPath: string }> =
    [];
  for (const mp of raw) {
    const repo = repoFromUrl(mp.url);
    const plugins = Array.isArray(mp.plugins) ? (mp.plugins as Array<Record<string, unknown>>) : [];
    for (const disc of plugins) {
      if (!isJunkDescription(disc.description)) continue;
      counts.targets++;
      if (!repo) {
        counts.untouchedTransient++;
        counts.fetchFailures++;
        continue;
      }
      const skillPath = normalizeSkillPath(String(disc.path ?? ''));
      if (skillPath === null) {
        counts.untouchedTransient++;
        counts.fetchFailures++;
        continue;
      }
      rawTargets.push({ record: disc, repo, skillPath });
    }
  }

  // Pass 2 targets: valid-plugins.json — the carry-forward baseline.
  const valid: Array<Record<string, unknown>> = fs.existsSync(VALID_PATH)
    ? JSON.parse(fs.readFileSync(VALID_PATH, 'utf-8'))
    : [];
  const validTargets: Array<{ record: Record<string, unknown>; repo: string; skillPath: string }> =
    [];
  for (const record of valid) {
    if (!isJunkDescription(record.description)) continue;
    counts.targets++;
    const repo = repoFromUrl(record.repository);
    if (!repo) {
      counts.untouchedTransient++;
      counts.fetchFailures++;
      continue;
    }
    const skillPath = normalizeSkillPath(String(record.manifestPath ?? ''));
    if (skillPath === null) {
      counts.untouchedTransient++;
      counts.fetchFailures++;
      continue;
    }
    validTargets.push({ record, repo, skillPath });
  }

  // Fetch all unique repo#path pairs with a worker pool; results land in the
  // shared cache. Application to records happens below, synchronously.
  const allTargets = [...rawTargets, ...validTargets];
  const uniqueKeys = [...new Set(allTargets.map((t) => `${t.repo}#${t.skillPath}`))];
  await mapPool(uniqueKeys, async (key) => {
    const [repo, ...rest] = key.split('#');
    await fetchSkillMdCached(repo, rest.join('#'));
  });

  // Apply results from the cache.
  for (const t of rawTargets) {
    const updated = await repairTarget(t.repo, t.skillPath, t.record, counts);
    if (updated !== null) t.record.description = updated;
  }
  for (const t of validTargets) {
    const updated = await repairTarget(t.repo, t.skillPath, t.record, counts);
    if (updated !== null) t.record.description = updated;
  }

  const pct = (n: number, d: number): string =>
    d === 0 ? 'n/a' : `${((n / d) * 100).toFixed(1)}%`;
  console.log('Backfill report');
  console.log('===============');
  console.log(`junk targets found:        ${counts.targets}`);
  console.log(`  fixed (new description): ${counts.fixed}`);
  console.log(`  cleared (fail-closed):   ${counts.cleared}`);
  console.log(`  left (transient error):  ${counts.untouchedTransient}`);
  console.log(`fetch failure share:       ${pct(counts.fetchFailures, counts.targets)}`);

  if (counts.targets > 0 && counts.fixed === 0 && counts.cleared === 0) {
    console.error(
      '❌ Every target hit a transient fetch failure — aborting without writing ' +
        '(a network outage must not blank the corpus). Re-run later.'
    );
    process.exit(1);
  }
  if (
    counts.targets > 0 &&
    counts.fetchFailures / counts.targets > ABORT_FAILURE_SHARE &&
    counts.fixed === 0
  ) {
    console.error('❌ Failure share above abort threshold with zero successes; not writing.');
    process.exit(1);
  }

  if (!WRITE) {
    console.log('');
    console.log('Dry run — nothing written. Re-run with --write to apply.');
    return;
  }

  fs.writeFileSync(RAW_PATH, JSON.stringify(raw, null, 2));
  if (valid.length > 0) {
    // Match generate-data.ts's compact stringify for this file.
    fs.writeFileSync(VALID_PATH, JSON.stringify(valid));
  }
  console.log('');
  console.log('✅ Written. Now run: npm run generate:data && npm run validate:data');
}

if (require.main === module) {
  run().catch((error) => {
    console.error('❌ Backfill failed:', error);
    process.exit(1);
  });
}

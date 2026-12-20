# Design: Unfreeze the Plugin Index (PRD-006, P1)

> **Status:** Proposed
> **PRD:** `docs/plans/prd-006-user-quality-of-life.md`, item P1
> **Date:** 2026-12-18
> **Scope:** Docs only. No code in this change; this document specifies the implementation PRs.

## 1. Current pipeline (verified)

Nightly `scan.yml` runs two jobs. `scan-marketplaces` writes `data/marketplaces/raw.json`
(3,462 records on 2026-12-18) and `data/marketplaces/processed.json`. A failed manifest
fetch yields a record with **no `manifest` key and no `plugins` key**
(`scripts/scan-marketplaces.ts:683-704` — the catch blocks swallow the failure and return
the bare repo record). `generate-data` then runs:

- `DataGenerator.loadPluginData()` (`scripts/generate-data.ts:324-337`) reads
  `data/plugins/valid-plugins.json` first and only falls back to extracting from
  `raw.json` if the file is missing or empty. This is the freeze.
- `extractPluginsFromRawData()` (`scripts/generate-data.ts:339-440`) is that fallback:
  it builds one record per `manifest.plugins[]` entry plus one per scanner-discovered
  `mp.plugins[]` entry (deduplicated by id), persists the valid subset back to
  `data/plugins/valid-plugins.json`, and returns all records.
- `writePluginShards()` (`scripts/generate-data.ts:879-911`) groups records by
  `metadata.marketplaceId` into `public/data/plugins/<id>.json` and deletes stale shards
  via `computeStaleShardFiles()` (`scripts/generate-data.ts:208-216`).
- `data/generated/plugins.json` and `public/data/plugins.json` hold the compact index
  (`toPluginIndexRecord`), one record per plugin.

`scripts/security-audit.ts:281-293` reads `data/plugins/valid-plugins.json` as a plain
array and exits if it is missing — the file must keep existing and keep its array shape.

### Why it is frozen

`data/plugins/valid-plugins.json` was last written by scan data PR #469 (commit
`8a5f105`, 2026-10-22). PR #472 (2026-10-23) removed the validate-plugins job that
regenerated it, so `loadPluginData()` has returned that stale file every night since.
Measured today: the frozen file holds 7,736 records across 724 marketplaces; `raw.json`
holds 1,480 plugin-bearing marketplaces with 5,094 manifest plugin entries and ~13,760
scanner-discovered entries (18,294 records after dedup). Coverage is 724/1,480 = 49% of
plugin-bearing marketplaces.

### PRD numbers, corrected

| PRD claim | Measured (2026-12-18) | Verdict |
|---|---|---|
| Index covers 724 marketplaces | 724 marketplace ids in `valid-plugins.json` | Correct |
| Raw catalog ~1,320 with plugins, ~16k records | 1,480 marketplaces, 18,294 records | Low; catalog grew since the PRD was written |
| Site shows ~55% of ecosystem | 49% by marketplace, 42% by record (7,736/18,294) | Close enough; directionally correct |
| Unfrozen `valid-plugins.json` measures ~6.0 MB | **~9.9 MB** (pretty-printed, full records) | **Wrong, and in the dangerous direction** — see §5 |
| The 6.0 MB is against the `validate-generated-data.ts:135` gate | `valid-plugins.json` is **not gated**. The gated file is `data/generated/plugins.json` (compact index), ~6.4 MB unfrozen | Wrong file named, number roughly right for the gated file |
| Gate reached in ~2 months at ~58 marketplaces/day | ~106 KB/day added to the gated index → **~1 month** of headroom | Optimistic |

The 10 MiB check (`scripts/validate-generated-data.ts:135-139`) applies only to the file
list in `getFilesToValidate()` (lines 74-101): `data/generated/{marketplaces,plugins,stats}.json`
and `public/data/{index,health,status,analytics}.json`. `raw.json` (8.9 MB),
`valid-plugins.json`, and `public/data/plugins.json` are not size-gated today.

## 2. Target pipeline flow

After the change, `valid-plugins.json` becomes an **output with a carry-forward input
role**, never the primary load path:

```
raw.json ──► extractPluginsFromRawData() ──► fresh records, grouped by marketplaceId
                                                 │
previous valid-plugins.json + index-meta.json ──► carryForwardPlugins()  (merge)
                                                 │
                    ┌────────────────────────────┤
                    ▼                            ▼
     data/plugins/valid-plugins.json    data/plugins/index-meta.json
     (array, security-audit input)      {generatedAt, counts, carriedIds}
                    │
                    ▼
     loadPluginData() returns merged set → index, shards, stats, history
```

`loadPluginData()` changes to always call `extractPluginsFromRawData()`. The persisted
file is re-read only as the carry-forward baseline (previous night's output), which is
exactly the freshness chain the freeze broke.

## 3. Carry-forward design (hard problem A)

### 3.1 Data structures

`data/plugins/valid-plugins.json` stays a plain array of the existing `Plugin` shape —
`security-audit.ts` reads it untyped as an array and must keep working without changes.
Carried records gain one additive metadata field:

```jsonc
// per record
"metadata": {
  "marketplaceId": "1061953414",
  "marketplaceName": "skills",
  "...": "existing fields unchanged",
  "carriedFrom": "2026-12-17T03:00:00Z"   // present only on carried records
}
```

New sidecar `data/plugins/index-meta.json` (git-tracked):

```jsonc
{
  "generatedAt": "2026-12-18T03:00:00Z",
  "pluginCount": 18294,
  "marketplaceCount": 1480,
  "carriedMarketplaceIds": ["1003222647"]  // ids served entirely from carry-forward tonight
}
```

The sidecar exists because the array has no place for a generation timestamp; without it
there is no way to expire stale carries or to know which baseline a carry came from.

### 3.2 Algorithm

Extract a pure, unit-testable function in `scripts/generate-data.ts` (exported, like
`computeStaleShardFiles` and `groupPluginsByMarketplace` already are):

```ts
function carryForwardPlugins(
  fresh: Plugin[],            // extracted from tonight's raw.json, keyed by marketplaceId
  previous: Plugin[],         // previous valid-plugins.json contents
  processedIds: Set<string>,  // ids in tonight's processed.json
  opts: { generatedAt: string; carryWindowDays: number }
): { merged: Plugin[]; carriedIds: string[] }
```

Rules, per marketplace id:

1. **Fresh scan has plugin records → fresh wins wholesale.** Previous records for that
   marketplace are discarded even if some look new. This keeps plugin removals and
   content changes (description, version, skills) honored: within a marketplace whose
   manifest fetched fine, tonight's data is the truth.
2. **Fresh scan is empty (or the id is absent from raw.json) and the id is in
   `processedIds` → carry.** All previous records for the id are copied into the merged
   set with `metadata.carriedFrom = opts.generatedAt`. Absent-from-raw and
   empty-record are treated identically because both come from the same failure mode
   (discovery miss or fetch failure), and a marketplace that is still in processed.json
   was seen by tonight's repo-level API pass — only its manifest/plugin layer failed.
3. **Id not in `processedIds` → drop, never carry.** The marketplace was retired from
   the catalog; carrying its plugins would resurrect shards the stale-shard cleanup then
   has to delete, and would fight the `verify-generated-tree.sh` deletion budget.
4. **Baseline expiry.** Carries are taken only from a baseline whose
   `index-meta.generatedAt` is within `carryWindowDays` (recommend 21 — three nightly
   scans of grace). An older baseline is ignored and the marketplace simply has no
   plugins this night, logged loudly. Without expiry, a dead marketplace's plugin list
   lingers forever.
5. On load, previous records that already carry `carriedFrom` keep their original value
   or get tonight's stamp — use tonight's stamp (each carry is re-stamped), so
   `carriedFrom` always means "the records came from cache on this date", and a record
   carried for many nights shows a recent date. Simpler alternative: keep the original
   `carriedFrom` to expose how stale the cache is. **Chosen: keep the original** —
   staleness visibility is worth more than recency semantics, and the field then doubles
   as the audit trail for problem-3-style incidents.

Non-goals: partial merge within a marketplace (fresh some + carried rest). The empty
vs. nonempty split is the observable line; anything finer guesses about which records
failed, and guessing wrong duplicates or ghosts plugins.

### 3.3 Interaction with the #557 guard

Carried shards are byte-identical to the previous night's files, so bad scan nights
produce no shard churn at all — the flapping P1 exists to prevent is gone, and the
per-night deletion budget in `scripts/verify-generated-tree.sh` (2% of shards on main,
floor 10) is untouched.

Two one-time budget notes:

- **Unfreeze night adds ~756 shards** (1,480 − 724). The guard only budgets *deletions*;
  additions are unconstrained. Fine.
- **Unfreeze night drops the shards of marketplaces in the frozen file that are no
  longer in raw/processed.** If that exceeds the budget (2% of 724 = 14), the guard
  would fail on the next nightly run if the deletions were still pending — they will
  not be, because the unfreeze lands as a reviewed PR whose commit already contains the
  deletions; the guard compares against the new HEAD and sees zero pending deletions.
  Requirement: the unfreeze generation must go through a reviewed PR, not ride a
  nightly scheduled run (see §7 rollout).

### 3.4 Edge cases

- **First run after unfreeze:** previous = the frozen 2026-10-22 file. Its 724 ids are
  carry-eligible where still in processed.json (46 of its ids are already absent from
  raw.json tonight; those that remain in processed.json carry, the rest drop under rule
  3). `index-meta.json` does not exist yet; on the first run the baseline is accepted
  with `generatedAt` taken from the frozen file's last data-commit date (hardcoded once
  in the migration PR, then maintained by the generator).
- **Marketplace genuinely retired:** covered by rule 3; the shard deletion rides the
  normal `computeStaleShardFiles` path.
- **Marketplace removes all plugins but keeps the manifest:** indistinguishable from a
  failed fetch on a single night — carried for up to 21 days, then dropped. Acceptable;
  a real removal is usually still visible on the next good scan, and the
  `carriedFrom` stamp makes the state inspectable.
- **Plugin content changes:** covered by rule 1 — any fresh record set replaces the
  previous one in full.
- **Corrupt previous file:** parse failure falls back to fresh-only with a warning, and
  the run still succeeds (same posture as the existing `history.json` try/catch at
  `scripts/generate-data.ts:481-485`).

## 4. Growth-rate baseline fix

`generateEcosystemStats()` (`scripts/generate-data.ts:499-523`) picks the oldest
`history.json` snapshot within 30 days as the growth baseline. Every snapshot in that
window currently records the frozen 7,736, so unfreezing would report
`(18,294 − 7,736) / 7,736 ≈ +136%` for 30 days (the PRD's 108% used an earlier count;
same mechanism).

Fix, in two parts:

1. **One-time backfill.** A small script, `scripts/backfill-plugin-history.ts`, rewrites
   `public/data/history.json`: for snapshots dated between `2026-10-23` (freeze start)
   and the unfreeze date, set `plugins: null` (marketplaces/stars/developers stay —
   only the plugin series was frozen). The frozen count is not a measurement; keeping
   it poisons both the baseline and the trend `change` values.
2. **Null-safe baseline.** In `generate-data.ts`, the baseline selector
   (lines 501-504) must skip snapshots where `plugins` is not a finite number, and
   `growthRate()` returns `null` when no in-window snapshot has a numeric `plugins` —
   the existing "renders —" path. `toTrend()` (lines 527-538) already emits `null`
   values, and `GrowthTrends.tsx` (lines 252-275) already handles `null` changes, so no
   frontend change is needed; verify with the existing trend component after the
   backfill.

After 30 days the backfilled window ages out of the baseline selection on its own; the
nulls stay in the 365-day history as honest holes in the trend line. Add the backfill
script to the unfreeze PR and run it exactly once; do not wire it into CI.

## 5. Size gate decision (hard problem B)

### Recommendation: raise the gate for the generated plugin index to 20 MiB with a written expiry, and trim nothing structural in P1

What the unfreeze actually does to gated files:

- `data/generated/plugins.json` (compact index, pretty-printed): 2.71 MB → **~6.4 MB**
  (350 B/record × 18,294). Under 10 MiB today.
- Growth: ~58 marketplaces/day × 5.3 plugin records/marketplace × 350 B ≈ **106 KB/day**
  in that file → the current 10 MiB gate is breached in **~34 days**, not the PRD's
  ~2 months.
- `valid-plugins.json` (~9.9 MB unfrozen) is not gated — but it lands in every nightly
  data PR as a near-full-rewrite diff of a 9.9 MB pretty-printed file. That is a repo
  and PR-review cost, not a gate risk.

Options considered:

1. **Shard the index further / serve counts only.** The structurally correct long-term
   fix (the compact index exists so search works client-side; splitting it by id range
   or moving search server-side is a frontend project). Too large for P1, and P1's
   deadline is weeks away.
2. **Trim records** (drop empty `errors`/`warnings`, shorten keys). Saves ~15-25%,
   postpones the gate by ~10 days, adds a schema migration across every consumer.
   Not worth it alone.
3. **Raise the gate for this one file with an expiry + early-warning test.** Cheap,
   honest about the debt, buys until the structural fix lands.

Chosen: option 3, plus one free trim that costs nothing.

- **Per-file gate override** in `validate-generated-data.ts`: a map
  `{ 'plugins.json': 20 * 1024 * 1024 }` consulted in `validateFile()` beside the
  default 10 MiB, with a comment recording the expiry — "revisit when
  `data/generated/plugins.json` passes 16 MiB or when the catalog passes 10,000
  marketplaces, whichever is first (projected ~mid-2027). At that point the compact
  index must be split or moved server-side (PRD-006 follow-up), not re-gated."
  Rationale for 20 MiB: the current growth rate then gives ~9-10 months of headroom,
  long enough to do the index-split work deliberately, while every other generated file
  keeps the conservative 10 MiB default.
- **80% early-warning test.** In `validateFile()`, after the size check: if the file is
  over 80% of its applicable gate, push an **error** (not a warning — the validator's
  warnings do not fail CI, and a warning no one reads is how the freeze happened):
  `File is at 84% of its size gate (16.9/20.0 MB) — split or re-gate data/generated/plugins.json before <expiry>`. This fails nightly CI roughly 2-3 weeks before a
  real breach and names the decision to make.
- **Free trim:** persist `valid-plugins.json` and `data/generated/plugins.json` with
  `JSON.stringify(x)` instead of `JSON.stringify(x, null, 2)`. Halves the
  valid-plugins.json diff churn (9.9 → ~8 MB) and the gated index (6.4 → ~5.2 MB, which
  also extends gate headroom). Consumers parse JSON; whitespace is invisible to all of
  them. Keep shards pretty — they are human-debugged (per the #549 investigation).

The expiry is enforced by the 80% test itself: the test error message carries the
deadline, so the gate cannot be silently forgotten.

## 6. Implementation plan (file-level)

**PR-A — carry-forward + always-extract (`scripts/generate-data.ts`, tests)**

1. Export `carryForwardPlugins()` per §3.2.
2. `extractPluginsFromRawData()`: after the existing extraction loop, load
   `data/plugins/valid-plugins.json` + `data/plugins/index-meta.json`, call
   `carryForwardPlugins()` with `processedIds` from `data/marketplaces/processed.json`,
   write both output files (index-meta includes `generatedAt`, counts, `carriedIds`),
   return the merged set.
3. `loadPluginData()`: delete the read-valid-plugins-first branch; always extract.
4. Keep the persist step (lines 425-437) but write the merged set (it already writes
   `plugins.filter(p => p.isValid)`; keep, plus compact stringify per §5).
5. Unit tests in `scripts/__tests__/carry-forward.test.ts` (pattern:
   `plugin-shards.test.ts`): fresh-wins, empty-carries, retired-drops, window-expiry,
   corrupt-baseline, carriedFrom preserved on re-carry.

**PR-B — gate override + early warning (`scripts/validate-generated-data.ts`)**

1. Per-file size-override map + expiry comment in `validateFile()` (lines 134-140).
2. 80%-of-gate error per §5.
3. Unit test covering: under 80% passes, 81% fails with the decision message, override
   applies only to `plugins.json`.

**PR-C — growth baseline (`scripts/generate-data.ts`, new `scripts/backfill-plugin-history.ts`)**

1. Null-safe baseline selection and `growthRate` (§4).
2. Backfill script with the freeze window as explicit constants; run once in the
   unfreeze PR.

**PR-D — the unfreeze itself (data + docs, reviewed PR, not nightly)**

1. Run `npm run generate:data` locally with PR-A/C merged; commit regenerated
   `data/plugins/valid-plugins.json`, `data/plugins/index-meta.json`,
   `data/generated/*`, `public/data/*` including ~756 new shards and the stale-shard
   deletions.
2. Run the history backfill.
3. Verify locally: `npm run validate:data`, `bash scripts/verify-generated-tree.sh`,
   spot-check that a carried marketplace (one absent from raw.json but present in
   processed.json) still has its shard, and that `growthRate.plugins` is `null` (not a
   spike) in `public/data/stats.json`.

## 7. Rollout order

PR-A → PR-B → PR-C → PR-D. A and B are inert without D (no behavior change until the
generator runs for real). C's null-safety is inert until the backfill nulls exist, but
must precede D so the first post-unfreeze nightly cannot compute a spike even if the
backfill were skipped. D is the only risky step and lands as a reviewed PR precisely so
the #557 guard's deletion budget and the shard/index contract are checked by humans, on
a tree where the deletions are already committed (§3.3).

## 8. Rollback plan

- **Revert PR-D** (a single data commit): `valid-plugins.json` returns to the frozen
  array, and — because PR-A reads that file as the carry-forward baseline — the next
  nightly automatically carries the frozen records forward again, i.e. the site returns
  to exactly today's behavior with no manual data surgery. Git history retains the full
  unfrozen state.
- **Revert PR-A** restores the old load path (file-first); combined with PR-D's revert
  this is a full return to the pre-P1 pipeline.
- **PR-B rollback** is a one-line map removal; the 10 MiB default immediately applies
  again. If the index has since grown past 10 MiB, that revert will fail validation —
  which is the test working as designed, forcing the split decision instead of a silent
  re-gate.
- **History backfill:** `git revert` of the data commit restores the pre-backfill
  `history.json`; the frozen-window nulls are then gone and the (stale) spike returns
  for the remaining window — cosmetic, self-expiring.

# User Quality of Life PRD

> **Status:** Proposed
> **Origin:** Findings from the #549 stale-shard investigation (fixed in #557) and the December 2026 data-pipeline review
> **Last Updated:** 2026-12-18

## 📋 Executive Summary

Seven improvements that make the site more useful to visitors and the pipeline less likely to fail silently. Ranked by user impact; items 5–7 are maintainer-facing and prevent a repeat of the failure class that produced #549 (deletions silently dropped for two months) and the plugin-index freeze (silently serving a fraction of the ecosystem since October 2026).

## 🎯 Problem Statements

All evidence is from the #549/#557 investigation (2026-12-15 to 12-18):

1. **Users see roughly half the plugin ecosystem.** `data/plugins/valid-plugins.json` has been frozen since #472 (2026-10-23) removed the validate-plugins job: `loadPluginData()` returns the tracked file and never re-extracts. The index covers 724 marketplaces; the raw catalog has ~1,320 with plugins (~16k plugin records). 2,668 of 3,392 catalog entries have zero plugins. Nothing in the UI distinguishes "no plugins" from "not indexed".
2. **Catalog quality is invisible.** The validator logs ~590 entries with `isMarketplace < 0.5` (likely scan false positives). Unverified entries render as real pages with empty plugin grids — dead-end landings.
3. **Data freshness is invisible.** Every JSON carries `lastUpdated`; the site never surfaces it. The Oct–Dec plugin freeze was undetectable from the site itself.
4. **Growth metrics can fabricate spikes.** When the index unfreezes, `growthRate.plugins` jumps 0→108% for 30 days because the trend baseline sits inside the frozen window.
5. **Silent pipeline failures have no escalation path.** The #549 cleanup ran "successfully" nightly while doing nothing; the guard added in #557 fails the job, but nobody watches nightly job emails.
6. **The plugin index has a size deadline.** Unfrozen, it measures ~6.0 MB at 3,392 marketplaces against the validator's 10 MiB gate (`validate-generated-data.ts:135`). At current catalog growth (~58 marketplaces/day) the gate is reached in ~2 months, after which data updates fail nightly.
7. **The artifact hop is the root cause of two incidents.** #380 (legacy payloads) and #549 (stale shards) are the same failure class: `download-artifact` overlays and never deletes.

## 🗺️ Scope

### P1 — Unfreeze the plugin index (user-facing, largest impact)

Always extract plugins from `data/marketplaces/raw.json`; keep persisting `valid-plugins.json` (consumed by `security-audit.ts:281`). Required companion: **carry-forward** — a marketplace still in `processed.json` whose raw record lost its manifest tonight keeps its previous plugin records, because raw scan nights lose 42–74 plugin-bearing marketplaces at a time (measured 2026-12-09 and 12-05) from failed manifest fetches that yield empty records. Without carry-forward, every bad scan night deletes and re-adds shards on the live site.

Related work inside this item:
- Reset or pin the growth-rate baseline at unfreeze (problem 4).
- Decide the size gate now: shard/trim the index, or raise the 10 MiB gate for this file with a written expiry, plus a test that fails once the committed index passes 80% of the gate (problem 6).

Out of scope note: `scan_type=data` dispatch is already dead (generate-data depends on scan-marketplaces).

### P2 — Entry quality states (user-facing)

Badge marketplace pages and index entries as verified / unverified / retired, sourced from Jev triage + the `isMarketplace` score. Default-filter unverified entries from search and listing counts. Detail pages for plugin-less entries say "not indexed yet" instead of rendering an empty grid.

### P3 — Freshness surfacing (user-facing, cheap)

Show `lastUpdated` (data age) in the site footer or nav; warn when the pipeline stalls beyond its normal cadence. Pure client-side over existing fields.

### P4 — Guard failure escalation (maintainer)

In `scan.yml`'s `notify` job, open/update a tracking issue when the guard (or validation) fails, so nightly failures become triage items instead of unread emails.

### P5 — Collapse generate-data + commit-changes into one job (maintainer, structural)

Removes the artifact hop entirely, closing the #380/#549 failure class at the root. Trade-off: one longer job loses the split's parallelism (currently none — the jobs are sequential anyway via `needs`) and must keep the `DATA_UPDATES_PAT` scoping story intact.

### P6 — Prune dead tracked files (maintainer, hygiene)

Twelve dead files ride the artifact round-trip and the nightly `git add`: four in `data/plugins/` (`totalPlugins: 0`, dated 2026-10-22) and eight at `data/` top level (commit `f955a53`, 2026-09-17). Remove in one reviewed PR.

## 📊 Success Metrics

- Index covers ≥95% of marketplaces with plugins in `raw.json` (today: 55%)
- Zero shard add/delete flapping on nights with carry-forward active (measured against the budget in `scripts/verify-generated-tree.sh`)
- No data-update PR fails the 10 MiB gate through at least 10k marketplaces, or the gate decision is documented
- Unverified-entry landings filtered by default; badge rendered on all detail pages
- Nightly guard failures produce a tracking issue within one run

## 🔗 References

- #549 (stale shards), #557 (fix), #558 (first clean data PR: 16 files, zero shard paths)
- `scripts/verify-generated-tree.sh` — the #557 guard (shard set == index ids; deletions scoped; per-night budget)
- Round-1 review measurement: raw-scan nightly id sets showed -74 (12-08→12-09) and -42 (12-04→12-05) plugin-bearing marketplaces

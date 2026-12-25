/**
 * One-off backfill for the plugin-index freeze period (design-003, PR-C / spec §4).
 *
 * During the freeze (2026-10-23 onward) the scan pipeline could not count plugins,
 * so history.json snapshots from that window carry bogus or placeholder plugin
 * totals. This script rewrites public/data/history.json, setting `plugins: null`
 * on snapshots dated between FREEZE_START and FREEZE_END (inclusive, by calendar
 * day). marketplaces / stars / developers / starred values are left untouched.
 *
 * Run exactly once in the unfreeze PR. Never wire this into CI or any build/test.
 *
 * Usage:
 *   ts-node scripts/backfill-plugin-history.ts            # dry run (default)
 *   ts-node scripts/backfill-plugin-history.ts --write    # actually write
 *   ts-node scripts/backfill-plugin-history.ts --write --end 2026-12-19
 */
import * as fs from 'fs';
import * as path from 'path';
import { dirname } from 'path';
import { pathToFileURL, fileURLToPath } from 'url';

/** First day the plugin index was frozen (inclusive). */
const FREEZE_START = '2026-10-23';
/** Last day to null out (inclusive). Default: today, override with --end YYYY-MM-DD. */
const DEFAULT_FREEZE_END = new Date().toISOString().split('T')[0];

export interface HistorySnapshot {
  date: string;
  marketplaces: number;
  plugins: number | null;
  stars: number;
  developers?: number;
  starred?: number;
  [key: string]: unknown;
}

const dayOf = (isoDate: string): string => isoDate.split('T')[0];
const inFreezeWindow = (date: string, start: string, end: string): boolean => {
  const day = dayOf(date);
  return day >= start && day <= end;
};

/**
 * Pure transformation: returns a new snapshot list with `plugins: null` on
 * every snapshot in the freeze window. Idempotent — already-null snapshots
 * are unchanged and reported as untouched.
 */
export function nullPluginsInFreezeWindow(
  history: HistorySnapshot[],
  freezeStart: string = FREEZE_START,
  freezeEnd: string = DEFAULT_FREEZE_END
): { result: HistorySnapshot[]; changed: number; alreadyNull: number } {
  let changed = 0;
  let alreadyNull = 0;
  const result = history.map((snap) => {
    if (!inFreezeWindow(snap.date, freezeStart, freezeEnd)) return snap;
    if (snap.plugins === null) {
      alreadyNull += 1;
      return snap;
    }
    changed += 1;
    return { ...snap, plugins: null };
  });
  return { result, changed, alreadyNull };
}

function main(): void {
  const args = process.argv.slice(2);
  const write = args.includes('--write');
  const endIdx = args.indexOf('--end');
  const freezeEnd =
    endIdx !== -1 && args[endIdx + 1] ? (args[endIdx + 1] as string) : DEFAULT_FREEZE_END;

  const historyPath = path.join(
    dirname(fileURLToPath(import.meta.url)),
    '..',
    'public',
    'data',
    'history.json'
  );
  const history: HistorySnapshot[] = JSON.parse(fs.readFileSync(historyPath, 'utf-8'));

  const { result, changed, alreadyNull } = nullPluginsInFreezeWindow(
    history,
    FREEZE_START,
    freezeEnd
  );

  console.log(
    `Freeze window: ${FREEZE_START} .. ${freezeEnd} — ${changed} snapshot(s) would change, ${alreadyNull} already null, ${history.length} total`
  );
  history.forEach((snap) => {
    const inWindow = inFreezeWindow(snap.date, FREEZE_START, freezeEnd);
    if (inWindow && snap.plugins !== null) {
      console.log(`  would null: ${dayOf(snap.date)} (plugins: ${snap.plugins} -> null)`);
    }
  });

  if (!write) {
    console.log('Dry run — no files written. Re-run with --write to apply.');
    return;
  }
  fs.writeFileSync(historyPath, JSON.stringify(result, null, 2));
  console.log(`Wrote ${historyPath}`);
}

// ESM-safe "is this the entry module" check: require/module are not
// available under ts-node's ESM loader (found the hard way on the
// unfreeze run), and an unconditional main() would read the real
// history.json whenever jest imports this file for its pure functions.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}

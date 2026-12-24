/* Quality-rollout gate report (PRD-006 item P2).
 *
 * Standalone read-only reporting script — never wired into CI. Run it before
 * promoting the quality rollout to its next phase:
 *
 *   npx ts-node scripts/quality-rollout-report.ts
 *
 * Rollout phases (docs/plans/prd-006-user-quality-of-life.md, item P2):
 *   Rung 1 (live): badges + honest dual counts + opt-in "Hide unverified".
 *   Rung 2: default-hide double-confirmed fakes only (Jev < 0.5 AND no
 *           valid manifest — two independent signals).
 *   Rung 3: default-hide all unverified.
 *
 * Rung 2 gate (all must pass):
 *   G1 quality field present on >= 99% of records (field actually ships)
 *   G2 Jev score coverage >= 50% of records (the second signal is broad
 *      enough that double-confirmation is meaningful)
 *   G3 rung-2 hidden set <= 10% of records (the aggressive tail is small)
 *
 * Rung 3 gate: MANUAL — requires rung 2 live for >= 30 nights with the
 * verified share stable within +/- 3 points (compare reports across runs)
 * and no user reports of false negatives in the rung-2 hidden set.
 */

import * as fs from 'fs';
import * as path from 'path';

interface MarketplaceRecord {
  id: string;
  quality?: string;
}

interface JevEntry {
  isMarketplace?: number;
}

function main(): void {
  const marketplacesPath = path.join(__dirname, '..', 'public', 'data', 'marketplaces.json');
  const jevPath = path.join(__dirname, '..', 'data', 'marketplaces', 'jev-enrichment.json');

  const marketplaces: MarketplaceRecord[] = JSON.parse(fs.readFileSync(marketplacesPath, 'utf-8'));
  const jev: Record<string, JevEntry> = fs.existsSync(jevPath)
    ? JSON.parse(fs.readFileSync(jevPath, 'utf-8'))
    : {};

  const total = marketplaces.length;
  const withQuality = marketplaces.filter((m) => typeof m.quality === 'string').length;
  const verified = marketplaces.filter((m) => (m.quality ?? 'verified') === 'verified').length;
  const unverified = marketplaces.filter((m) => m.quality === 'unverified').length;
  const jevScored = marketplaces.filter((m) => {
    const e = jev[m.id];
    return e && typeof e.isMarketplace === 'number';
  }).length;

  // Manifest evidence: jev-enrichment.json does not carry it, so use the
  // generator's own rule by re-reading the emitted quality plus jev score:
  // a record is double-confirmed fake when quality === 'unverified' AND jev
  // scored it < 0.5 (i.e. both the manifest layer and jev failed it, or jev
  // failed it outright). This approximates the rung-2 hidden set from
  // emitted data alone.
  const doubleConfirmed = marketplaces.filter((m) => {
    const e = jev[m.id];
    return (
      m.quality === 'unverified' &&
      e &&
      typeof e.isMarketplace === 'number' &&
      e.isMarketplace < 0.5
    );
  }).length;

  const pct = (n: number): string => `${((n / total) * 100).toFixed(1)}%`;

  console.log('Quality rollout report');
  console.log('======================');
  console.log(`total records:            ${total}`);
  console.log(`quality field present:    ${withQuality} (${pct(withQuality)})`);
  console.log(`verified:                 ${verified} (${pct(verified)})`);
  console.log(`unverified:               ${unverified} (${pct(unverified)})`);
  console.log(`jev-scored records:       ${jevScored} (${pct(jevScored)})`);
  console.log(`rung-2 hidden set:        ${doubleConfirmed} (${pct(doubleConfirmed)})`);
  console.log('');

  const g1 = withQuality / total >= 0.99;
  const g2 = jevScored / total >= 0.5;
  const g3 = doubleConfirmed / total <= 0.1;
  console.log('Rung 2 gate (default-hide double-confirmed fakes):');
  console.log(`  G1 quality coverage >= 99%:      ${g1 ? 'PASS' : 'FAIL'} (${pct(withQuality)})`);
  console.log(`  G2 jev coverage >= 50%:          ${g2 ? 'PASS' : 'FAIL'} (${pct(jevScored)})`);
  console.log(
    `  G3 rung-2 hidden set <= 10%:     ${g3 ? 'PASS' : 'FAIL'} (${pct(doubleConfirmed)})`
  );
  console.log(
    `  => rung 2 promotion: ${g1 && g2 && g3 ? 'GATE PASSES — may promote via PR' : 'NOT MET — stay on rung 1'}`
  );
  console.log('');
  console.log('Rung 3 gate: MANUAL — rung 2 live >= 30 nights, verified share stable');
  console.log('within +/-3 points across that window (compare earlier reports), and');
  console.log('no false-negative reports in the rung-2 hidden set.');
}

main();

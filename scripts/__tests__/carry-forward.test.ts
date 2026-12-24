/**
 * Carry-Forward Tests
 *
 * Tests the pure carry-forward merge behind data/plugins/valid-plugins.json
 * (design-003 §3): fresh scan data wins wholesale per marketplace, empty or
 * absent fresh data carries the previous night's records only while the
 * marketplace is still in processed.json, carries expire with the baseline,
 * and re-carries keep the original carriedFrom stamp.
 */

import { Plugin, carryForwardPlugins, isBaselineWithinWindow } from '../generate-data';

const TONIGHT = '2026-12-19T03:00:00Z';

const buildPlugin = (
  marketplaceId: string,
  name: string,
  overrides: Partial<Plugin> = {}
): Plugin => ({
  id: `${marketplaceId}-${name}`,
  name,
  description: `A plugin in ${marketplaceId}`,
  version: '1.0.0',
  author: 'someone',
  repository: `https://github.com/someone/${marketplaceId}`,
  manifestPath: name,
  isValid: true,
  errors: [],
  warnings: [],
  metadata: { marketplaceId, marketplaceName: marketplaceId },
  ...overrides,
});

describe('carryForwardPlugins', () => {
  it('replaces a marketplace wholesale when fresh records exist (rule 1)', () => {
    const previous = [buildPlugin('mp-1', 'old'), buildPlugin('mp-2', 'keep')];
    const fresh = [buildPlugin('mp-1', 'new-a'), buildPlugin('mp-1', 'new-b')];

    const { merged, carriedIds } = carryForwardPlugins(fresh, previous, new Set(['mp-1', 'mp-2']), {
      generatedAt: TONIGHT,
      carryWindowDays: 21,
    });

    expect(merged.map((p) => p.id)).toEqual(['mp-1-new-a', 'mp-1-new-b', 'mp-2-keep']);
    expect(carriedIds).toEqual(['mp-2']);
    expect(merged.find((p) => p.id === 'mp-1-new-a')?.metadata.carriedFrom).toBeUndefined();
  });

  it('carries previous records when the fresh set for the id is empty or absent and the id is in processedIds (rule 2)', () => {
    const previous = [buildPlugin('mp-gone', 'cached', { isValid: true })];
    const fresh = [buildPlugin('mp-here', 'fresh')];

    // Absent from fresh entirely
    const absent = carryForwardPlugins(fresh, previous, new Set(['mp-here', 'mp-gone']), {
      generatedAt: TONIGHT,
      carryWindowDays: 21,
    });
    expect(absent.carriedIds).toEqual(['mp-gone']);
    expect(absent.merged.find((p) => p.id === 'mp-gone-cached')).toBeDefined();
    expect(absent.merged.find((p) => p.id === 'mp-gone-cached')?.metadata.carriedFrom).toBe(
      TONIGHT
    );
  });

  it('carries when fresh extraction produced zero records overall (total scan failure)', () => {
    const previous = [buildPlugin('mp-gone', 'cached')];
    const { merged, carriedIds } = carryForwardPlugins([], previous, new Set(['mp-gone']), {
      generatedAt: TONIGHT,
      carryWindowDays: 21,
    });
    expect(carriedIds).toEqual(['mp-gone']);
    expect(merged.map((p) => p.id)).toEqual(['mp-gone-cached']);
  });

  it('stamps carriedFrom only on records that do not already carry it, preserving the original date on re-carry (rule 5)', () => {
    const threeNightsAgo = '2026-12-16T03:00:00Z';
    const previous: Plugin[] = [
      buildPlugin('mp-c', 'a', {
        metadata: { marketplaceId: 'mp-c', carriedFrom: threeNightsAgo },
      }),
      buildPlugin('mp-c', 'b'),
    ];

    const { merged, carriedIds } = carryForwardPlugins([], previous, new Set(['mp-c']), {
      generatedAt: TONIGHT,
      carryWindowDays: 21,
    });

    expect(carriedIds).toEqual(['mp-c']);
    const a = merged.find((p) => p.id === 'mp-c-a');
    const b = merged.find((p) => p.id === 'mp-c-b');
    expect(a?.metadata.carriedFrom).toBe(threeNightsAgo); // original preserved
    expect(b?.metadata.carriedFrom).toBe(TONIGHT); // first carry stamped tonight
    // Re-carrying the already-stamped set must not change the stamp (byte-identical shards)
    const again = carryForwardPlugins([], merged, new Set(['mp-c']), {
      generatedAt: '2026-12-20T03:00:00Z',
      carryWindowDays: 21,
    });
    expect(JSON.stringify(again.merged)).toBe(JSON.stringify(merged));
  });

  it('drops previous records whose marketplace is no longer in processedIds (rule 3)', () => {
    const previous = [buildPlugin('retired', 'cached')];
    const { merged, carriedIds } = carryForwardPlugins([], previous, new Set(['mp-live']), {
      generatedAt: TONIGHT,
      carryWindowDays: 21,
    });
    expect(merged).toEqual([]);
    expect(carriedIds).toEqual([]);
  });

  it('ignores a baseline older than the carry window (rule 4)', () => {
    const previous = [buildPlugin('mp-old', 'cached')];
    const { merged, carriedIds } = carryForwardPlugins([], previous, new Set(['mp-old']), {
      generatedAt: TONIGHT,
      carryWindowDays: 21,
      baselineGeneratedAt: '2026-11-01T03:00:00Z', // > 21 days before tonight
    });
    expect(merged).toEqual([]);
    expect(carriedIds).toEqual([]);
  });

  it('carries when the baseline is at the edge of the window (21 days)', () => {
    const previous = [buildPlugin('mp-edge', 'cached')];
    const edge = '2026-11-28T03:00:00Z'; // exactly 21 days before TONIGHT
    const { carriedIds } = carryForwardPlugins([], previous, new Set(['mp-edge']), {
      generatedAt: TONIGHT,
      carryWindowDays: 21,
      baselineGeneratedAt: edge,
    });
    expect(carriedIds).toEqual(['mp-edge']);
  });

  it('produces byte-identical carried records across a re-carry (shard churn guard, §3.3)', () => {
    const night1 = carryForwardPlugins([], [buildPlugin('mp-k', 'cached')], new Set(['mp-k']), {
      generatedAt: TONIGHT,
      carryWindowDays: 21,
    });
    const night2 = carryForwardPlugins([], night1.merged, new Set(['mp-k']), {
      generatedAt: '2026-12-20T03:00:00Z',
      carryWindowDays: 21,
    });
    expect(JSON.stringify(night2.merged)).toBe(JSON.stringify(night1.merged));
    expect(night2.carriedIds).toEqual(['mp-k']);
  });

  it('accepts the pre-sidecar frozen baseline once despite its age (§3.4 migration)', () => {
    const previous = [buildPlugin('mp-frozen', 'cached'), buildPlugin('mp-live', 'also-live')];
    const fresh = [buildPlugin('mp-live', 'fresh')];
    const { merged, carriedIds } = carryForwardPlugins(
      fresh,
      previous,
      new Set(['mp-frozen', 'mp-live']),
      {
        generatedAt: TONIGHT,
        carryWindowDays: 21,
        baselineGeneratedAt: '2026-10-22T03:00:00Z', // frozen baseline, ~58 days old
        acceptExpiredBaseline: true,
      }
    );
    expect(carriedIds).toEqual(['mp-frozen']);
    expect(merged.map((p) => p.id)).toEqual(['mp-live-fresh', 'mp-frozen-cached']);
  });

  it('treats invalid fresh records as fresh (they still win the marketplace)', () => {
    const previous = [buildPlugin('mp-v', 'cached')];
    const fresh = [buildPlugin('mp-v', 'broken', { isValid: false })];
    const { merged, carriedIds } = carryForwardPlugins(fresh, previous, new Set(['mp-v']), {
      generatedAt: TONIGHT,
      carryWindowDays: 21,
    });
    expect(merged.map((p) => p.id)).toEqual(['mp-v-broken']);
    expect(carriedIds).toEqual([]);
  });
});

describe('isBaselineWithinWindow', () => {
  it('accepts a baseline inside the window and rejects one outside it', () => {
    expect(isBaselineWithinWindow('2026-12-18T03:00:00Z', TONIGHT, 21)).toBe(true);
    expect(isBaselineWithinWindow('2026-11-28T03:00:00Z', TONIGHT, 21)).toBe(true);
    expect(isBaselineWithinWindow('2026-11-27T03:00:00Z', TONIGHT, 21)).toBe(false);
    expect(isBaselineWithinWindow(null, TONIGHT, 21)).toBe(false);
  });

  it('rejects an unparseable baseline date', () => {
    expect(isBaselineWithinWindow('not-a-date', TONIGHT, 21)).toBe(false);
  });
});

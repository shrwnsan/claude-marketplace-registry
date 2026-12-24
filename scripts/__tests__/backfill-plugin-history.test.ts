/**
 * Tests for design-003 PR-C: null-safe growth baseline + freeze-window backfill.
 * All fixtures are synthetic — the real public/data/history.json is never read.
 */
import { nullPluginsInFreezeWindow, HistorySnapshot } from '../backfill-plugin-history';

const snap = (over: Partial<HistorySnapshot>): HistorySnapshot => ({
  date: '2026-01-01T00:00:00.000Z',
  marketplaces: 10,
  plugins: 100,
  stars: 1000,
  ...over,
});

describe('nullPluginsInFreezeWindow', () => {
  const START = '2026-10-23';

  it('nulls plugins only inside the freeze window', () => {
    const history = [
      snap({ date: '2026-10-22T12:00:00Z' }), // day before freeze — untouched
      snap({ date: '2026-10-23T12:00:00Z' }), // freeze start — nulled
      snap({ date: '2026-11-15T12:00:00Z' }), // inside window — nulled
      snap({ date: '2026-12-19T12:00:00Z' }), // default end (today) — nulled
      snap({ date: '2027-01-05T12:00:00Z' }), // future / outside — untouched
    ];
    const { result, changed } = nullPluginsInFreezeWindow(history, START, '2026-12-19');
    expect(changed).toBe(3);
    expect(result[0].plugins).toBe(100);
    expect(result[1].plugins).toBeNull();
    expect(result[2].plugins).toBeNull();
    expect(result[3].plugins).toBeNull();
    expect(result[4].plugins).toBe(100);
  });

  it('touches only the plugins key', () => {
    const history = [
      snap({ date: '2026-11-01T00:00:00Z', marketplaces: 42, stars: 7, developers: 5, starred: 3 }),
    ];
    const { result } = nullPluginsInFreezeWindow(history, START, '2026-12-19');
    expect(result[0]).toEqual({
      date: '2026-11-01T00:00:00Z',
      marketplaces: 42,
      plugins: null,
      stars: 7,
      developers: 5,
      starred: 3,
    });
  });

  it('is idempotent — already-null snapshots are not counted as changed', () => {
    const history = [
      snap({ date: '2026-11-01T00:00:00Z', plugins: null }),
      snap({ date: '2026-11-02T00:00:00Z' }),
    ];
    const first = nullPluginsInFreezeWindow(history, START, '2026-12-19');
    expect(first.changed).toBe(1);
    expect(first.alreadyNull).toBe(1);
    const second = nullPluginsInFreezeWindow(first.result, START, '2026-12-19');
    expect(second.changed).toBe(0);
    expect(second.alreadyNull).toBe(2);
    expect(second.result).toEqual(first.result);
  });

  it('does not mutate the input array or its snapshots', () => {
    const history = [snap({ date: '2026-11-01T00:00:00Z' })];
    nullPluginsInFreezeWindow(history, START, '2026-12-19');
    expect(history[0].plugins).toBe(100);
  });
});

describe('null-safe growth baseline (generateEcosystemStats logic)', () => {
  // Mirror of the baseline selector + growthRate in generate-data.ts.
  const pickBaseline = (
    history: HistorySnapshot[],
    today: string,
    thirtyDaysAgoMs: number
  ): HistorySnapshot | undefined =>
    history.find(
      (h) =>
        new Date(h.date).getTime() >= thirtyDaysAgoMs &&
        h.date.split('T')[0] !== today &&
        typeof h.plugins === 'number' &&
        Number.isFinite(h.plugins)
    );
  const growthRate = (current: number, previous?: number | null): number | null =>
    previous !== undefined && previous !== null && Number.isFinite(previous) && previous > 0
      ? Number((((current - previous) / previous) * 100).toFixed(1))
      : null;

  const now = new Date('2026-12-19T00:00:00Z').getTime();
  const thirtyDaysAgo = now - 30 * 24 * 60 * 60 * 1000;

  it('skips freeze-window snapshots with null plugins', () => {
    const history = [
      snap({ date: '2026-11-20T00:00:00Z', plugins: null }),
      snap({ date: '2026-12-01T00:00:00Z', plugins: null }),
      snap({ date: '2026-12-10T00:00:00Z' }),
    ];
    expect(pickBaseline(history, '2026-12-19', thirtyDaysAgo)?.date).toBe('2026-12-10T00:00:00Z');
  });

  it('returns null growthRate when only null-plugin snapshots exist in window', () => {
    const history = [
      snap({ date: '2026-11-25T00:00:00Z', plugins: null }),
      snap({ date: '2026-12-05T00:00:00Z', plugins: null }),
    ];
    const baseline = pickBaseline(history, '2026-12-19', thirtyDaysAgo);
    expect(baseline).toBeUndefined();
    expect(growthRate(120, baseline?.plugins)).toBeNull();
  });

  it('returns null growthRate for undefined, null, zero and non-finite baselines', () => {
    expect(growthRate(120, undefined)).toBeNull();
    expect(growthRate(120, null)).toBeNull();
    expect(growthRate(120, 0)).toBeNull();
    expect(growthRate(120, NaN)).toBeNull();
    expect(growthRate(120, Infinity)).toBeNull();
  });

  it('still computes a rate from a numeric in-window baseline', () => {
    const history = [
      snap({ date: '2026-12-01T00:00:00Z', plugins: 100 }),
      snap({ date: '2026-12-02T00:00:00Z', plugins: null }),
    ];
    const baseline = pickBaseline(history, '2026-12-19', thirtyDaysAgo);
    expect(growthRate(120, baseline?.plugins)).toBe(20);
  });
});

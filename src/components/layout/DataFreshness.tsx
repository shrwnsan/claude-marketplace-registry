import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { useEcosystemStats } from '@/hooks/useEcosystemStats';

/** The pipeline regenerates nightly; anything older than ~30h means a missed run. */
export const STALE_THRESHOLD_MS = 30 * 60 * 60 * 1000;

/**
 * Relative age from an ISO timestamp to now. Pure for unit testing.
 * Returns null when the timestamp is missing or unparseable.
 */
export function formatDataAge(lastUpdated: string, now: number): string | null {
  const updated = new Date(lastUpdated).getTime();
  if (Number.isNaN(updated)) return null;
  const minutes = Math.max(0, Math.floor((now - updated) / 60000));
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}

export function isStale(lastUpdated: string, now: number): boolean {
  const updated = new Date(lastUpdated).getTime();
  if (Number.isNaN(updated)) return false;
  return now - updated > STALE_THRESHOLD_MS;
}

/**
 * Footer freshness line: "Data updated <relative time>" from stats.json's
 * overview.lastUpdated (already fetched via the shared ecosystem-stats cache).
 * Turns amber with a staleness warning when the nightly pipeline stalls.
 */
const DataFreshness: React.FC = () => {
  const { data } = useEcosystemStats();
  const lastUpdated = data?.overview.lastUpdated;
  if (!lastUpdated) return null;

  const now = Date.now();
  const age = formatDataAge(lastUpdated, now);
  if (!age) return null;
  const stale = isStale(lastUpdated, now);

  return (
    <p
      className={`inline-flex items-center text-sm ${
        stale ? 'text-amber-400 dark:text-amber-300' : 'text-gray-400 dark:text-gray-500'
      }`}
    >
      {stale && <AlertTriangle className='w-4 h-4 mr-1.5' aria-hidden='true' />}
      <span>Data updated {age}</span>
      {stale && <span className='ml-1'>(data may be stale)</span>}
    </p>
  );
};

export default DataFreshness;

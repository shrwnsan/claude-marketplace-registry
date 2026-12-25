import React from 'react';
import { ShieldCheck, ShieldAlert } from 'lucide-react';

export type MarketplaceQuality = 'verified' | 'unverified' | 'retired';

interface QualityBadgeProps {
  quality: MarketplaceQuality;
  className?: string;
}

const QUALITY_META: Record<
  MarketplaceQuality,
  { label: string; title: string; pill: string; icon: React.FC<{ className?: string }> }
> = {
  verified: {
    label: 'Verified',
    title:
      'A validated .claude-plugin/marketplace.json was found and this repository scores as a genuine marketplace.',
    pill: 'bg-success-50 text-success-700 border-success-200 dark:bg-success-900/30 dark:text-success-300 dark:border-success-800',
    icon: ShieldCheck,
  },
  unverified: {
    label: 'Unverified',
    title:
      'No validated marketplace.json — likely discovered by scan, not indexed as a marketplace.',
    pill: 'bg-gray-100 text-gray-600 border-gray-200 dark:bg-gray-750 dark:text-gray-400 dark:border-gray-700',
    icon: ShieldAlert,
  },
  retired: {
    label: 'Retired',
    title: 'No longer present in the latest catalog snapshot.',
    pill: 'bg-red-50 text-red-600 border-red-200 dark:bg-red-900/30 dark:text-red-300 dark:border-red-800',
    icon: ShieldAlert,
  },
};

/**
 * Verification pill for marketplace cards and detail pages. Colors encode
 * cataloging confidence: green = verified (validated manifest), gray =
 * unverified (scan-discovered, nothing confirms it), red = retired.
 */
const QualityBadge: React.FC<QualityBadgeProps> = ({ quality, className = '' }) => {
  const meta = QUALITY_META[quality];
  const Icon = meta.icon;
  return (
    <span
      title={meta.title}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${meta.pill} ${className}`}
    >
      <Icon className='w-3.5 h-3.5' aria-hidden='true' />
      {meta.label}
    </span>
  );
};

export default QualityBadge;

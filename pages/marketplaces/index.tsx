import React, { useEffect, useMemo, useState } from 'react';
import Head from 'next/head';
import MainLayout from '@/components/layout/MainLayout';
import SearchBar from '@/components/Search/SearchBar';
import { useRealMarketplaceData } from '@/hooks/useRealMarketplaceData';
import LoadingState from '@/components/ui/LoadingState';
import SortSelect from '@/components/ui/SortSelect';
import ValidatedManifestBadge from '@/components/ui/ValidatedManifestBadge';
import SecurityAuditBadge from '@/components/ui/SecurityAuditBadge';
import QualityBadge from '@/components/ui/QualityBadge';
import { Check, Star, ChevronRight, Filter, Grid, List, X } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/router';
import {
  MARKETPLACE_CATEGORIES,
  marketplaceMatchesCategory,
  countByCategory,
} from '@/utils/categories';
import { pickQueryParams } from '@/utils/url-query';

const MarketplacesPage: React.FC = () => {
  const router = useRouter();
  const [searchQuery, setSearchQuery] = useState('');

  // Deep-link support: /marketplaces?q=term seeds the search
  useEffect(() => {
    const q = router.query.q;
    if (typeof q === 'string' && q) {
      setSearchQuery(q);
    }
  }, [router.query.q]);
  const [selectedTopic, setSelectedTopic] = useState('All');
  const [validatedOnly, setValidatedOnly] = useState(false);
  // Rung 1 of the quality rollout: nothing is hidden by default. "Hide
  // unverified" is opt-in filtering for visitors who want the clean view.
  // Promotion to default-filtering (rungs 2-3) is gated on the rollout
  // metrics in scripts/quality-rollout-report.ts — see docs/plans/prd-006.
  const [hideUnverified, setHideUnverified] = useState(false);
  const [sortBy, setSortBy] = useState<'stars' | 'name' | 'updated'>('stars');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [visibleCount, setVisibleCount] = useState(12);

  // Selections persist in the URL (shareable, survives back/forward).
  const updateQuery = React.useCallback(
    (patch: Record<string, string>) => {
      const query = pickQueryParams(router.query, patch, ['q', 'sort', 'topic', 'hide']);
      router.replace({ pathname: '/marketplaces', query }, undefined, { shallow: true });
    },
    [router]
  );

  useEffect(() => {
    const s = router.query.sort;
    if (s === 'stars' || s === 'name' || s === 'updated') setSortBy(s);
  }, [router.query.sort]);

  // Deep-link support: /marketplaces?validated=1 (back/forward safe)
  useEffect(() => {
    setValidatedOnly(router.query.validated === '1');
  }, [router.query.validated]);

  const { data: marketplaceData, loading, error } = useRealMarketplaceData();
  const marketplaces = marketplaceData?.marketplaces || [];

  // All entries are listed and counted by default; the opt-in filter drops
  // unverified entries only when the visitor asks for the clean view.
  // Records without a quality field (data generated before the field
  // existed) count as verified.
  const listedMarketplaces = useMemo(
    () =>
      marketplaces.filter(
        (m: { quality?: string }) => !hideUnverified || (m.quality ?? 'verified') !== 'unverified'
      ),
    [marketplaces, hideUnverified]
  );

  const verifiedCount = useMemo(
    () =>
      marketplaces.filter((m: { quality?: string }) => (m.quality ?? 'verified') === 'verified')
        .length,
    [marketplaces]
  );

  // Deep-link support: /marketplaces?hide=1 (back/forward safe)
  useEffect(() => {
    setHideUnverified(router.query.hide === '1');
  }, [router.query.hide]);

  // Curated functional categories, counted from real data (raw GitHub topics
  // like "claude-code" are too generic to be useful filters).
  const categoryCounts = useMemo(() => countByCategory(listedMarketplaces), [listedMarketplaces]);

  // A raw GitHub topic arriving via ?topic= (chart deep links) — not one of
  // the curated categories but still a valid filter.
  const activeRawTopic =
    selectedTopic !== 'All' && !MARKETPLACE_CATEGORIES.some((c) => c.id === selectedTopic)
      ? selectedTopic
      : null;

  // Deep-link support: /marketplaces?topic= accepts curated category ids and
  // raw GitHub topics alike.
  useEffect(() => {
    const t = router.query.topic;
    if (typeof t !== 'string' || !t) return;
    const validCategory = MARKETPLACE_CATEGORIES.some((c) => c.id === t);
    const validRawTopic = marketplaces.some((m: { topics?: string[] }) =>
      marketplaceMatchesCategory(m, t)
    );
    if (validCategory || validRawTopic) setSelectedTopic(t);
  }, [router.query.topic, marketplaces]);

  // Filter and sort marketplaces
  const filteredAndSortedMarketplaces = useMemo(() => {
    const filtered = listedMarketplaces.filter((marketplace) => {
      const matchesSearch =
        searchQuery === '' ||
        marketplace.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        marketplace.description.toLowerCase().includes(searchQuery.toLowerCase());

      const matchesValidated = !validatedOnly || !!marketplace.hasManifest;

      return (
        matchesSearch && matchesValidated && marketplaceMatchesCategory(marketplace, selectedTopic)
      );
    });

    // Sort marketplaces
    filtered.sort((a, b) => {
      switch (sortBy) {
        case 'stars':
          return (b.stars || 0) - (a.stars || 0);
        case 'name':
          return a.name.localeCompare(b.name);
        case 'updated':
          return (
            new Date((b as { updatedAt?: string }).updatedAt || 0).getTime() -
            new Date((a as { updatedAt?: string }).updatedAt || 0).getTime()
          );
        default:
          return 0;
      }
    });

    return filtered;
  }, [listedMarketplaces, searchQuery, selectedTopic, validatedOnly, sortBy]);

  // Pagination
  const visibleMarketplaces = filteredAndSortedMarketplaces.slice(0, visibleCount);

  const handleSearch = (query: string) => {
    setSearchQuery(query);
    setVisibleCount(12);
    updateQuery({ q: query });
  };

  const handleTopicChange = (topic: string) => {
    setSelectedTopic(topic);
    setVisibleCount(12);
    updateQuery({ topic: topic === 'All' ? '' : topic });
  };

  const handleValidatedChange = (checked: boolean) => {
    setValidatedOnly(checked);
    setVisibleCount(12);
    updateQuery({ validated: checked ? '1' : '' });
  };

  const handleHideUnverifiedChange = (checked: boolean) => {
    setHideUnverified(checked);
    setVisibleCount(12);
    updateQuery({ hide: checked ? '1' : '' });
  };

  const handleSortChange = (sort: 'stars' | 'name' | 'updated') => {
    setSortBy(sort);
    setVisibleCount(12);
    updateQuery({ sort: sort === 'stars' ? '' : sort });
  };

  // Rendered in EVERY return path (loading/error included): the static export
  // bakes the prerender-time head, and prerender sees the loading state.
  const pageHead = (
    <Head>
      <title>All Marketplaces - Claude Marketplace Registry</title>
      <meta
        name='description'
        content='Browse all Claude Code marketplaces from across GitHub. Discover new plugins and tools for your development workflow.'
      />
      <link
        rel='canonical'
        href='https://shrwnsan.github.io/claude-marketplace-registry/marketplaces'
      />
      <meta property='og:type' content='website' />
      <meta
        property='og:url'
        content='https://shrwnsan.github.io/claude-marketplace-registry/marketplaces'
      />
      <meta property='og:title' content='All Marketplaces - Claude Marketplace Registry' />
      <meta
        property='og:description'
        content='Browse all Claude Code marketplaces from across GitHub. Discover new plugins and tools for your development workflow.'
      />
      <meta name='viewport' content='width=device-width, initial-scale=1' />
      <link rel='icon' href={`${process.env.NEXT_PUBLIC_BASE_PATH || ''}/favicon.ico`} />
    </Head>
  );

  if (loading) {
    return (
      <>
        {pageHead}
        <MainLayout>
          <div className='min-h-screen bg-gray-50 dark:bg-gray-900'>
            <div className='max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12'>
              <LoadingState variant='skeleton' className='max-w-4xl' />
            </div>
          </div>
        </MainLayout>
      </>
    );
  }

  if (error) {
    return (
      <>
        {pageHead}
        <MainLayout>
          <div className='min-h-screen bg-gray-50 dark:bg-gray-900'>
            <div className='max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12'>
              <div className='text-center'>
                <h1 className='text-2xl font-bold text-red-600 mb-4'>Error Loading Marketplaces</h1>
                <p className='text-gray-600 dark:text-gray-400'>{error}</p>
              </div>
            </div>
          </div>
        </MainLayout>
      </>
    );
  }

  return (
    <>
      {pageHead}

      <MainLayout>
        <div className='min-h-screen bg-gray-50 dark:bg-gray-900'>
          {/* Header Section */}
          <section className='bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700'>
            <div className='max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12'>
              <div className='text-center mb-8'>
                <h1 className='text-3xl sm:text-4xl lg:text-5xl font-bold text-gray-900 dark:text-gray-100 mb-4'>
                  All Marketplaces
                </h1>
                <p className='text-lg text-gray-600 dark:text-gray-400 mb-8'>
                  Discover {filteredAndSortedMarketplaces.length} Claude Code marketplaces from
                  across GitHub
                  {verifiedCount !== filteredAndSortedMarketplaces.length && (
                    <span className='block text-base mt-1'>
                      {verifiedCount} verified as marketplaces
                    </span>
                  )}
                </p>

                {/* Search Bar */}
                <div className='max-w-2xl mx-auto mb-8'>
                  <SearchBar
                    onSearch={handleSearch}
                    placeholder='Search marketplaces…'
                    ariaLabel='Search marketplaces'
                    showTrending={false}
                    className='w-full'
                  />
                </div>
              </div>

              {/* Category Filter — curated buckets + raw deep-link topic */}
              <div className='flex flex-wrap gap-2'>
                <button
                  onClick={() => handleTopicChange('All')}
                  className={`px-4 h-9 inline-flex items-center rounded-lg font-mono text-sm transition-all duration-200 ${
                    selectedTopic === 'All'
                      ? 'bg-primary-600 text-white shadow-md hover:bg-primary-700'
                      : 'bg-gray-100 dark:bg-gray-750 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                  }`}
                >
                  All
                </button>
                {MARKETPLACE_CATEGORIES.map((category) => (
                  <button
                    key={category.id}
                    onClick={() => handleTopicChange(category.id)}
                    className={`px-4 h-9 inline-flex items-center rounded-lg font-mono text-sm transition-all duration-200 ${
                      selectedTopic === category.id
                        ? 'bg-primary-600 text-white shadow-md hover:bg-primary-700'
                        : 'bg-gray-100 dark:bg-gray-750 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
                    }`}
                    aria-label={`${category.label} (${categoryCounts[category.id] || 0} marketplaces)`}
                  >
                    {category.label}
                    <span
                      className={`ml-1.5 text-xs ${
                        selectedTopic === category.id
                          ? 'text-primary-100'
                          : 'text-gray-400 dark:text-gray-500'
                      }`}
                    >
                      {categoryCounts[category.id] || 0}
                    </span>
                  </button>
                ))}
                {activeRawTopic && (
                  <button
                    onClick={() => handleTopicChange('All')}
                    className='px-4 h-9 inline-flex items-center rounded-lg font-mono text-sm bg-primary-600 text-white shadow-md hover:bg-primary-700 transition-all duration-200 inline-flex items-center gap-1'
                    aria-label={`Clear topic filter "${activeRawTopic}"`}
                  >
                    #{activeRawTopic}
                    <X className='w-3.5 h-3.5' aria-hidden='true' />
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* Results Section */}
          <section className='max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8'>
            {/* Results header — count left, sort + view right: the controls
                sit next to the list they govern */}
            <div className='mb-6 flex flex-wrap items-center justify-between gap-3'>
              <p className='text-gray-600 dark:text-gray-400'>
                Showing {visibleMarketplaces.length} of {filteredAndSortedMarketplaces.length}{' '}
                marketplaces
                {searchQuery && ` matching “${searchQuery}”`}
                {activeRawTopic
                  ? ` tagged “${activeRawTopic}”`
                  : selectedTopic !== 'All' &&
                      MARKETPLACE_CATEGORIES.find((c) => c.id === selectedTopic)
                    ? ` in ${
                        MARKETPLACE_CATEGORIES.find(
                          (c) => c.id === selectedTopic
                        )?.label.toLowerCase() ?? ''
                      }`
                    : ''}
                {validatedOnly && ' with validated marketplace.json'}
              </p>

              {/* Filter, Sort and View Controls — pinned right; wraps as a
                  unit below the count line when they can't fit one line (mobile) */}
              <div className='flex flex-wrap items-center gap-x-3 gap-y-2 ml-auto lg:flex-nowrap lg:flex-shrink-0 lg:h-9'>
                <label className='group flex items-center gap-2 text-sm font-medium text-gray-700 dark:text-gray-300 whitespace-nowrap cursor-pointer select-none'>
                  <input
                    id='marketplace-validated-filter'
                    type='checkbox'
                    checked={validatedOnly}
                    onChange={(e) => handleValidatedChange(e.target.checked)}
                    className='peer sr-only'
                  />
                  <span
                    aria-hidden='true'
                    className='flex items-center justify-center w-[18px] h-[18px] rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-transparent transition-colors group-hover:border-gray-400 dark:group-hover:border-gray-500 peer-checked:bg-primary-600 peer-checked:border-primary-600 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-primary-500 peer-focus-visible:ring-offset-2 dark:peer-focus-visible:ring-offset-gray-900'
                  >
                    <Check className='w-3 h-3' strokeWidth={3} />
                  </span>
                  Validated marketplace.json
                </label>

                <label className='group flex items-center gap-2 text-sm font-medium text-gray-700 dark:text-gray-300 whitespace-nowrap cursor-pointer select-none'>
                  <input
                    id='marketplace-unverified-filter'
                    type='checkbox'
                    checked={hideUnverified}
                    onChange={(e) => handleHideUnverifiedChange(e.target.checked)}
                    className='peer sr-only'
                  />
                  <span
                    aria-hidden='true'
                    className='flex items-center justify-center w-[18px] h-[18px] rounded border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-800 text-transparent transition-colors group-hover:border-gray-400 dark:group-hover:border-gray-500 peer-checked:bg-primary-600 peer-checked:border-primary-600 peer-checked:text-white peer-focus-visible:ring-2 peer-focus-visible:ring-primary-500 peer-focus-visible:ring-offset-2 dark:peer-focus-visible:ring-offset-gray-900'
                  >
                    <Check className='w-3 h-3' strokeWidth={3} />
                  </span>
                  Hide unverified
                </label>

                <SortSelect
                  id='marketplace-sort'
                  label='Sort by:'
                  value={sortBy}
                  onChange={(v) => handleSortChange(v as 'stars' | 'name' | 'updated')}
                  options={[
                    { value: 'stars', label: 'Stars' },
                    { value: 'name', label: 'Name' },
                    { value: 'updated', label: 'Updated' },
                  ]}
                />

                <div className='h-6 w-px bg-gray-200 dark:bg-gray-700' aria-hidden='true' />

                <div className='flex items-center gap-1 h-9 bg-gray-100 dark:bg-gray-750 rounded-lg p-1 px-1'>
                  <button
                    onClick={() => setViewMode('grid')}
                    className={`h-7 w-7 inline-flex items-center justify-center rounded ${viewMode === 'grid' ? 'bg-white dark:bg-gray-600 shadow-sm' : ''}`}
                    aria-label='Grid view'
                    aria-pressed={viewMode === 'grid'}
                  >
                    <Grid className='w-4 h-4' />
                  </button>
                  <button
                    onClick={() => setViewMode('list')}
                    className={`h-7 w-7 inline-flex items-center justify-center rounded ${viewMode === 'list' ? 'bg-white dark:bg-gray-600 shadow-sm' : ''}`}
                    aria-label='List view'
                    aria-pressed={viewMode === 'list'}
                  >
                    <List className='w-4 h-4' />
                  </button>
                </div>
              </div>
            </div>

            {/* Marketplaces Grid/List */}
            {visibleMarketplaces.length > 0 ? (
              <div
                className={
                  viewMode === 'grid'
                    ? 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6'
                    : 'space-y-4'
                }
              >
                {visibleMarketplaces.map((marketplace) => (
                  <div
                    key={marketplace.id}
                    className={
                      viewMode === 'grid'
                        ? 'card-interactive group relative h-full flex flex-col'
                        : 'card relative flex items-center gap-4'
                    }
                  >
                    {viewMode === 'grid' ? (
                      // Grid View
                      <>
                        <div className='flex items-start justify-between mb-4'>
                          <div className='flex-1 min-w-0'>
                            <h3 className='text-lg font-semibold text-gray-900 dark:text-gray-100 mb-2 group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors truncate'>
                              <Link
                                href={`/marketplaces/${marketplace.id}`}
                                className='card-link-stretch hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-gray-900 rounded'
                                aria-label={`View details for ${marketplace.name}`}
                              >
                                {marketplace.name}
                              </Link>
                            </h3>
                            <p className='text-sm text-gray-600 dark:text-gray-300 line-clamp-3 leading-relaxed'>
                              {marketplace.description}
                            </p>
                          </div>
                          {marketplace.quality && marketplace.quality !== 'verified' && (
                            <div className='flex-shrink-0 ml-2'>
                              <QualityBadge quality={marketplace.quality} />
                            </div>
                          )}
                          {marketplace.hasManifest && (
                            <div className='flex-shrink-0 ml-2'>
                              <ValidatedManifestBadge />
                            </div>
                          )}
                          {marketplace.securityAudit && (
                            <div className='flex-shrink-0 ml-2'>
                              <SecurityAuditBadge audit={marketplace.securityAudit} />
                            </div>
                          )}
                        </div>

                        <div className='flex items-center justify-between text-sm text-gray-500 dark:text-gray-400 mb-4'>
                          <div className='flex items-center space-x-4'>
                            <div className='flex items-center space-x-1 group'>
                              <Star className='w-4 h-4 group-hover:fill-current group-hover:text-yellow-500 transition-colors' />
                              <span className='font-medium'>
                                {marketplace.stars.toLocaleString()}
                              </span>
                            </div>
                            <span className='badge badge-secondary text-xs'>
                              {(Array.isArray(marketplace.topics) && marketplace.topics[0]) || ''}
                            </span>
                            {marketplace.plugins !== undefined && (
                              <span className='text-xs'>{marketplace.plugins} plugins</span>
                            )}
                          </div>
                        </div>

                        <div className='mt-auto pt-4 border-t border-gray-100 dark:border-gray-700 flex justify-end'>
                          <Link
                            href={`/marketplaces/${marketplace.id}`}
                            className='cta group/cta relative'
                            aria-label={`View details for ${marketplace.name}`}
                          >
                            view details
                            <ChevronRight className='cta-arrow w-4 h-4' />
                          </Link>
                        </div>
                      </>
                    ) : (
                      // List View
                      <>
                        <div className='flex-1'>
                          <div className='flex items-center gap-3 mb-2'>
                            <h3 className='text-lg font-semibold text-gray-900 dark:text-gray-100'>
                              <Link
                                href={`/marketplaces/${marketplace.id}`}
                                className='card-link-stretch hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-gray-900 rounded'
                                aria-label={`View details for ${marketplace.name}`}
                              >
                                {marketplace.name}
                              </Link>
                            </h3>
                            {marketplace.quality && marketplace.quality !== 'verified' && (
                              <QualityBadge quality={marketplace.quality} />
                            )}
                            {marketplace.hasManifest && <ValidatedManifestBadge />}
                            {marketplace.securityAudit && (
                              <SecurityAuditBadge audit={marketplace.securityAudit} />
                            )}
                            <span className='badge badge-secondary text-xs'>
                              {(Array.isArray(marketplace.topics) && marketplace.topics[0]) || ''}
                            </span>
                          </div>
                          <p className='text-gray-600 dark:text-gray-300 mb-3 line-clamp-2'>
                            {marketplace.description}
                          </p>
                          <div className='flex items-center gap-4 text-sm text-gray-500 dark:text-gray-400'>
                            <div className='flex items-center space-x-1'>
                              <Star className='w-4 h-4' />
                              <span>{marketplace.stars.toLocaleString()}</span>
                            </div>
                            {marketplace.plugins !== undefined && (
                              <span>{marketplace.plugins} plugins</span>
                            )}
                          </div>
                        </div>
                        <Link
                          href={`/marketplaces/${marketplace.id}`}
                          className='cta group/cta relative flex-shrink-0'
                          aria-label={`View details for ${marketplace.name}`}
                        >
                          view details
                          <ChevronRight className='cta-arrow w-4 h-4' />
                        </Link>
                      </>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className='text-center py-16'>
                <div className='text-gray-400 dark:text-gray-500 mb-6'>
                  <Filter className='w-16 h-16 mx-auto' />
                </div>
                <h3 className='text-xl font-semibold text-gray-900 dark:text-gray-100 mb-3'>
                  No marketplaces found
                </h3>
                <p className='text-gray-600 dark:text-gray-400 mb-8 max-w-md mx-auto'>
                  {searchQuery || selectedTopic !== 'All' || validatedOnly
                    ? `No marketplaces found matching your criteria. Try different filters or search terms.`
                    : 'No marketplaces available at the moment.'}
                </p>
                {(searchQuery || selectedTopic !== 'All' || validatedOnly) && (
                  <button
                    onClick={() => {
                      setSearchQuery('');
                      setSelectedTopic('All');
                      setValidatedOnly(false);
                      setHideUnverified(false);
                      updateQuery({ q: '', topic: '', validated: '', hide: '' });
                    }}
                    className='btn btn-primary'
                    aria-label='Clear all filters'
                  >
                    Clear filters
                  </button>
                )}
              </div>
            )}

            {/* Load more */}
            {visibleMarketplaces.length < filteredAndSortedMarketplaces.length && (
              <div className='flex flex-col items-center gap-3 mt-12'>
                <p className='text-sm text-gray-500 dark:text-gray-400'>
                  Showing {visibleMarketplaces.length} of {filteredAndSortedMarketplaces.length}
                </p>
                <button
                  onClick={() => setVisibleCount((c) => c + 12)}
                  className='btn btn-secondary px-6 py-2.5'
                  aria-label={`Load 12 more marketplaces (${filteredAndSortedMarketplaces.length - visibleMarketplaces.length} remaining)`}
                >
                  Load 12 more
                </button>
              </div>
            )}
          </section>
        </div>
      </MainLayout>
    </>
  );
};

export default MarketplacesPage;

import React, { useEffect, useMemo, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import MainLayout from '@/components/layout/MainLayout';
import SearchBar from '@/components/Search/SearchBar';
import PluginCard from '@/components/Marketplace/PluginCard';
import { usePluginData } from '@/hooks/usePluginData';
import LoadingState from '@/components/ui/LoadingState';
import SortSelect from '@/components/ui/SortSelect';
import { Zap, Package, ArrowUp, ChevronRight, Grid, List } from 'lucide-react';
import { pickQueryParams } from '@/utils/url-query';
import { buildModsJsonLd, MODS_META, ModSummary, SITE_URL } from '@/utils/mods-aeo';
import { safeJsonLd } from '@/utils/seo';
import fs from 'fs';
import path from 'path';

/**
 * Build-time mod summaries for SEO/AEO: the static HTML carries the real
 * ItemList JSON-LD and header counts (crawlers and answer engines don't run
 * the client-side data fetch), while the live listing still renders from the
 * plugin index hook as everywhere else on the site.
 */
export async function getStaticProps() {
  let modsSummary: ModSummary[] = [];
  try {
    const raw = fs.readFileSync(
      path.join(process.cwd(), 'data', 'generated', 'plugins.json'),
      'utf-8'
    );
    const index = JSON.parse(raw) as Array<{
      id: string;
      name: string;
      description?: string;
      modsCount?: number;
      marketplaceName?: string;
    }>;
    modsSummary = index
      .filter((p) => (p.modsCount ?? 0) > 0)
      .map((p) => ({
        id: p.id,
        name: p.name,
        description: p.description || '',
        modsCount: p.modsCount ?? 0,
        marketplaceName: p.marketplaceName || '',
      }));
  } catch {
    // No generated data (fresh checkout) — empty ItemList, page still valid.
  }
  return { props: { modsSummary } };
}

/**
 * The mods surface is days old — the "new" pill self-expires instead of
 * lingering as a stale badge on a mature section (deploys are daily, so the
 * static HTML drops it on the first build past this date).
 */
const MODS_NEW_UNTIL = '2026-11-15';
const isModsSectionNew = () => Date.now() < new Date(`${MODS_NEW_UNTIL}T23:59:59Z`).getTime();

/** How many more mods the Load-more button reveals per click. */
const LOAD_CHUNK = 24;

interface ModsPageProps {
  modsSummary: ModSummary[];
}

/**
 * Mods landing — a pre-filtered view over the plugin index (modsCount > 0)
 * following the same page pattern as /plugins and /marketplaces. Mods are a
 * pattern, not a category: they ship inside plugins and install the same way,
 * so the page is a standard listing, not a custom explainer.
 */
const ModsPage: React.FC<ModsPageProps> = ({ modsSummary }) => {
  const router = useRouter();
  const [searchQuery, setSearchQuery] = useState('');

  // Deep-link support: /mods?q=term seeds the search
  useEffect(() => {
    const q = router.query.q;
    if (typeof q === 'string' && q) {
      setSearchQuery(q);
    }
  }, [router.query.q]);
  const [sortBy, setSortBy] = useState<'stars' | 'name'>('stars');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [visibleCount, setVisibleCount] = useState(12);
  const [showBackToTop, setShowBackToTop] = useState(false);

  // Selections persist in the URL (shareable, survives back/forward).
  const updateQuery = React.useCallback(
    (patch: Record<string, string>) => {
      const query = pickQueryParams(router.query, patch, ['q', 'sort']);
      router.replace({ pathname: '/mods', query }, undefined, { shallow: true });
    },
    [router]
  );

  useEffect(() => {
    const s = router.query.sort;
    if (s === 'stars' || s === 'name') setSortBy(s);
  }, [router.query.sort]);

  const { plugins, loading, error } = usePluginData();

  const mods = useMemo(() => plugins.filter((p) => (p.modsCount ?? 0) > 0), [plugins]);
  const marketplacesWithMods = useMemo(
    () => new Set(mods.map((p) => p.marketplaceId).filter(Boolean)).size,
    [mods]
  );

  // Static HTML carries the build-time counts (crawlers don't run the client
  // fetch); once client data lands these reflect the same live index anyway.
  const buildMarketplaces = useMemo(
    () => new Set(modsSummary.map((m) => m.marketplaceName).filter(Boolean)).size,
    [modsSummary]
  );
  const headerMods = mods.length || modsSummary.length;
  const headerMarketplaces = marketplacesWithMods || buildMarketplaces;

  const filteredAndSortedMods = useMemo(() => {
    const filtered = mods.filter((plugin) => {
      const q = searchQuery.toLowerCase();
      return (
        q === '' ||
        plugin.name.toLowerCase().includes(q) ||
        plugin.description.toLowerCase().includes(q) ||
        plugin.author.toLowerCase().includes(q) ||
        plugin.marketplaceName.toLowerCase().includes(q)
      );
    });

    filtered.sort((a, b) => {
      switch (sortBy) {
        case 'stars':
          return (b.stars || 0) - (a.stars || 0) || a.name.localeCompare(b.name);
        case 'name':
          return a.name.localeCompare(b.name);
        default:
          return 0;
      }
    });

    return filtered;
  }, [mods, searchQuery, sortBy]);

  const visibleMods = filteredAndSortedMods.slice(0, visibleCount);
  const hasMore = visibleMods.length < filteredAndSortedMods.length;

  const handleSearch = (query: string) => {
    setSearchQuery(query);
    setVisibleCount(12);
    updateQuery({ q: query });
  };

  const handleSortChange = (sort: 'stars' | 'name') => {
    setSortBy(sort);
    setVisibleCount(12);
    updateQuery({ sort: sort === 'stars' ? '' : sort });
  };

  // Back-to-top visibility
  useEffect(() => {
    const onScroll = () => setShowBackToTop(window.scrollY > 800);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Rendered in EVERY return path (including loading/error): the static
  // export bakes whatever head exists at prerender time, and prerender sees
  // the loading state — a head that only renders after the client fetch
  // would leave crawlers and social scrapers with the _document shell.
  const pageHead = (
    <Head>
      <title>{MODS_META.title}</title>
      <meta name='description' content={MODS_META.description} />
      {/* Page-level canonical + social cards: _document.tsx only covers the
          homepage, so without these every deep link dilutes to `/`. SITE_URL
          already contains the GitHub Pages repo path — do not append BASE_PATH. */}
      <link rel='canonical' href={`${SITE_URL}/mods`} />
      <meta property='og:type' content='website' />
      <meta property='og:url' content={`${SITE_URL}/mods`} />
      <meta property='og:title' content={MODS_META.title} />
      <meta property='og:description' content={MODS_META.description} />
      <meta property='og:image' content={`${SITE_URL}/og-image.png`} />
      <meta
        property='og:image:alt'
        content='Claude Marketplace Registry — Claude Code mods directory'
      />
      <meta property='twitter:card' content='summary_large_image' />
      <meta property='twitter:url' content={`${SITE_URL}/mods`} />
      <meta property='twitter:title' content={MODS_META.title} />
      <meta property='twitter:description' content={MODS_META.description} />
      {/* Structured data for answer engines and rich results — the FAQ
          carries the extractable answers, the ItemList is baked at export
          time from the scan data. */}
      <script
        type='application/ld+json'
        dangerouslySetInnerHTML={{ __html: safeJsonLd(buildModsJsonLd(modsSummary)) }}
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
                <h1 className='text-2xl font-bold text-red-600 mb-4'>Error Loading Mods</h1>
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
          {/* Header Section — same pattern as /plugins and /marketplaces */}
          <section className='bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700'>
            <div className='max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12'>
              <div className='text-center mb-8'>
                <h1 className='text-3xl sm:text-4xl lg:text-5xl font-bold text-gray-900 dark:text-gray-100 mb-4'>
                  Claude Code Mods
                  {isModsSectionNew() && (
                    <span
                      className='ml-3 inline-flex translate-y-[-0.15em] items-center gap-1 rounded-full border border-primary-500/40 bg-primary-500/10 px-2.5 py-1 align-middle text-[11px] sm:text-xs font-mono font-semibold uppercase tracking-[0.2em] text-primary-600 dark:text-primary-400'
                      title='Mods shipped via Claude Code plugins — surfaced here as of October 2026'
                    >
                      <Zap className='w-3 h-3' aria-hidden='true' />
                      new
                    </span>
                  )}
                </h1>
                <p className='text-lg text-gray-600 dark:text-gray-400 mb-8'>
                  {headerMods.toLocaleString()} mods across {headerMarketplaces.toLocaleString()}{' '}
                  marketplaces
                </p>

                <div className='max-w-2xl mx-auto mb-8'>
                  <SearchBar
                    onSearch={handleSearch}
                    placeholder='Search mods…'
                    ariaLabel='Search mods'
                    showTrending={false}
                    className='w-full'
                  />
                </div>
              </div>
            </div>
          </section>

          {/* Results Section */}
          <section className='max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8'>
            {/* Results header — count left, sort + view right */}
            <div className='mb-6 flex flex-wrap items-center justify-between gap-3'>
              <p className='text-gray-600 dark:text-gray-400'>
                Showing {visibleMods.length} of {filteredAndSortedMods.length} mods
                {searchQuery && ` matching "${searchQuery}"`}
              </p>
              <div className='flex items-center gap-3 flex-nowrap flex-shrink-0'>
                <SortSelect
                  id='mod-sort'
                  label='Sort by:'
                  value={sortBy}
                  onChange={(v) => handleSortChange(v as 'stars' | 'name')}
                  options={[
                    { value: 'stars', label: 'Parent stars' },
                    { value: 'name', label: 'Name' },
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

            {visibleMods.length > 0 ? (
              <div
                className={
                  viewMode === 'grid'
                    ? 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6'
                    : 'space-y-4'
                }
              >
                {visibleMods.map((plugin) => (
                  <div key={plugin.id}>
                    {viewMode === 'grid' ? (
                      <PluginCard plugin={plugin} />
                    ) : (
                      <div className='card relative flex items-center gap-4'>
                        <div className='flex-1'>
                          <div className='flex items-center gap-3 mb-2'>
                            <h3 className='text-lg font-semibold text-gray-900 dark:text-gray-100'>
                              <Link
                                href={`/plugins/${plugin.id}`}
                                className='card-link-stretch hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-gray-900 rounded'
                                aria-label={`View details for ${plugin.name}`}
                              >
                                {plugin.name}
                              </Link>
                            </h3>
                            <span className='badge badge-secondary text-xs'>
                              {plugin.marketplaceName}
                            </span>
                          </div>
                          <p className='text-gray-600 dark:text-gray-300 mb-3 line-clamp-2'>
                            {plugin.description}
                          </p>
                          <div className='flex items-center gap-4 text-sm text-gray-500 dark:text-gray-400'>
                            <span>by {plugin.author}</span>
                            <span>•</span>
                            <span className='flex items-center gap-1 text-primary-600 dark:text-primary-400'>
                              <Zap className='w-4 h-4' aria-hidden='true' />
                              {plugin.modsCount} mod{plugin.modsCount === 1 ? '' : 's'}
                            </span>
                            {plugin.version && <span className='text-xs'>v{plugin.version}</span>}
                          </div>
                        </div>
                        <Link
                          href={`/plugins/${plugin.id}`}
                          className='cta group/cta relative flex-shrink-0'
                          aria-label={`View details for ${plugin.name}`}
                        >
                          view details
                          <ChevronRight className='cta-arrow w-4 h-4' />
                        </Link>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <div className='text-center py-16'>
                <div className='text-gray-400 dark:text-gray-500 mb-6'>
                  {mods.length === 0 ? (
                    <Zap className='w-16 h-16 mx-auto' />
                  ) : (
                    <Package className='w-16 h-16 mx-auto' />
                  )}
                </div>
                {mods.length === 0 ? (
                  <>
                    <h2 className='text-xl font-semibold text-gray-900 dark:text-gray-100 mb-3'>
                      No mods indexed yet
                    </h2>
                    <p className='text-gray-600 dark:text-gray-400 max-w-md mx-auto mb-8'>
                      The scanner stamps mod counts on every nightly scan and this directory
                      refreshes automatically — check back after the next data update.
                    </p>
                    <Link href='/plugins' className='btn btn-secondary px-6 py-2.5'>
                      Browse all plugins
                    </Link>
                  </>
                ) : (
                  <>
                    <h2 className='text-xl font-semibold text-gray-900 dark:text-gray-100 mb-3'>
                      No mods found
                    </h2>
                    <p className='text-gray-600 dark:text-gray-400 mb-8'>
                      No mods found matching your search. Try different keywords.
                    </p>
                    <button
                      onClick={() => handleSearch('')}
                      className='btn btn-primary'
                      aria-label='Clear search'
                    >
                      Clear search
                    </button>
                  </>
                )}
              </div>
            )}

            {/* Load more — manual pacing keeps the button reachable */}
            {hasMore && (
              <div className='flex flex-col items-center gap-3 mt-12'>
                <p className='text-sm text-gray-500 dark:text-gray-400 whitespace-nowrap'>
                  Showing {visibleMods.length} of {filteredAndSortedMods.length}
                </p>
                <button
                  onClick={() => setVisibleCount((c) => c + LOAD_CHUNK)}
                  className='btn btn-secondary px-6 py-2.5'
                  aria-label={`Load ${LOAD_CHUNK} more mods (${filteredAndSortedMods.length - visibleMods.length} remaining)`}
                >
                  Load {LOAD_CHUNK} more
                </button>
              </div>
            )}
          </section>

          {/* Back to top */}
          <button
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            className={`fixed bottom-6 right-6 z-40 btn-ghost bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 shadow-medium rounded-full p-3 transition-all duration-300 ${
              showBackToTop
                ? 'opacity-100 translate-y-0'
                : 'opacity-0 translate-y-4 pointer-events-none'
            }`}
            aria-label='Back to top'
            tabIndex={showBackToTop ? 0 : -1}
          >
            <ArrowUp className='w-5 h-5' />
          </button>
        </div>
      </MainLayout>
    </>
  );
};

export default ModsPage;

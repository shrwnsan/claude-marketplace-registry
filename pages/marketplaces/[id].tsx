import React, { useMemo, useState } from 'react';
import Head from 'next/head';
import Link from 'next/link';
import { useRouter } from 'next/router';
import MainLayout from '@/components/layout/MainLayout';
import SearchBar from '@/components/Search/SearchBar';
import PluginCard from '@/components/Marketplace/PluginCard';
import { useRealMarketplaceData } from '@/hooks/useRealMarketplaceData';
import { usePluginShard } from '@/hooks/usePluginShard';
import ValidatedManifestBadge from '@/components/ui/ValidatedManifestBadge';
import SecurityAuditBadge from '@/components/ui/SecurityAuditBadge';
import QualityBadge from '@/components/ui/QualityBadge';
import {
  Star,
  Github,
  Store,
  Package,
  ArrowLeft,
  ChevronRight,
  Grid,
  List,
  Zap,
  GitFork,
  Clock,
} from 'lucide-react';
import { formatRelativeAge, pathBasename } from '@/utils/format';
import { displayText } from '@/utils/display-values';
import { buildBreadcrumbJsonLd, buildWebPageJsonLd, safeJsonLd } from '@/utils/seo';

// GitHub Linguist colors for the languages that actually occur in the
// catalog; anything unmapped falls back to neutral gray.
const LANGUAGE_DOT_COLORS: Record<string, string> = {
  Python: '#3572A5',
  JavaScript: '#f1e05a',
  TypeScript: '#3178c6',
  Shell: '#89e051',
  HTML: '#e34c26',
  Go: '#00ADD8',
  Rust: '#dea584',
  Java: '#b07219',
  Swift: '#F05138',
  'C++': '#f34b7d',
  'C#': '#178600',
  CSS: '#563d7c',
  'Jupyter Notebook': '#DA5B0B',
  PowerShell: '#012456',
  SCSS: '#c6538c',
  Perl: '#0298c3',
  TeX: '#3D6117',
  C: '#555555',
  Gleam: '#ffaff3',
  Astro: '#ff5a03',
  Svelte: '#ff3e00',
  Markdown: '#083fa1',
  Typst: '#231815',
  PHP: '#4F5D95',
};
const LANGUAGE_DOT_FALLBACK = '#9ca3af';

import fs from 'fs';
import path from 'path';

// Generate one static page per marketplace at build time (static export has
// no server-side fallback — without this every /marketplaces/<id> URL 404s).
export async function getStaticPaths() {
  const ids: string[] = [];
  try {
    const raw = fs.readFileSync(
      path.join(process.cwd(), 'public', 'data', 'marketplaces.json'),
      'utf-8'
    );
    const entries = JSON.parse(raw);
    if (Array.isArray(entries)) {
      for (const entry of entries) {
        if (entry?.id !== undefined) ids.push(String(entry.id));
      }
    }
  } catch {
    /* no data at build time */
  }
  return {
    paths: ids.map((id) => ({ params: { id } })),
    fallback: false,
  };
}

export async function getStaticProps({ params }: { params: { id: string } }) {
  let summary: { name?: string; description?: string } = {};
  try {
    const raw = fs.readFileSync(
      path.join(process.cwd(), 'public', 'data', 'marketplaces.json'),
      'utf-8'
    );
    const entries = JSON.parse(raw) as Array<{
      id?: string | number;
      name?: string;
      description?: string;
    }>;
    const entry = entries.find((e) => String(e.id) === params.id);
    if (entry) {
      summary = { name: entry.name, description: entry.description };
    }
  } catch {
    /* no data at build time — page still renders from the client index */
  }
  return { props: { id: params.id, ...summary } };
}

interface MarketplaceDetailPageProps {
  id: string;
  name?: string;
  description?: string;
}

const MarketplaceDetailPage: React.FC<MarketplaceDetailPageProps> = ({
  id: buildId,
  name: buildName,
  description: buildDescription,
}) => {
  const router = useRouter();
  const { id: rawId } = router.query;
  // Static-export direct loads can carry a .html suffix (e.g. /plugins/x.html)
  const id = (Array.isArray(rawId) ? rawId[0] : rawId)?.replace(/\.html$/, '');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [showAllSkills, setShowAllSkills] = useState(false);

  const { data: marketplaceData, loading: marketplaceLoading } = useRealMarketplaceData();
  // Full plugin records come from this marketplace's shard — no need to
  // download the whole cross-marketplace index to render one marketplace.
  const {
    plugins: marketplacePlugins,
    loading: shardLoading,
    error: shardError,
  } = usePluginShard(id || undefined);

  const marketplace = useMemo(() => {
    if (!id || !marketplaceData?.marketplaces) return null;
    return marketplaceData.marketplaces.find((m: any) => String(m.id) === String(id)) || null;
  }, [id, marketplaceData]);

  const filteredPlugins = useMemo(() => {
    const q = searchQuery.toLowerCase();
    const filtered = marketplacePlugins.filter(
      (p) =>
        q === '' ||
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        (p.skills || []).some((skill) => skill.toLowerCase().includes(q))
    );
    return [...filtered].sort((a, b) => a.name.localeCompare(b.name));
  }, [marketplacePlugins, searchQuery]);

  const topics: string[] = Array.isArray(marketplace?.topics) ? marketplace.topics : [];

  // Skills inventory — real counts from the catalog. A flat distribution
  // (every skill carried by one plugin) renders as chips; shared skills get
  // share bars worth comparing.
  const skillStats = React.useMemo(() => {
    const counts = new Map<string, number>();
    for (const plugin of marketplacePlugins) {
      for (const skill of plugin.skills || []) {
        counts.set(skill, (counts.get(skill) || 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [marketplacePlugins]);
  const maxSkillCount = skillStats.length > 0 ? skillStats[0][1] : 0;
  const skillsCap = maxSkillCount <= 1 ? 24 : 12;
  const visibleSkills = showAllSkills ? skillStats : skillStats.slice(0, skillsCap);
  const pluginsWithoutSkills = marketplacePlugins.filter((p) => !(p.skills || []).length).length;

  // SEO surface — build-time truth first, the live record wins once loaded.
  // Rendered in EVERY return path: the static export bakes the prerender-time
  // head, and prerender sees the loading state.
  const seoId = id || buildId;
  const seoName = marketplace?.name || buildName || 'Claude Code Marketplace';
  const seoDescription =
    (marketplace?.description || buildDescription || '').slice(0, 155) ||
    `${seoName} — a Claude Code marketplace discovered by the Claude Marketplace Registry.`;
  // Body display values — same precedence as the SEO surface: the live record
  // wins once loaded, the build-time record prerenders the header card so
  // non-JS crawlers see real content. Client-only data (stats line, skills
  // inventory, plugin grid) stays gated on its data and is simply absent
  // from the prerendered HTML — no numbers are fabricated.
  const displayName = seoName;
  const displayDescription = displayText(
    marketplace?.description,
    buildDescription,
    `${displayName} — a Claude Code marketplace discovered by the Claude Marketplace Registry.`
  );
  const pageHead = (
    <Head>
      <title>{`${seoName} — Claude Code Marketplace`}</title>
      <meta name='description' content={seoDescription} />
      <link
        rel='canonical'
        href={`https://shrwnsan.github.io/claude-marketplace-registry/marketplaces/${seoId ?? ''}`}
      />
      <meta property='og:type' content='website' />
      <meta
        property='og:url'
        content={`https://shrwnsan.github.io/claude-marketplace-registry/marketplaces/${seoId ?? ''}`}
      />
      <meta property='og:title' content={`${seoName} — Claude Code Marketplace`} />
      <meta property='og:description' content={seoDescription} />
      <script
        type='application/ld+json'
        dangerouslySetInnerHTML={{
          __html: safeJsonLd({
            '@context': 'https://schema.org',
            '@graph': [
              buildWebPageJsonLd({
                name: `${seoName} — Claude Code Marketplace`,
                description: seoDescription,
                path: `/marketplaces/${seoId ?? ''}`,
              }),
              buildBreadcrumbJsonLd([
                { name: 'Home', path: '/' },
                { name: 'Marketplaces', path: '/marketplaces' },
                { name: seoName, path: `/marketplaces/${seoId ?? ''}` },
              ]),
            ],
          }),
        }}
      />
      <meta name='viewport' content='width=device-width, initial-scale=1' />
      <link rel='icon' href={`${process.env.NEXT_PUBLIC_BASE_PATH || ''}/favicon.ico`} />
    </Head>
  );

  // Definite not-found only: the client catalog and shard have both settled,
  // the marketplace is absent, and the build-time record has nothing to show
  // either. While loading — and always at prerender, where buildName exists —
  // the main body renders below with whatever truth is available so far.
  if (!marketplace && !buildName && !marketplaceLoading && !shardLoading) {
    return (
      <>
        {pageHead}
        <MainLayout>
          <div className='min-h-screen bg-gray-50 dark:bg-gray-900'>
            <div className='container-detail py-20 text-center'>
              <Store className='w-16 h-16 mx-auto text-gray-300 dark:text-gray-600 mb-4' />
              <h1 className='text-2xl font-bold text-gray-900 dark:text-gray-100 mb-3'>
                Marketplace not found
              </h1>
              <p className='text-gray-600 dark:text-gray-400 mb-8'>
                This marketplace may no longer be indexed.
              </p>
              <Link href='/marketplaces' className='btn btn-primary'>
                Browse all marketplaces
              </Link>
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
          <div className='container-detail py-8'>
            <Link
              href='/marketplaces'
              className='inline-flex items-center text-sm text-gray-500 dark:text-gray-400 hover:text-primary-600 dark:hover:text-primary-400 mb-6 group'
            >
              <ArrowLeft className='w-4 h-4 mr-1 transform transition-transform group-hover:-translate-x-1' />
              Back to marketplaces
            </Link>

            {/* Marketplace header */}
            <div className='card p-6 sm:p-8 mb-8'>
              <div className='flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4'>
                <div className='flex-1 min-w-0'>
                  <h1 className='text-2xl sm:text-3xl font-bold text-gray-900 dark:text-gray-100 mb-2 flex flex-wrap items-center gap-x-2.5 gap-y-1'>
                    {displayName}
                    {marketplace?.quality && <QualityBadge quality={marketplace.quality} />}
                    {marketplace?.hasManifest && (
                      <ValidatedManifestBadge className='w-6 h-6 text-success-500' />
                    )}
                    {marketplace?.securityAudit && (
                      <SecurityAuditBadge audit={marketplace.securityAudit} className='w-6 h-6' />
                    )}
                  </h1>
                  <p className='text-gray-600 dark:text-gray-300 mb-4'>{displayDescription}</p>
                  {/* Repo stats row — client-gated: every field comes from
                      the loaded record, and zeros would be fabricated. */}
                  {marketplace && (
                    <div className='flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-gray-500 dark:text-gray-400'>
                      <span className='flex items-center gap-1' title='Stars'>
                        <Star className='w-4 h-4 text-yellow-500' aria-hidden='true' />
                        {(marketplace.stars || 0).toLocaleString()}
                      </span>
                      {marketplace.forks ? (
                        <span className='flex items-center gap-1' title='Forks'>
                          <GitFork className='w-4 h-4' aria-hidden='true' />
                          {marketplace.forks.toLocaleString()}
                        </span>
                      ) : null}
                      {marketplace.language && marketplace.language !== 'Unknown' && (
                        <span
                          className='flex items-center gap-1.5'
                          title={`Language: ${marketplace.language}`}
                        >
                          <span
                            aria-hidden='true'
                            className='w-2.5 h-2.5 rounded-full flex-shrink-0'
                            style={{
                              backgroundColor:
                                LANGUAGE_DOT_COLORS[marketplace.language] ?? LANGUAGE_DOT_FALLBACK,
                            }}
                          />
                          {marketplace.language}
                        </span>
                      )}
                      {marketplace.updatedAt && (
                        <span className='flex items-center gap-1' title={marketplace.updatedAt}>
                          <Clock className='w-4 h-4' aria-hidden='true' />
                          updated {formatRelativeAge(marketplace.updatedAt)}
                        </span>
                      )}
                      {marketplace.hasManifest && (
                        <span className='badge badge-secondary text-xs'>marketplace.json ✓</span>
                      )}
                      {marketplace.securityAudit && (
                        <span
                          className='badge badge-secondary text-xs'
                          title='Gen/Socket/Snyk via skills.sh — indicative, not a guarantee'
                        >
                          skills.sh audit: {marketplace.securityAudit.risk} (
                          {marketplace.securityAudit.auditedSkills}/
                          {marketplace.securityAudit.totalSkills} skills)
                        </span>
                      )}
                    </div>
                  )}
                  {topics.length > 0 && (
                    <div className='flex flex-wrap gap-1.5 mt-3'>
                      {topics.slice(0, 6).map((topic) => (
                        <Link
                          key={topic}
                          href={`/marketplaces?topic=${encodeURIComponent(topic)}`}
                          className='badge badge-secondary text-xs hover:border-primary-300 dark:hover:border-primary-600 hover:text-primary-700 dark:hover:text-primary-300 transition-all'
                          aria-label={`Browse marketplaces tagged ${topic}`}
                        >
                          {topic}
                        </Link>
                      ))}
                    </div>
                  )}
                </div>
                {marketplace?.url && (
                  <a
                    href={marketplace.url}
                    target='_blank'
                    rel='noopener noreferrer'
                    className='btn-ghost p-2.5 self-start rounded-lg border border-gray-200 dark:border-gray-700'
                    title={`${marketplace.name} on GitHub`}
                    aria-label='View repository on GitHub (opens in new tab)'
                  >
                    <Github className='w-5 h-5' />
                  </a>
                )}
              </div>

              {/* Plugin count stats — one tight, left-aligned line.
                  Client-gated: the numbers need the loaded record, and the
                  prerendered page must not fabricate zeros. */}
              {marketplace && (
                <div className='mt-5 pt-5 border-t border-gray-100 dark:border-gray-700 flex flex-wrap items-baseline gap-x-6 gap-y-2'>
                  <div
                    className='flex items-baseline gap-1.5'
                    title='Plugins discovered in this marketplace manifest'
                  >
                    <span className='text-2xl font-bold font-mono tabular-nums text-gray-900 dark:text-gray-100'>
                      {marketplacePlugins.length}
                    </span>
                    <span className='text-xs text-gray-500 dark:text-gray-400'>
                      Plugins indexed
                    </span>
                  </div>
                  <div className='flex items-baseline gap-1.5' title='Distinct plugin authors'>
                    <span className='text-2xl font-bold font-mono tabular-nums text-gray-900 dark:text-gray-100'>
                      {new Set(marketplacePlugins.map((p) => p.author)).size}
                    </span>
                    <span className='text-xs text-gray-500 dark:text-gray-400'>Authors</span>
                  </div>
                  <div
                    className='flex items-baseline gap-1.5'
                    title='Distinct skills carried by the indexed plugins'
                  >
                    <span className='text-2xl font-bold font-mono tabular-nums text-gray-900 dark:text-gray-100'>
                      {new Set(marketplacePlugins.flatMap((p) => p.skills || [])).size}
                    </span>
                    <span className='text-xs text-gray-500 dark:text-gray-400'>Skills</span>
                  </div>
                  {marketplacePlugins.some((p) => (p.modsCount ?? 0) > 0) && (
                    <div className='flex items-baseline gap-1.5 text-primary-600 dark:text-primary-400'>
                      <span className='text-2xl font-bold font-mono tabular-nums flex items-center gap-1'>
                        <Zap className='w-5 h-5' aria-hidden='true' />
                        {marketplacePlugins.reduce((sum, p) => sum + (p.modsCount ?? 0), 0)}
                      </span>
                      <span className='text-xs'>Mods shipped</span>
                    </div>
                  )}
                </div>
              )}

              {/* Skills inventory — chips when the distribution is flat
                  (bars would compare nothing), share bars when skills are
                  actually shared across plugins */}
              {skillStats.length > 0 && (
                <div className='mt-5 pt-5 border-t border-gray-100 dark:border-gray-700'>
                  <p className='eyebrow'>ls skills/ ({skillStats.length})</p>
                  {maxSkillCount <= 1 ? (
                    <div className='mt-3 flex flex-wrap gap-1.5'>
                      {visibleSkills.map(([skill]) => (
                        <span
                          key={skill}
                          className='badge badge-secondary font-mono text-xs'
                          title={skill}
                        >
                          {pathBasename(skill)}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <div className='mt-3 space-y-2'>
                      {visibleSkills.map(([skill, count]) => (
                        <div key={skill} className='flex items-center gap-3'>
                          <span
                            className='w-36 sm:w-48 truncate font-mono text-xs text-gray-500 dark:text-gray-400'
                            title={skill}
                          >
                            {pathBasename(skill)}
                          </span>
                          <div className='flex-1 h-2 bg-gray-200 dark:bg-gray-750 rounded-full overflow-hidden'>
                            <div
                              className='h-full bg-primary-500 rounded-full'
                              style={{
                                width: `${Math.round((count / marketplacePlugins.length) * 100)}%`,
                              }}
                              role='img'
                              aria-label={`${pathBasename(skill)}: carried by ${count} of ${marketplacePlugins.length} plugins`}
                            />
                          </div>
                          <span className='w-14 text-right font-mono text-xs tabular-nums text-gray-500 dark:text-gray-400'>
                            {count}/{marketplacePlugins.length}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  {skillStats.length > skillsCap && (
                    <button
                      onClick={() => setShowAllSkills((s) => !s)}
                      className='mt-3 font-mono text-xs text-primary-600 dark:text-primary-400 hover:text-primary-700 dark:hover:text-primary-300 transition-colors rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500'
                      aria-expanded={showAllSkills}
                    >
                      {showAllSkills ? 'show less' : `show all ${skillStats.length} skills`}
                    </button>
                  )}
                  <p className='text-xs text-gray-400 dark:text-gray-500 mt-2'>
                    {skillStats.length} distinct skill
                    {skillStats.length === 1 ? '' : 's'} across {marketplacePlugins.length} plugin
                    {marketplacePlugins.length === 1 ? '' : 's'}
                    {pluginsWithoutSkills > 0
                      ? `; ${pluginsWithoutSkills} ${
                          pluginsWithoutSkills === 1 ? 'plugin carries' : 'plugins carry'
                        } none`
                      : ''}
                    .
                  </p>
                </div>
              )}
            </div>

            {/* Plugins */}
            <section>
              <div className='flex flex-col sm:flex-row sm:items-center sm:justify-between mb-6 gap-4'>
                <h2 className='text-xl font-bold text-gray-900 dark:text-gray-100 flex items-center'>
                  <Package className='w-5 h-5 mr-2 text-primary-500' />
                  Plugins{shardLoading ? '' : ` (${filteredPlugins.length})`}
                </h2>
                <div className='flex items-center gap-3'>
                  <div className='max-w-sm w-full'>
                    <SearchBar onSearch={setSearchQuery} className='w-full' />
                  </div>
                  <div className='flex items-center gap-1 bg-gray-100 dark:bg-gray-750 rounded-lg p-1 flex-shrink-0'>
                    <button
                      onClick={() => setViewMode('grid')}
                      className={`p-2 rounded ${viewMode === 'grid' ? 'bg-white dark:bg-gray-600 shadow-sm' : ''}`}
                      aria-label='Grid view'
                      aria-pressed={viewMode === 'grid'}
                    >
                      <Grid className='w-4 h-4' />
                    </button>
                    <button
                      onClick={() => setViewMode('list')}
                      className={`p-2 rounded ${viewMode === 'list' ? 'bg-white dark:bg-gray-600 shadow-sm' : ''}`}
                      aria-label='List view'
                      aria-pressed={viewMode === 'list'}
                    >
                      <List className='w-4 h-4' />
                    </button>
                  </div>
                </div>
              </div>

              {/* Client-gated: until the shard settles, render neither the
                  grid nor an empty-state — an exported "no plugins" claim
                  or a zero count would be fabricated data. */}
              {shardError ? (
                <p className='text-center text-gray-500 dark:text-gray-400 py-10'>
                  Plugin data temporarily unavailable — please refresh.
                </p>
              ) : filteredPlugins.length > 0 ? (
                <div
                  className={
                    viewMode === 'grid'
                      ? 'grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5'
                      : 'space-y-3'
                  }
                >
                  {filteredPlugins.map((plugin) =>
                    viewMode === 'grid' ? (
                      <PluginCard key={plugin.id} plugin={plugin} className='h-full' />
                    ) : (
                      <div key={plugin.id} className='card relative flex items-center gap-4'>
                        <div className='flex-1 min-w-0'>
                          <div className='flex items-center gap-3 mb-1'>
                            <h3 className='text-base font-semibold text-gray-900 dark:text-gray-100 truncate'>
                              <Link
                                href={`/plugins/${plugin.id}`}
                                className='card-link-stretch hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-gray-900 rounded'
                                aria-label={`View details for ${plugin.name}`}
                              >
                                {plugin.name}
                              </Link>
                            </h3>
                            {plugin.version && (
                              <span className='text-xs font-mono text-gray-400 dark:text-gray-500 flex-shrink-0'>
                                v{plugin.version}
                              </span>
                            )}
                          </div>
                          <p className='text-sm text-gray-600 dark:text-gray-300 line-clamp-1'>
                            {plugin.description}
                          </p>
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
                    )
                  )}
                </div>
              ) : !shardLoading ? (
                <p className='text-center text-gray-500 dark:text-gray-400 py-10'>
                  {marketplacePlugins.length === 0 ? (
                    marketplace?.quality === 'unverified' ? (
                      <>
                        <span className='block text-lg font-semibold text-gray-700 dark:text-gray-300 mb-2'>
                          Not indexed yet
                        </span>
                        This repository was discovered by scan but not indexed as a marketplace — no
                        validated marketplace.json was found, so there is no plugin list to show.
                      </>
                    ) : (
                      'No plugins discovered in this marketplace yet.'
                    )
                  ) : (
                    'No plugins match your search.'
                  )}
                </p>
              ) : null}
            </section>
          </div>
        </div>
      </MainLayout>
    </>
  );
};

export default MarketplaceDetailPage;

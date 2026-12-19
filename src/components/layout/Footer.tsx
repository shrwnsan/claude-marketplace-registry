import React from 'react';
import Link from 'next/link';
import { Github, ExternalLink, Heart } from 'lucide-react';
import { useEcosystemStats, shouldShowModsNav } from '@/hooks/useEcosystemStats';
import DataFreshness from '@/components/layout/DataFreshness';

interface FooterProps {
  className?: string;
}

const REPO_URL = 'https://github.com/shrwnsan/claude-marketplace-registry';
const API_DOCS_URL = 'https://shrwnsan.github.io/claude-marketplace-registry/docs/api';

const Footer: React.FC<FooterProps> = ({ className = '' }) => {
  const currentYear = new Date().getFullYear();
  const { data: stats } = useEcosystemStats();

  const footerLinks = {
    explore: [
      { name: 'Marketplaces', href: '/marketplaces' },
      { name: 'Plugins', href: '/plugins' },
      ...(shouldShowModsNav(stats?.overview.totalMods) ? [{ name: 'Mods', href: '/mods' }] : []),
      { name: 'Statistics', href: '/stats' },
    ],
    resources: [
      { name: 'Documentation', href: '/docs' },
      { name: 'API Reference', href: '/docs/api' },
    ],
  };

  const socialLinks = [{ name: 'GitHub', href: REPO_URL, icon: Github }];

  return (
    <footer className={`bg-gray-900 dark:bg-gray-950 text-white ${className}`} role='contentinfo'>
      <div className='max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-12 sm:py-16'>
        <div className='grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-8 sm:gap-12'>
          {/* Brand section */}
          <div className='sm:col-span-2'>
            <div className='flex items-center space-x-2.5 mb-6'>
              <div className='w-9 h-9 bg-gray-100 rounded-md flex items-center justify-center'>
                <span className='font-mono font-bold text-lg leading-none text-primary-400'>
                  &gt;_
                </span>
              </div>
              <span className='font-mono font-bold text-lg'>
                claude-marketplace<span className='text-primary-400'>/registry</span>
              </span>
            </div>
            <p className='text-gray-300 dark:text-gray-400 mb-6 max-w-md leading-relaxed'>
              An automated, open-source aggregator that discovers and curates Claude Code
              marketplaces and plugins from across GitHub. Enhance your development workflow with
              the best tools.
            </p>
            <nav aria-label='Social media links'>
              <div className='flex space-x-4'>
                {socialLinks.map((social) => {
                  const Icon = social.icon;
                  return (
                    <a
                      key={social.name}
                      href={social.href}
                      target='_blank'
                      rel='noopener noreferrer'
                      className='text-gray-400 dark:text-gray-500 hover:text-primary-400 dark:hover:text-primary-300 transition-colors p-2 rounded-lg hover:bg-gray-800 dark:hover:bg-gray-800 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 focus:ring-offset-gray-900 group'
                      aria-label={`View the project on ${social.name} (opens in new tab)`}
                    >
                      <Icon className='w-5 h-5 transform group-hover:scale-110 transition-transform' />
                    </a>
                  );
                })}
              </div>
            </nav>
          </div>

          {/* Links sections */}
          <div>
            <h3 className='font-semibold text-white mb-4 text-lg'>Explore</h3>
            <ul className='space-y-3' role='list'>
              {footerLinks.explore.map((link) => (
                <li key={link.name}>
                  <Link
                    href={link.href}
                    className='inline-block py-1 text-gray-300 dark:text-gray-400 hover:text-primary-400 dark:hover:text-primary-300 transition-colors focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 focus:ring-offset-gray-900 rounded'
                  >
                    {link.name}
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div>
            <h3 className='font-semibold text-white mb-4 text-lg'>Resources</h3>
            <ul className='space-y-3' role='list'>
              {footerLinks.resources.map((link) => (
                <li key={link.name}>
                  <Link
                    href={link.href}
                    className='inline-block py-1 text-gray-300 dark:text-gray-400 hover:text-primary-400 dark:hover:text-primary-300 transition-colors focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 focus:ring-offset-gray-900 rounded'
                  >
                    {link.name}
                  </Link>
                </li>
              ))}
              <li>
                <a
                  href={REPO_URL}
                  target='_blank'
                  rel='noopener noreferrer'
                  className='inline-flex items-center py-1 text-gray-300 dark:text-gray-400 hover:text-primary-400 dark:hover:text-primary-300 transition-colors focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 focus:ring-offset-gray-900 rounded'
                >
                  GitHub
                  <ExternalLink className='w-3 h-3 ml-1' />
                </a>
              </li>
              <li>
                <a
                  href={API_DOCS_URL}
                  className='inline-flex items-center py-1 text-gray-300 dark:text-gray-400 hover:text-primary-400 dark:hover:text-primary-300 transition-colors focus:outline-none focus:ring-2 focus:ring-primary-500 focus:ring-offset-2 focus:ring-offset-gray-900 rounded'
                >
                  JSON Data API
                  <ExternalLink className='w-3 h-3 ml-1' />
                </a>
              </li>
            </ul>
          </div>
        </div>

        {/* Bottom section */}
        <div className='border-t border-gray-800 dark:border-gray-700 mt-12 pt-8 flex flex-col md:flex-row justify-between items-center gap-4'>
          <p className='text-gray-400 text-sm text-center md:text-left'>
            © {currentYear} Claude Marketplace Registry. Released under the MIT License.
          </p>
          <div className='flex flex-col items-center gap-2 text-sm text-gray-400 whitespace-nowrap md:items-end'>
            <DataFreshness />
            <div className='flex items-center'>
              <span>Made with</span>
              <Heart className='w-4 h-4 mx-1 text-red-500 animate-pulse' aria-hidden='true' />
              <span>by the community</span>
            </div>
          </div>
        </div>

        {/* Accessibility statement */}
        <div className='mt-8 pt-8 border-t border-gray-800 dark:border-gray-700 text-center'>
          <p className='text-xs text-gray-400'>
            This website is committed to digital accessibility and WCAG 2.1 AA compliance.
          </p>
        </div>
      </div>
    </footer>
  );
};

export default Footer;

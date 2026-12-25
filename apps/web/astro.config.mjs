import { defineConfig } from 'astro/config';
import preloadScripts from './preload-scripts.mjs';

// Preview builds: Cloudflare Pages builds of any branch other than the production branch
// (PRODUCTION_BRANCH, default "main") are kept out of search engines. SITE_NOINDEX=1 forces the
// same for any other build.
const PROD_BRANCH = process.env.PRODUCTION_BRANCH || 'main';
if (process.env.CF_PAGES === '1' && process.env.CF_PAGES_BRANCH && process.env.CF_PAGES_BRANCH !== PROD_BRANCH) {
  process.env.SITE_NOINDEX ||= '1';
  process.env.SITE_URL ||= process.env.CF_PAGES_URL;
}

// Static output for Cloudflare Pages. Route/destination pages are pre-rendered at build time.
export default defineConfig({
  site: process.env.SITE_URL || 'https://gracelinktravel.com',
  output: 'static',
  devToolbar: { enabled: false },
  trailingSlash: 'ignore',
  build: { inlineStylesheets: 'auto' },
  integrations: [preloadScripts()],
  vite: {
    server: {
      // local dev: forward /api to the API (npm run dev:api → :8787)
      proxy: { '/api': { target: process.env.API_DEV_URL || 'http://localhost:8787', changeOrigin: false } },
    },
  },
});

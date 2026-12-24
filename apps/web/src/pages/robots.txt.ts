import type { APIRoute } from 'astro';
import { SITE, NOINDEX_SITE } from '../lib/build-data';
export const GET: APIRoute = () => new Response(NOINDEX_SITE ? 'User-agent: *\nDisallow: /\n' : `User-agent: *\nDisallow: /admin/\nDisallow: /api/\nDisallow: /search/\nDisallow: /ar/search/\nDisallow: /partner-widget/\n\nSitemap: ${SITE}/sitemap.xml\n`, { headers: { 'content-type': 'text/plain' } });

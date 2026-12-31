// Writes real HTML for every page, so links preview, search engines read the
// content and visitors see it before the script arrives.
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const { pages, render } = await import(pathToFileURL(resolve('dist-server/server.js')));
const fonts = readdirSync('dist/assets').filter((f) => /^(anek-latin-latin-standard|geist-mono-latin-wght).*\.woff2$/.test(f));
if (fonts.length !== 2) throw new Error(`expected two fonts to preload, found ${fonts.length}`);
const shell = readFileSync('dist/index.html', 'utf8')
  .replace('<!--head-->', () => `${fonts.map((f) => `<link rel="preload" href="/assets/${f}" as="font" type="font/woff2" crossorigin />`).join('\n    ')}\n    <!--head-->`);
const host = process.env.SITE_URL ?? (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '');
const site = host.replace(/\/$/, '');
const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

for (const p of pages) {
  const tags = [
    p.description && `<meta name="description" content="${esc(p.description)}" />`,
    `<meta property="og:title" content="${esc(p.title)}" />`,
    p.description && `<meta property="og:description" content="${esc(p.description)}" />`,
    `<meta property="og:image" content="${site}/og.png" />`,
    p.out === '404.html' ? '<meta name="robots" content="noindex" />' : site && `<link rel="canonical" href="${site}${p.url}" /><meta property="og:url" content="${site}${p.url}" />`,
  ].filter(Boolean).join('\n    ');
  writeFileSync(`dist/${p.out}`, shell
    .replace(/<title>.*?<\/title>/, () => `<title>${esc(p.title)}</title>`)
    .replace('<!--head-->', () => tags)
    .replace('<!--app-->', () => render(p.url)));
}
// Files made in the terminal exist only in the browser, so their page starts empty.
writeFileSync('dist/file.html', shell.replace('<!--head-->', '<meta name="robots" content="noindex" />').replace('<!--app-->', ''));
if (site) {
  const urls = pages.filter((p) => p.out !== '404.html').map((p) => `<url><loc>${site}${p.url}</loc></url>`).join('');
  writeFileSync('dist/sitemap.xml', `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>\n`);
}
writeFileSync('dist/robots.txt', `User-agent: *\nAllow: /\n${site ? `Sitemap: ${site}/sitemap.xml\n` : ''}`);
rmSync('dist-server', { recursive: true });
console.log(`prerendered ${pages.length} pages${site ? ` for ${site}` : ' (set SITE_URL for canonical links and a sitemap)'}`);

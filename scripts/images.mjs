// Makes public/og.png and public/apple-touch-icon.png. Run by hand after a
// design change: node scripts/images.mjs
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const font = readFileSync('node_modules/@fontsource-variable/anek-latin/files/anek-latin-latin-standard-normal.woff2').toString('base64');
const icon = readFileSync('public/icon.svg', 'utf8');
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(`<style>
@font-face{font-family:A;src:url(data:font/woff2;base64,${font});font-weight:100 800;font-stretch:75% 125%}
body{margin:0;width:1200px;height:630px;box-sizing:border-box;padding:64px;background:#ffb61a;color:#14140f;font-family:A;display:flex;flex-direction:column;justify-content:space-between}
b{font-size:226px;font-weight:800;font-stretch:75%;letter-spacing:-.035em;line-height:.8;padding-top:20px}
p{margin:0;font-size:46px;line-height:1.2;font-weight:500;max-width:21em}
</style><b>Lakshay<br>Vardhan</b><p>Python backend developer. Try the live demo of a router that picks a bank for each UPI payment.</p>`);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: 'public/og.png' });
await page.setViewportSize({ width: 180, height: 180 });
await page.setContent(`<style>body{margin:0}svg{width:180px;height:180px;display:block}</style>${icon}`);
await page.screenshot({ path: 'public/apple-touch-icon.png' });
await browser.close();

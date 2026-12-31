import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Preview with the live site's security headers, so the tests run under them.
const live: { headers: { source: string; headers: { key: string; value: string }[] }[] } = JSON.parse(readFileSync('vercel.json', 'utf8'));
const headers = Object.fromEntries(live.headers[0].headers.map((h) => [h.key, h.value]));

export default defineConfig({ plugins: [react()], preview: { headers } });

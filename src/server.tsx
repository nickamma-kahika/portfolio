import { renderToString } from 'react-dom/server';
import { App } from './App';
import { files, person } from './content';
import { descriptions, pageHref, parseRoute, titleOf } from './routes';

// Used by scripts/prerender.mjs to write each page's HTML at build time.
export { person };
export const pages = [
  ...files.map((f) => ({ url: pageHref(f.id), out: f.id === 'home' ? 'index.html' : `${f.id}.html`, description: descriptions[f.id] })),
  { url: '/404', out: '404.html', description: '' },
].map((p) => ({ ...p, title: titleOf(parseRoute(p.url)) }));
export const render = (url: string) => renderToString(<App start={url} />);

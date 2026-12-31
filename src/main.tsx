import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/anek-latin/standard.css';
import '@fontsource-variable/geist-mono';
import './styles.css';
import { App } from './App';

// Links from before the site had real addresses: #/routing
if (location.hash.startsWith('#/')) history.replaceState(null, '', location.hash === '#/home' ? '/' : location.hash.slice(1));

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/app.css';
import { App } from './App';
import { isTauriRuntime } from './services/nativeBridge';

// Promote the non-blocking Korean font stylesheet from external JS instead of an inline `onload`
// attribute so the desktop CSP can enforce `script-src-attr 'none'`.
const fontLink = document.getElementById('noto-sans-kr-font') as HTMLLinkElement | null;
if (fontLink && fontLink.media !== 'all') {
  const applyFont = () => {
    fontLink.media = 'all';
  };
  if (fontLink.sheet) {
    applyFont();
  } else {
    fontLink.addEventListener('load', applyFont, { once: true });
    requestAnimationFrame(() => {
      if (fontLink.sheet) applyFont();
    });
  }
}

// The desktop window is an app, not a web page: keep the webview's Back / Reload / Print menu
// out of it. Text fields keep their native cut, copy and paste menu.
if (isTauriRuntime()) {
  document.addEventListener('contextmenu', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target?.closest('input, textarea, [contenteditable="true"]')) event.preventDefault();
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

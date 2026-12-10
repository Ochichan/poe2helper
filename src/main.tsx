import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/app.css';
import { readWorkspace } from './store/workspaceStorage';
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

// Suppress default webview context menu outside editable fields.
if (isTauriRuntime()) {
  document.addEventListener('contextmenu', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target?.closest('input, textarea, [contenteditable="true"]')) event.preventDefault();
  });
}

const root = createRoot(document.getElementById('root')!);
void readWorkspace().then(saved => {
  root.render(<StrictMode><App saved={saved} /></StrictMode>);
}).catch(() => {
  root.render(
    <main role="alert">
      <p>저장한 작업 공간을 열지 못했습니다. 기기 저장 공간과 브라우저 설정을 확인해 주세요.</p>
      <button onClick={() => window.location.reload()}>다시 열기</button>
    </main>,
  );
});

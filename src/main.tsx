import { Component, StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tokens.css';
import './styles/app.css';
import { isTemporarySession, startTemporarySession } from './services/appStorage';
import { archiveDamagedWorkspace, createWorkspaceIfMissing, DamagedWorkspace, MissingWorkspace, readWorkspace, recoveryForRenderFailure, type SavedWorkspace } from './store/workspaceStorage';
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
class WorkspaceBoundary extends Component<{ saved: SavedWorkspace }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed
      ? <WorkspaceRecovery error={recoveryForRenderFailure(this.props.saved)} />
      : <App saved={this.props.saved} />;
  }
}

function openApp(saved: SavedWorkspace) {
  root.render(<StrictMode>{isTemporarySession() ? <App saved={saved} /> : <WorkspaceBoundary saved={saved} />}</StrictMode>);
}

function WorkspaceRecovery({ error }: { error: unknown }) {
  const [message, setMessage] = useState('');
  const [archiving, setArchiving] = useState(false);
  const damaged = error instanceof DamagedWorkspace ? error : null;
  const missing = error instanceof MissingWorkspace;
  const restore = async () => {
    if (!damaged && !missing) return;
    setArchiving(true);
    try {
      if (damaged) await archiveDamagedWorkspace(damaged);
      else await createWorkspaceIfMissing();
      window.location.reload();
    } catch {
      setMessage('저장소에 쓸 수 없습니다. 설정을 확인하거나 임시 작업 공간을 열어 주세요.');
      setArchiving(false);
    }
  };
  const download = () => {
    if (!damaged) return;
    const url = URL.createObjectURL(new Blob([damaged.raw], { type: 'application/octet-stream' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'wraeclast-workspace-backup.txt';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  let reason = '저장한 작업 공간을 열지 못했습니다. 기기 저장 공간과 브라우저 설정을 확인해 주세요.';
  if (damaged) reason = '저장된 데이터로 작업 공간을 열지 못했습니다. 원본을 보관한 뒤 새로 시작할 수 있습니다.';
  if (missing) reason = '기기 데이터베이스에서 작업 공간을 찾지 못했습니다.';
  return (
    <main role="alert" className="panel panel-body">
      <p>{reason}</p>
      {message && <p>{message}</p>}
      <div>
        <button type="button" className="btn" onClick={() => window.location.reload()}>다시 열기</button>
        {damaged && <>
          <button type="button" className="btn" onClick={download}>원본 파일 저장</button>
          <button type="button" className="btn" disabled={archiving} onClick={() => void restore()}>원본 백업 후 새로 시작</button>
        </>}
        {missing && <button type="button" className="btn" disabled={archiving} onClick={() => void restore()}>빈 작업 공간 만들기</button>}
        <button type="button" className="btn" disabled={archiving} onClick={() => {
          startTemporarySession();
          openApp({});
        }}>임시 작업 공간 열기</button>
      </div>
    </main>
  );
}

void readWorkspace().then(openApp).catch(error => root.render(<WorkspaceRecovery error={error} />));

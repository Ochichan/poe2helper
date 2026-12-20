import { useEffect, useRef, useState } from 'react';
import '../views/build/buildTransfer.css';

export function ManualCopy({ text }: { text: string }) {
  const field = useRef<HTMLTextAreaElement>(null);
  return <>
    <p role="alert">복사하지 못했어요. 아래 내용을 전체 선택한 뒤 Ctrl+C 또는 ⌘C를 누르세요.</p>
    <textarea className="textarea mono" aria-label="직접 복사할 내용" readOnly ref={field} value={text} rows={4} />
    <button className="btn" type="button" onClick={() => { field.current?.focus(); field.current?.select(); }}>전체 선택</button>
  </>;
}

export function LinkCopyFallback() {
  const [text, setText] = useState('');
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const show = (event: Event) => setText((event as CustomEvent<string>).detail);
    window.addEventListener('wl:manual-copy', show);
    return () => window.removeEventListener('wl:manual-copy', show);
  }, []);
  useEffect(() => { if (text) ref.current?.showModal(); }, [text]);
  return text ? <dialog className="panel transfer-dialog" ref={ref} aria-label="공유 내용 직접 복사" onClose={() => setText('')}>
    <h2 className="panel-title">{text.startsWith('https://') ? '공개 링크 직접 복사' : '빌드 코드 직접 복사'}</h2>
    <ManualCopy text={text}/>
    <button className="btn" onClick={() => setText('')}>닫기</button>
  </dialog> : null;
}

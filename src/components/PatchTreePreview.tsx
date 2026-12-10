import { useRef, useState } from 'react';
import { BookOpen, ChevronDown, Expand, X } from 'lucide-react';
import { ascendancyPreviews, type AscendancyPreview } from '../data/ascendancyPreview';
import { existingAscendancyChanges, passiveChanges, patchNotesKo } from '../data/passivePatchPreview';
import { openAllowedExternalUrl } from '../services/aiBridge';
import { isTauriRuntime } from '../services/nativeBridge';
import './PatchTreePreview.css';

function EffectList({ entries }: { entries: ReadonlyArray<readonly [string, string]> }) {
  return (
    <dl className="preview-effects">
      {entries.map(([name, effect]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{effect}</dd>
        </div>
      ))}
    </dl>
  );
}

function AscendancyPlates({ entry }: { entry: AscendancyPreview }) {
  const { treeImages: images, nameKo: title } = entry;
  const [sheet, setSheet] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  if (!images.length) return null;
  const label = `${title} 공식 도판 ${sheet + 1} / ${images.length}`;
  const nodes = entry.nodes.filter((node) => node.sheet === sheet + 1);
  const pager = (label: string) => (
    <div className="preview-pager" role="group" aria-label={label}>
      {images.map((src, i) => (
        <button
          type="button"
          key={src}
          className="filter-chip"
          aria-pressed={sheet === i}
          aria-label={`도판 ${i + 1}`}
          onClick={() => setSheet(i)}
        >
          {i + 1}
        </button>
      ))}
    </div>
  );
  return (
    <section className="preview-spread" aria-label={title}>
      <div className="preview-art">
        <h3 className="preview-section-heading">
          공식 도판{' '}
          <span className="num">
            {sheet + 1} / {images.length}
          </span>
        </h3>
        <figure className="preview-plate">
          <button
            type="button"
            className="preview-zoom"
            aria-label={`${label} 확대`}
            onClick={() => dialog.current?.showModal()}
          >
            <img src={images[sheet]} alt={label} />
          </button>
          <figcaption>
            <button type="button" className="btn btn-sm" onClick={() => dialog.current?.showModal()}>
              <Expand size={14} /> 원본 크기
            </button>
            {pager('도판 선택')}
          </figcaption>
          <dialog ref={dialog} aria-label={label} className="preview-dialog">
            <header>
              <strong>{label}</strong>
              {pager('확대 도판 선택')}
              <button type="button" className="btn btn-sm" onClick={() => dialog.current?.close()}>
                <X size={15} /> 닫기
              </button>
            </header>
            <div key={sheet} className="preview-original" tabIndex={0} aria-label="원본 크기 도판 스크롤">
              <img src={images[sheet]} alt={label} />
            </div>
          </dialog>
        </figure>
      </div>
      <div className="preview-copy">
        <h4 className="preview-section-heading">
          도판 {sheet + 1}의 효과 요약 <span>{nodes.length}개</span>
        </h4>
        <div className="preview-node-list" key={sheet}>
          {nodes.map((node, index) => (
            <details className="preview-node" key={node.name} name="preview-node-effect" open={index === 0}>
              <summary>
                <span lang="en">{node.name}</span>
                <ChevronDown size={14} />
              </summary>
              <p>{node.effectKo}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

export function PatchTreePreview() {
  const [open, setOpen] = useState(false);
  const [linkError, setLinkError] = useState('');
  const openSource = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (!isTauriRuntime()) return;
    event.preventDefault();
    setLinkError('');
    void openAllowedExternalUrl(event.currentTarget.href).then((result) => {
      if (!result.ok) setLinkError(result.error ?? '원문을 열 수 없습니다.');
    });
  };
  const first = ascendancyPreviews.find((entry) => /master/i.test(entry.name)) ?? ascendancyPreviews[0];
  const [section, setSection] = useState(first.name);
  const entry = ascendancyPreviews.find((item) => item.name === section);
  return (
    <details className="panel patch-preview" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <BookOpen size={17} />
        <strong>1.0 패시브·전직 미리보기</strong>
        <span className="preview-readonly">열람 전용</span>
        <span className="preview-toggle">
          <ChevronDown size={14} />
          {open ? '접기' : '펼치기'}
        </span>
      </summary>
      {open && (
        <div className="preview-body">
          <div className="preview-controls">
            <label className="preview-picker">
              살펴볼 트리
              <select className="select" value={section} onChange={(e) => setSection(e.target.value)}>
                {(['Duelist', 'Shadow'] as const).map((cls) => (
                  <optgroup key={cls} label={cls === 'Duelist' ? '듀얼리스트' : '쉐도우'}>
                    {ascendancyPreviews
                      .filter((item) => item.className === cls)
                      .map((item) => (
                        <option key={item.name} value={item.name}>
                          {item.nameKo} · {item.name}
                        </option>
                      ))}
                  </optgroup>
                ))}
                <option value="passives">일반 패시브 변경</option>
                <option value="existing">기존 전직 변경</option>
              </select>
            </label>
            <p className="preview-note">빌드 배정과 DPS 계산에는 반영되지 않습니다.</p>
          </div>
          {entry ? (
            <AscendancyPlates key={entry.name} entry={entry} />
          ) : (
            <section className="preview-changes">
              <h3>{section === 'passives' ? '일반 패시브 변경' : '기존 전직별 주요 변경'}</h3>
              <EffectList entries={section === 'passives' ? passiveChanges : existingAscendancyChanges} />
            </section>
          )}
          <footer>
            <a href={patchNotesKo} target="_blank" rel="noreferrer" onClick={openSource}>
              한국어 공식 패치 노트 ↗
            </a>
            {entry && entry.sourceUrl !== patchNotesKo && (
              <a href={entry.sourceUrl} target="_blank" rel="noreferrer" onClick={openSource}>
                전직 공개 원문 ↗
              </a>
            )}
          </footer>
          {linkError && <p role="alert">{linkError}</p>}
        </div>
      )}
    </details>
  );
}

import { useState } from 'react';
import { openAllowedExternalUrl } from '../services/aiBridge';
import type { CommunityEntryRecord } from '../types/poe2';
import { parsePoe2RichText } from '../engine/buildCalcEngine';
import { activeGuideKey, guideInfo } from '../engine/guideRank';

function renderRichNote(text?: string) {
  if (!text) return null;
  return parsePoe2RichText(text).map((seg, i) => {
    if (seg.style === 'red') return <span key={i} style={{ color: '#f39595', fontWeight: 700 }}>{seg.text}</span>;
    if (seg.style === 'gold') return <span key={i} style={{ color: 'var(--gold-bright)', fontWeight: 700 }}>{seg.text}</span>;
    if (seg.style === 'bold') return <strong key={i} style={{ color: 'var(--text-primary)' }}>{seg.text}</strong>;
    return <span key={i}>{seg.text}</span>;
  });
}

interface Notes {
  text: string;
  done: string[];
}
const read = (key: string): Notes => {
  try {
    const n = JSON.parse(localStorage.getItem(key) ?? 'null');
    if (
      n &&
      typeof n.text === 'string' &&
      Array.isArray(n.done) &&
      n.done.every((v: unknown) => typeof v === 'string')
    )
      return n;
  } catch {
    /* Notes can also be used without persistent storage. */
  }
  return { text: '', done: [] };
};

export function GuideNotebook({
  entry,
  storageKey,
  level,
}: {
  entry: CommunityEntryRecord;
  storageKey: string;
  level: number;
}) {
  const { preset } = guideInfo(entry, 'easy');
  const [notes, setNotes] = useState(() => read(storageKey));
  const [message, setMessage] = useState('');
  const [followedId, setFollowedId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(activeGuideKey);
    } catch {
      return null;
    }
  });
  const isFollowing = Boolean(preset && followedId === preset.id);
  const link = entry.payload?.sourceUrl ?? entry.payload?.guideSourceUrl ?? preset?.guide.link;
  const update = (next: Notes) => {
    setNotes(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setMessage('기기 저장 완료');
    } catch {
      setMessage('저장 공간이 없어 이번 화면에서만 유지됩니다.');
    }
  };
  return (
    <section>
      <h4>
        {entry.authorName} · {entry.patch || '패치 미상'} · {entry.updatedAt?.slice(0, 10)}
      </h4>
      {typeof link === 'string' && /^https:\/\//i.test(link) ? (
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => void openAllowedExternalUrl(link)}
        >
          가이드 원문 열기
        </button>
      ) : (
        <p>{preset ? '내장 원문 · ' + preset.guide.name : '원문 주소 미등록'}</p>
      )}
      {preset && (
        <>
          <p>
            {preset.strengthsKo[0]} · 주의점 {preset.weaknessesKo[0]}
          </p>
          <div className="road-actions">
            <button
              type="button"
              className={`btn btn-sm ${isFollowing ? 'btn-primary' : ''}`}
              aria-pressed={isFollowing}
              onClick={() => {
                try {
                  localStorage.setItem(activeGuideKey, preset.id);
                  setFollowedId(preset.id);
                  setMessage('HUD의 액트·빌드 가이드에 연결했습니다.');
                } catch {
                  setMessage('기기 저장소를 확인하세요.');
                }
              }}
            >
              {isFollowing ? 'HUD 따라가기 연결됨' : 'HUD에서 이 가이드 따라가기'}
            </button>
            {isFollowing && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  try {
                    if (localStorage.getItem(activeGuideKey) === preset.id) localStorage.removeItem(activeGuideKey);
                    setFollowedId(null);
                    setMessage('이 가이드의 연결을 해제했습니다.');
                  } catch {
                    setMessage('기기 저장소를 확인하세요.');
                  }
                }}
              >
                연결 해제
              </button>
            )}
          </div>
          {preset.guide.level_intervals.map((s) => (
            <details key={s.id} open={s.min_level <= level && level <= s.max_level}>
              <summary>
                Lv.{s.min_level}–{s.max_level} · {s.title}
              </summary>
              <p>{renderRichNote(s.skills_note)}</p>
              <p>
                {renderRichNote(s.weapon_note)} {renderRichNote(s.armour_note)} {renderRichNote(s.ring_amulet_note)}
              </p>
              <label>
                <input
                  type="checkbox"
                  checked={notes.done.includes(s.id)}
                  onChange={(e) =>
                    update({
                      ...notes,
                      done: e.target.checked ? [...notes.done, s.id] : notes.done.filter((x) => x !== s.id),
                    })
                  }
                />
                구간 완료
              </label>
            </details>
          ))}
        </>
      )}
      <label className="calc-field" style={{ marginTop: 8 }}>
        개인 메모 · 이 기기에만 저장
        <textarea
          className="textarea"
          style={{ width: '100%' }}
          rows={3}
          maxLength={5000}
          value={notes.text}
          onChange={(e) => update({ ...notes, text: e.target.value })}
        />
      </label>
      <span role="status">{message}</span>
    </section>
  );
}

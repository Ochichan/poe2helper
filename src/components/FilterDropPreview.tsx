import { useMemo } from 'react';
import { Volume2 } from 'lucide-react';
import { evaluateFilterAst, type FilterColorName, type FilterDocumentAst, type FilterEvaluationItem } from '../engine/filterAst';

interface FilterDropPreviewProps {
  document: FilterDocumentAst;
  items: readonly FilterEvaluationItem[];
}

const COLOR_HEX: Record<FilterColorName, string> = {
  Red: '#ef4444',
  Green: '#22c55e',
  Blue: '#3b82f6',
  Brown: '#b45309',
  White: '#f8fafc',
  Yellow: '#eab308',
  Cyan: '#06b6d4',
  Grey: '#94a3b8',
  Orange: '#f97316',
  Pink: '#ec4899',
  Purple: '#a855f7',
};

function rgbaCss(color?: [number, number, number, number?], fallback = 'rgba(20, 20, 24, 0.88)'): string {
  if (!color) return fallback;
  const a = color[3] === undefined ? 1 : Math.max(0, Math.min(255, color[3])) / 255;
  return `rgba(${color[0]}, ${color[1]}, ${color[2]}, ${a.toFixed(2)})`;
}

const COLOR_LABELS_KO: Record<FilterColorName, string> = {
  Red: '빨강',
  Green: '초록',
  Blue: '파랑',
  Brown: '갈색',
  White: '하양',
  Yellow: '노랑',
  Cyan: '청록',
  Grey: '회색',
  Orange: '주황',
  Pink: '분홍',
  Purple: '보라',
};

const RARITY_LABELS_KO: Record<string, string> = {
  Normal: '일반',
  Magic: '마법',
  Rare: '희귀',
  Unique: '고유',
};

const CLASS_LABELS_KO: Record<string, string> = {
  'Stackable Currency': '화폐',
  Currency: '화폐',
  Waystones: '경로석',
  Bows: '활',
  Crossbows: '석궁',
  Daggers: '단검',
  'One Hand Swords': '한손 검',
  'Two Hand Swords': '양손 검',
  Staves: '지팡이',
  Wands: '마법봉',
  Sceptres: '셉터',
  'Body Armours': '갑옷',
  Helmets: '투구',
  Gloves: '장갑',
  Boots: '장화',
  Rings: '반지',
  Amulets: '목걸이',
  Belts: '허리띠',
  Jewels: '주얼',
  'Skill Gems': '스킬 젬',
  'Support Gems': '보조 젬',
};

const SHAPE_LABELS_KO: Record<string, string> = {
  Circle: '원형',
  Diamond: '마름모',
  Hexagon: '육각형',
  Square: '사각형',
  Star: '별',
  Triangle: '삼각형',
  Cross: '십자',
  Moon: '달',
  Raindrop: '물방울',
  Kite: '방패형',
  Pentagon: '오각형',
  UpsideDownHouse: '오각 깃발',
};

let sharedPreviewAudioCtx: AudioContext | null = null;

function previewAlertSound(id: number, volume: number): void {
  if (typeof window === 'undefined') return;
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return;
  try {
    if (!sharedPreviewAudioCtx || sharedPreviewAudioCtx.state === 'closed') {
      sharedPreviewAudioCtx = new Ctx();
    }
    const ctx = sharedPreviewAudioCtx;
    if (ctx.state === 'suspended') void ctx.resume();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const baseFreq = 320 + (id % 16) * 42;
    osc.type = id === 6 ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(baseFreq, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.35, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(Math.min(0.25, Math.max(0.03, (volume / 300) * 0.2)), ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.28);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.3);
  } catch {
    // Ignore audio context autoplay restrictions.
  }
}

export function FilterDropPreview({ document, items }: FilterDropPreviewProps) {
  const evaluated = useMemo(
    () => items.map((item) => ({ item, decision: evaluateFilterAst(document, item) })),
    [document, items],
  );

  const shownCount = evaluated.filter((e) => e.decision.action !== 'Hide').length;
  const hiddenCount = evaluated.length - shownCount;

  return (
    <div style={{ display: 'grid', gap: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <span className="panel-hint">
          표본 {evaluated.length}종 · 표시 <strong className="num">{shownCount}</strong> · 숨김 <strong className="num">{hiddenCount}</strong>
        </span>
      </div>
      <div style={{ display: 'grid', gap: 7, maxHeight: 340, overflowY: 'auto', paddingRight: 4 }}>
        {evaluated.map(({ item, decision }, idx) => {
          const isHidden = decision.action === 'Hide';
          const beamColor = decision.style.playEffect ? COLOR_HEX[decision.style.playEffect.color] : null;
          const iconColor = decision.style.minimapIcon ? COLOR_HEX[decision.style.minimapIcon.color] : null;
          const scaledFont = Math.max(11, Math.min(18, Math.round((decision.style.fontSize ?? 36) * 0.38)));

          return (
            <div
              key={`${item.baseType}-${item.itemLevel}-${idx}`}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                padding: '6px 10px',
                borderRadius: 6,
                background: isHidden ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.28)',
                borderLeft: `4px solid ${isHidden ? '#8b3e3e' : (beamColor ?? 'var(--jade)')}`,
                opacity: isHidden ? 0.58 : 1,
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <span
                    style={{
                      display: 'inline-block',
                      padding: '2px 8px',
                      borderRadius: 3,
                      fontSize: scaledFont,
                      fontWeight: 600,
                      color: rgbaCss(decision.style.textColor, '#e5e7eb'),
                      background: rgbaCss(decision.style.backgroundColor, 'rgba(18,18,22,0.85)'),
                      border: `1.5px solid ${rgbaCss(decision.style.borderColor, 'rgba(120,120,130,0.45)')}`,
                      textDecoration: isHidden ? 'line-through' : 'none',
                    }}
                  >
                    {item.baseType}
                    {item.waystoneTier ? ` (${item.waystoneTier}티어)` : ''}
                    {item.stackSize && item.stackSize > 1 ? ` ×${item.stackSize}` : ''}
                  </span>
                  {iconColor && decision.style.minimapIcon && (
                    <span className="tag" style={{ fontSize: 10.5, borderColor: iconColor, color: iconColor }}>
                      미니맵 {SHAPE_LABELS_KO[decision.style.minimapIcon.shape] ?? decision.style.minimapIcon.shape}
                    </span>
                  )}
                  {beamColor && decision.style.playEffect && (
                    <span className="tag" style={{ fontSize: 10.5, borderColor: beamColor, color: beamColor }}>
                      빛기둥 {COLOR_LABELS_KO[decision.style.playEffect.color] ?? decision.style.playEffect.color}{decision.style.playEffect.temp ? '(임시)' : ''}
                    </span>
                  )}
                </div>
                <div className="panel-hint" style={{ fontSize: 11.5 }}>
                  {isHidden ? '숨김' : '표시'} · {decision.ruleLabelKo} · {CLASS_LABELS_KO[item.className] ?? item.className} · {RARITY_LABELS_KO[item.rarity] ?? item.rarity} · 아이템 레벨 {item.itemLevel}
                  {decision.protected ? ' · 보호' : ''}
                </div>
              </div>
              {!isHidden && decision.style.alertSound && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  aria-label={`${item.baseType} 알림음 ${decision.style.alertSound.id} 미리듣기`}
                  title={`알림음 #${decision.style.alertSound.id} (음량 ${decision.style.alertSound.volume})`}
                  onClick={() => previewAlertSound(decision.style.alertSound!.id, decision.style.alertSound!.volume)}
                >
                  <Volume2 size={13} /> #{decision.style.alertSound.id}
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

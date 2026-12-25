import { useEffect, useState } from 'react';
import { findCampaignZone } from '../data/campaignZoneGuide';
import { followedStage } from '../engine/guideRank';
import { getNextGuideGem } from '../services/guideProgress';
import { Flame, Lock, Maximize2, MapPin, NotebookText, PictureInPicture2, Sparkles, Swords, Volume2, VolumeX } from 'lucide-react';
import { CommanderCountdown, ZoneElapsed } from '../components/LiveClock';
import { parsePoe2RichText } from '../engine/buildCalcEngine';
import { topDangers } from '../engine/cheatsheetEngine';
import { useCraftOverlay } from '../store/craftOverlayContext';
import type { AppStore } from '../store/useAppStore';

interface CompactHudViewProps {
  store: AppStore;
}

export function CompactHudView({ store }: CompactHudViewProps) {
  const craftOverlay = useCraftOverlay();
  const [guideMode, setGuideMode] = useState(() => {
    try { return localStorage.getItem('wl.hud.guide') === 'true'; } catch { return false; }
  });
  function selectMode(guide: boolean) {
    setGuideMode(guide);
    try { localStorage.setItem('wl.hud.guide', String(guide)); } catch { /* Session-only mode. */ }
  }
  const stage=guideMode ? followedStage(store.characterLevel||store.pob2State?.level||1) : null;
  const zone = guideMode ? findCampaignZone(store.currentZone, store.campaignSteps) : null;
  const [nextGem, setNextGem] = useState<string | null>(null);
  useEffect(() => {
    if (!guideMode) return;
    const refresh = () => setNextGem(getNextGuideGem());
    refresh();
    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, [guideMode]);
  const reforge = store.reforgeEval;
  const notice = store.toastMessage;
  const noticeColor = notice?.tone === 'jade' ? 'var(--jade)' : notice?.tone === 'crimson' ? '#eb7a7a' : 'var(--gold)';

  const zoneSheet = store.zoneCheatSheet;
  const zonePinned = zoneSheet
    ? zoneSheet.sections
        .flatMap((section) => section.entries ?? [])
        .filter((entry) => store.cheatPins.includes(`${zoneSheet.id}:${entry.id}`))
    : [];
  // A pinned row can be something to pick up, so pinned rows are not labelled as warnings.
  const zoneWarningsPinned = zonePinned.length > 0;
  const zoneWarnings = zoneSheet ? (zoneWarningsPinned ? zonePinned : topDangers(zoneSheet, 3, store.buildProfile)).slice(0, 3) : [];

  return (
    <div className="hud-shell" data-tauri-drag-region>
      <div className="hud-strip">
        <div className="hud-group">
          <div className="hud-mode" role="group" aria-label="미니 HUD 표시">
            <button type="button" aria-pressed={!guideMode} onClick={() => selectMode(false)}>진행 요약</button>
            <button type="button" aria-pressed={guideMode} onClick={() => selectMode(true)}>액트·빌드 가이드</button>
          </div>
          <div className="hud-zone">
            <div className="hud-label">현재 구역</div>
            <div className="hud-val" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <MapPin size={13} style={{ color: 'var(--gold)' }} />
              {store.currentZone !== '로그 감시 대기 중' ? (
                <>
                  <span className="hud-zone-name" title={store.currentZone}>{store.currentZone}</span>
                  <span className="mono" style={{ color: 'var(--text-secondary)', fontSize: 12 }}>
                    <ZoneElapsed enteredAt={store.zoneEnteredAt} />
                  </span>
                </>
              ) : (
                <span className="hud-zone-name" style={{ color: 'var(--text-muted)' }}>
                  {store.logWatchActive ? '구역 진입 대기 중' : '게임 미연동'}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="hud-divider" />

        {guideMode ? (
          <>
            <div className="hud-guide-route hud-notice-text" role="group" aria-label="현재 구역 가이드">
              <div className="hud-label">{zone ? `${zone.act}막 · ${zone.zoneKo}` : '현재 구역 가이드'}</div>
              {(() => {
                const disconnected = store.currentZone === '로그 감시 대기 중';
                const routeText = zone?.route ?? (
                  disconnected
                    ? store.logWatchActive
                      ? '게임에서 구역에 입장하면 동선 가이드가 자동으로 표시됩니다.'
                      : '게임 자동 연동을 켜면 현재 구역 동선이 자동 표시됩니다.'
                    : '이 구역에 등록된 동선이 없습니다.'
                );
                return <div className="hud-val" title={routeText}>{routeText}</div>;
              })()}
              {zone?.boss && <div className="hud-boss" title={zone.boss}>{zone.boss}</div>}
            </div>
            <div className="hud-guide-gem hud-notice-text" role="group" aria-label="다음 장착 젬">
              <div className="hud-label">{stage ? stage.title : '다음 장착 젬'}</div>
              {(() => {
                const stripRich = (text?: string) =>
                  text ? parsePoe2RichText(text).map((seg) => seg.text).join('') : '';
                const summaryLine = stage
                  ? [stripRich(stage.skills_note), stripRich(stage.weapon_note)].filter(Boolean).join(' · ')
                  : (nextGem ?? '대기 중인 젬 없음');
                const fullTitle = stage
                  ? [
                      stripRich(stage.skills_note),
                      stripRich(stage.weapon_note),
                      stripRich(stage.armour_note),
                      stripRich(stage.ring_amulet_note),
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : (nextGem ?? undefined);
                return (
                  <div className="hud-val" title={fullTitle || undefined}>
                    {summaryLine || '대기 중인 젬 없음'}
                  </div>
                );
              })()}
            </div>
          </>
        ) : (
          <>
            <div className="hud-group">
              <Swords size={15} style={{ color: 'var(--gold)' }} />
              {store.commanders.every((c) => c.status === 'idle') ? (
                <div style={{ display: 'flex', flexDirection: 'column' }}>
                  <span className="hud-label">지휘관 파견</span>
                  <span className="hud-val" style={{ color: 'var(--text-muted)' }}>
                    {store.commanders.length}명 대기 중
                  </span>
                </div>
              ) : (
                store.commanders.map((cmd, idx) => (
                  <div key={cmd.id} style={{ display: 'flex', flexDirection: 'column', minWidth: 64 }}>
                    <span className="hud-label">지휘관 {idx + 1}</span>
                    <span
                      className="hud-val mono"
                      style={{
                        color:
                          cmd.status === 'ready_to_claim'
                            ? 'var(--jade)'
                            : cmd.status === 'active'
                              ? 'var(--gold-bright)'
                              : 'var(--text-muted)',
                      }}
                    >
                      {cmd.status === 'ready_to_claim' ? (
                        '수령 대기'
                      ) : cmd.status === 'active' ? (
                        <CommanderCountdown commander={cmd} />
                      ) : (
                        '대기'
                      )}
                    </span>
                  </div>
                ))
              )}
            </div>

            <div className="hud-divider" />

            {notice ? (
              <div className="hud-group hud-notice" role="status" aria-live="polite" title={`${notice.title} · ${notice.detail}`}>
                <Flame size={15} style={{ color: noticeColor }} />
                <div className="hud-notice-text">
                  <div className="hud-label">{notice.title}</div>
                  <div className="hud-val">{notice.detail}</div>
                </div>
              </div>
            ) : zoneSheet && zoneWarnings.length > 0 ? (
              <div className="hud-group hud-notice" title={zoneWarnings.map((entry) => `${entry.nameKo}: ${entry.text}`).join('\n')}>
                <NotebookText size={15} style={{ color: 'var(--gold)' }} />
                <div className="hud-notice-text">
                  <div className="hud-label">{zoneSheet.nameKo} {zoneWarningsPinned ? '고정 항목' : '주의'}</div>
                  <div className="hud-val">{zoneWarnings.map((entry) => entry.nameKo).join(' · ')}</div>
                </div>
              </div>
            ) : (
              <div className="hud-group">
                <Sparkles size={15} style={{ color: reforge?.eligible ? 'var(--gold)' : 'var(--text-muted)' }} />
                <div>
                  <div className="hud-label">최근 감정 아이템</div>
                  <div className="hud-val">
                    {store.parsedItem ? (
                      <>
                        {store.parsedItem.name}{' '}
                        <span
                          className="mono"
                          style={{
                            color: reforge?.eligible ? 'var(--amber)' : 'var(--text-muted)',
                            marginLeft: 4,
                          }}
                        >
                          {reforge?.eligibilityKnown === false
                            ? '판정 보류'
                            : reforge?.eligible
                              ? `재련 후보 ${reforge.candidates.length}개`
                              : '감정 완료'}
                        </span>
                      </>
                    ) : (
                      <span style={{ color: 'var(--text-muted)' }}>없음</span>
                    )}
                  </div>
                </div>
              </div>
            )}

          </>
        )}

        <div style={{ display: 'inline-flex', gap: 6, alignItems: 'center', flexShrink: 0 }}>
          {craftOverlay.supported && craftOverlay.status.visible && craftOverlay.status.clickThrough && (
            <button
              type="button"
              className="btn btn-sm btn-gold-outline"
              disabled={craftOverlay.busy}
              aria-label="제작 오버레이 클릭 통과 해제"
              title="제작 오버레이 클릭 통과를 해제해 버튼과 붙여넣기를 다시 조작합니다"
              onClick={() => void craftOverlay.updateConfig({ clickThrough: false })}
            >
              <Lock size={13} />
              클릭 통과 해제
            </button>
          )}
          {craftOverlay.supported && (
            <button
              type="button"
              className={`btn btn-sm ${craftOverlay.status.visible ? 'btn-jade-outline' : 'btn-ghost'}`}
              disabled={craftOverlay.busy}
              aria-pressed={craftOverlay.status.visible}
              aria-label={craftOverlay.status.visible ? '제작 오버레이 숨기기' : '제작 오버레이 열기'}
              title={craftOverlay.status.visible ? '제작 가이드 오버레이 숨기기' : '제작 가이드 투명 오버레이 열기'}
              onClick={() => void craftOverlay.toggle()}
            >
              <PictureInPicture2 size={13} />
            </button>
          )}
          {store.isDesktop && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              aria-pressed={store.hideoutSoundEnabled}
              title={store.hideoutSoundEnabled ? '은신처 알림음 끄기' : '은신처 알림음 켜기'}
              aria-label={store.hideoutSoundEnabled ? '은신처 알림음 끄기' : '은신처 알림음 켜기'}
              onClick={() => store.setHideoutSoundEnabled(!store.hideoutSoundEnabled)}
            >
              {store.hideoutSoundEnabled ? <Volume2 size={13} /> : <VolumeX size={13} />}
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              void store.toggleCompactHud('cheatsheet');
            }}
          >
            <NotebookText size={13} />
            치트시트
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => void store.toggleCompactHud()}
          >
            <Maximize2 size={13} />
            전체 창으로 복귀
          </button>
        </div>
      </div>
    </div>
  );
}

import { MAX_MODIFIER_TEXT } from '../engine/buildStateGuard';
import { useEffect, useId, useMemo, useState } from 'react';
import { Check, RotateCcw } from 'lucide-react';
import {
  COMBAT_CONDITIONS,
  COMBAT_CONDITION_GROUPS,
  CONFIG_LIMITS,
  CUSTOM_MOD_LINES_MAX,
  CUSTOM_MOD_LINE_MAX_CHARS,
  DEFAULT_BUILD_CONFIG,
  QUEST_REWARDS_ALL_DONE,
  RESIST_PENALTY_MAX_ACTS,
  RESIST_PENALTY_PER_ACT_PCT,
  defaultCombatConditions,
  resolveBuildConfig,
  sameBuildConfig,
} from '../engine/buildConfigEngine';
import { findCustomLinesWithoutEffect } from '../engine/buildConfigInsight';
import type { AppStore } from '../store/useAppStore';
import type { Pob2QuestRewards } from '../types/pob2';
import { completeDpsText, scopedDpsLabel } from './build/CalculationCoverageNotice';

interface PanelProps {
  store: AppStore;
}

const SECTION_STYLE = { display: 'flex', flexDirection: 'column', gap: 12 } as const;
const HINT_STYLE = { margin: 0, fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.55 } as const;
const FIELD_GRID_STYLE = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 10 } as const;

const QUEST_FIELDS: { key: keyof Pob2QuestRewards; labelKo: string; limits: readonly [number, number] }[] = [
  { key: 'spirit', labelKo: '정신력', limits: CONFIG_LIMITS.questSpirit },
  { key: 'life', labelKo: '최대 생명력', limits: CONFIG_LIMITS.questLife },
  { key: 'fireResPct', labelKo: '화염 저항 (%)', limits: CONFIG_LIMITS.questResPct },
  { key: 'coldResPct', labelKo: '냉기 저항 (%)', limits: CONFIG_LIMITS.questResPct },
  { key: 'lightningResPct', labelKo: '번개 저항 (%)', limits: CONFIG_LIMITS.questResPct },
];

const ACT_OPTIONS = Array.from({ length: RESIST_PENALTY_MAX_ACTS + 1 }, (_, acts) => acts);

const linesOf = (text: string): string[] =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

/** Commits valid in-range numbers immediately and resets draft on blur. */
function NumberField({
  labelKo,
  value,
  limits,
  onCommit,
}: {
  labelKo: string;
  value: number;
  limits: readonly [number, number];
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const [min, max] = limits;

  return (
    <label className="calc-field">
      {labelKo}
      <input
        type="number"
        className="input num"
        min={min}
        max={max}
        value={draft}
        onChange={(e) => {
          const text = e.target.value;
          setDraft(text);
          const parsed = Number(text);
          if (text.trim() !== '' && Number.isFinite(parsed) && parsed >= min && parsed <= max) onCommit(parsed);
        }}
        onBlur={() => setDraft(String(value))}
      />
    </label>
  );
}

export function BuildConfigPanel({ store }: PanelProps) {
  const pob = store.pob2State;
  const report = store.pob2Report;
  const config = useMemo(() => resolveBuildConfig(pob.config), [pob.config]);
  const isDefault = sameBuildConfig(pob.config, DEFAULT_BUILD_CONFIG);
  const customId = useId();
  const penaltyId = useId();

  const [customDraft, setCustomDraft] = useState(() => config.customModLines.join('\n'));
  const savedCustom = config.customModLines.join('\n');
  useEffect(() => {
    // Preserve user draft formatting while normalized lines match store; resync on external edits (e.g. undo).
    setCustomDraft((draft) =>
      resolveBuildConfig({ customModLines: linesOf(draft) }).customModLines.join('\n') === savedCustom ? draft : savedCustom,
    );
  }, [savedCustom]);
  const draftLines = linesOf(customDraft);
  const tooManyLines = draftLines.length > CUSTOM_MOD_LINES_MAX;
  const tooLongLine = draftLines.some((line) => line.length > CUSTOM_MOD_LINE_MAX_CHARS);

  const conditions = config.conditions;
  const conditionValues = useMemo(() => ({ ...defaultCombatConditions(), ...conditions }), [conditions]);
  // Debounced: runs a full build calc per custom line.
  const bundle = store.pob2Bundle;
  const [withoutEffect, setWithoutEffect] = useState<string[]>([]);
  useEffect(() => {
    if (!bundle || savedCustom === '') {
      setWithoutEffect([]);
      return;
    }
    const timer = window.setTimeout(
      () => setWithoutEffect(findCustomLinesWithoutEffect(bundle.tree, bundle.gems, bundle.socketables, pob)),
      300,
    );
    return () => window.clearTimeout(timer);
  }, [bundle, pob, savedCustom]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <section className="panel panel-body" aria-label="계산 설정 요약" style={SECTION_STYLE}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ minWidth: 0 }}>
            <strong style={{ fontSize: 13.5 }}>계산 설정</strong>
            <p style={{ margin: '4px 0 0', fontSize: 12.5, color: 'var(--text-secondary)' }}>
              {isDefault
                ? '기본값입니다. 여기서 바꾼 값은 이 빌드와 함께 저장되고 공유 코드에도 담깁니다.'
                : '기본값에서 바꾼 설정이 있습니다. 이 빌드와 함께 저장되고 공유 코드에도 담깁니다.'}
            </p>
          </div>
          <button
            type="button"
            className="btn btn-sm"
            disabled={isDefault}
            style={isDefault ? { opacity: 0.45, cursor: 'default' } : undefined}
            onClick={() => store.updatePob2Config(DEFAULT_BUILD_CONFIG)}
          >
            <RotateCcw size={13} />
            기본값으로 되돌리기
          </button>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 12, color: 'var(--text-muted)', fontWeight: 600 }}>빠른 전투 상황 프리셋:</span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              store.setPob2State((prev) => ({ ...prev, enemyResPct: 0 }));
              store.updatePob2Config({
                resistPenaltyActs: 3,
                enemyDamageTakenIncPct: 0,
                enemyHitDamage: 650,
                conditions: null,
              });
            }}
          >
            캠페인 진행
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              store.setPob2State((prev) => ({ ...prev, enemyResPct: 20 }));
              store.updatePob2Config({
                resistPenaltyActs: 6,
                enemyDamageTakenIncPct: 0,
                enemyHitDamage: 1800,
                conditions: null,
              });
            }}
          >
            일반 맵핑
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              store.setPob2State((prev) => ({ ...prev, enemyResPct: 50 }));
              store.updatePob2Config({
                resistPenaltyActs: 6,
                enemyDamageTakenIncPct: 0,
                enemyHitDamage: 4500,
                conditions: defaultCombatConditions(),
              });
            }}
          >
            엔드게임 보스 (피나클)
          </button>
        </div>
        {report && !store.pobPrecise.view.outputs && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {(report.calculation.completeDpsAvailable
              ? [
                  report && !report.calculation.completeDpsAvailable
                    ? { labelKo: scopedDpsLabel(report.calculation.scopedDps.scope, report.calculation.weaponPhysicalRateModel), value: report.calculation.scopedDps.value?.toLocaleString() ?? '—' }
                    : { labelKo: '유효 DPS', value: completeDpsText(report) },
                  { labelKo: '원소 저항', value: `${report.eleResPct}% / 상한 ${report.maxEleResPct}%` },
                  { labelKo: '생명력', value: report.totalLife.toLocaleString('ko-KR') },
                  { labelKo: '정신력', value: `${report.freeSpirit} 남음 / ${report.totalSpirit}` },
                  { labelKo: '물리 최대 피격', value: report.physMaxHit.toLocaleString('ko-KR') },
                  { labelKo: '원소 최대 피격', value: report.eleMaxHit.toLocaleString('ko-KR') },
                ]
              : [
                  { labelKo: '전체 DPS · 방어', value: '검증 범위 외' },
                  {
                    labelKo: '주무기 물리 기본률',
                    value: report.calculation.verifiedWeaponPhysicalRate && report.calculation.primaryPhysicalDpsWithSupports !== null
                      ? `${report.calculation.primaryPhysicalDpsWithSupports.toLocaleString()} DPS`
                      : '검증 범위 외',
                  },
                  { labelKo: '기본 적중 계수', value: report.calculation.verifiedBaseMultiplierPct !== null ? `${report.calculation.verifiedBaseMultiplierPct}%` : '검증 범위 외' },
                ]).map((item) => (
              <span key={item.labelKo} className="tag tag-quiet">
                {item.labelKo} <span className="num">{item.value}</span>
              </span>
            ))}
          </div>
        )}
      </section>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 320px), 1fr))', gap: 14, alignItems: 'start' }}>
        <section className="panel panel-body" aria-label="저항 페널티와 퀘스트 보상" style={SECTION_STYLE}>
          <strong style={{ fontSize: 13.5 }}>캠페인 진행</strong>
          <label className="calc-field" htmlFor={penaltyId}>
            원소 저항 페널티
            <select
              id={penaltyId}
              className="select"
              value={config.resistPenaltyActs === null ? 'auto' : String(config.resistPenaltyActs)}
              onChange={(e) =>
                store.updatePob2Config({ resistPenaltyActs: e.target.value === 'auto' ? null : Number(e.target.value) })
              }
            >
              <option value="auto">자동 (캐릭터 레벨 {pob.level} 기준)</option>
              {ACT_OPTIONS.map((acts) => (
                <option key={acts} value={acts}>
                  {acts === 0 ? '완료한 막 없음 (0%)' : `${acts}막까지 완료 (-${acts * RESIST_PENALTY_PER_ACT_PCT}%)`}
                </option>
              ))}
            </select>
          </label>
          {report && (
            <p style={HINT_STYLE}>
              지금 적용 중인 페널티는 <span className="num">{report.resistPenaltyPct}%</span>입니다. 막 하나를 끝낼 때마다 원소 저항이
              10%씩 내려가고, 카오스 저항에는 적용되지 않습니다.
            </p>
          )}

          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-muted)' }}>퀘스트 영구 보상</span>
            <button type="button" className="btn btn-sm" onClick={() => store.updatePob2Config({ quest: QUEST_REWARDS_ALL_DONE })}>
              전부 완료 값 채우기
            </button>
          </div>
          <div style={FIELD_GRID_STYLE}>
            {QUEST_FIELDS.map((field) => (
              <NumberField
                key={field.key}
                labelKo={field.labelKo}
                value={config.quest[field.key]}
                limits={field.limits}
                onCommit={(value) => store.updatePob2Config({ quest: { ...config.quest, [field.key]: value } })}
              />
            ))}
          </div>
          <p style={HINT_STYLE}>
            기본값은 정신력 100만 더합니다. 전부 완료 값은 0.5 기준(정신력 100, 생명력 20, 원소 저항 각 10%)이며, 1.0에서 바뀐 보상은
            직접 고쳐 주세요.
          </p>
        </section>

        <section className="panel panel-body" aria-label="적 능력치" style={SECTION_STYLE}>
          <strong style={{ fontSize: 13.5 }}>적 능력치</strong>
          <div style={FIELD_GRID_STYLE}>
            <NumberField
              labelKo="원소 저항 (%)"
              value={pob.enemyResPct}
              limits={[-50, 75]}
              onCommit={(value) => store.setPob2State((prev) => ({ ...prev, enemyResPct: value }))}
            />
            <NumberField
              labelKo="받는 피해 증가 (%)"
              value={config.enemyDamageTakenIncPct}
              limits={CONFIG_LIMITS.enemyDamageTakenIncPct}
              onCommit={(value) => store.updatePob2Config({ enemyDamageTakenIncPct: value })}
            />
            <NumberField
              labelKo="기준 피격 피해"
              value={config.enemyHitDamage}
              limits={CONFIG_LIMITS.enemyHitDamage}
              onCommit={(value) => store.updatePob2Config({ enemyHitDamage: value })}
            />
          </div>
          <p style={HINT_STYLE}>
            원소 저항은 스킬 탭의 보스 기본 저항과 같은 값입니다. 받는 피해 증가는 감전처럼 적이 받는 피해를 늘리는 효과의 합을 넣으면
            DPS에 곱합니다. 기준 피격 피해는 방어도의 피해 감소율과 최대 피격 계산에 씁니다.
          </p>
        </section>
      </div>

      <section className="panel panel-body" aria-label="전투 조건" style={SECTION_STYLE}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            className={`plain-check ${conditions ? 'checked' : ''}`}
            aria-pressed={conditions !== null}
            style={{ fontSize: 13.5, whiteSpace: 'normal', textAlign: 'left', height: 'auto', minHeight: 28 }}
            onClick={() => store.updatePob2Config({ conditions: conditions ? null : defaultCombatConditions() })}
          >
            <span className="plain-check-box" aria-hidden="true">
              {conditions && <Check size={10} strokeWidth={3} />}
            </span>
            전투 조건 직접 지정
          </button>
          {conditions && (
            <button type="button" className="btn btn-sm" onClick={() => store.updatePob2Config({ conditions: defaultCombatConditions() })}>
              조건 기본값으로
            </button>
          )}
        </div>

        {conditions ? (
          <>
            {COMBAT_CONDITION_GROUPS.map((group) => (
              <div key={group.id} role="group" aria-label={group.labelKo}>
                <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-muted)' }}>{group.labelKo}</span>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 230px), 1fr))',
                    gap: '2px 12px',
                    marginTop: 4,
                  }}
                >
                  {COMBAT_CONDITIONS.filter((condition) => condition.group === group.id).map((condition) => {
                    const on = conditionValues[condition.id];
                    return (
                      <button
                        key={condition.id}
                        type="button"
                        className={`plain-check ${on ? 'checked' : ''}`}
                        aria-pressed={on}
                        style={{ whiteSpace: 'normal', textAlign: 'left', height: 'auto', minHeight: 28, justifyContent: 'flex-start' }}
                        onClick={() => store.updatePob2Config({ conditions: { ...conditionValues, [condition.id]: !on } })}
                      >
                        <span className="plain-check-box" aria-hidden="true">
                          {on && <Check size={10} strokeWidth={3} />}
                        </span>
                        <span>
                          {condition.labelKo}{' '}
                          <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}>{condition.termEn}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            <p style={HINT_STYLE}>
              꺼 둔 조건이 붙은 옵션은 계산에서 뺍니다.
              {report && (
                <>
                  {' '}
                  지금 빌드에서 뺀 옵션은 <span className="num">{report.conditionalLinesSkipped}</span>줄입니다.
                </>
              )}{' '}
              목록에 없는 조건, 무기 종류 조건, 한글로 적은 조건부 옵션은 계속 더합니다.
            </p>
          </>
        ) : (
          <p style={HINT_STYLE}>
            꺼 두면 "낮은 생명력 상태에서", "감전된 적에게" 같은 조건이 붙은 옵션을 조건과 상관없이 모두 더합니다. 지금까지의 계산
            방식이며 DPS와 방어 수치가 실제보다 높게 나올 수 있습니다. 켜면 아래에서 고른 조건에 맞는 옵션만 더합니다.
          </p>
        )}
      </section>

      {pob.customModifierBlocks?.map((block, index) => (
        <section key={index} className="panel panel-body" aria-label={`가져온 옵션 ${index + 1}`}>
          <label><input type="checkbox" checked={block.enabled} onChange={() => store.setPob2State(prev => ({
            ...prev, customModifierBlocks: prev.customModifierBlocks?.map((b, i) => i === index ? { ...b, enabled: !b.enabled } : b),
          }))}/> 가져온 옵션 · {block.title}</label>
          <textarea aria-label={`옵션 내용 ${index + 1}`} className="textarea mono" rows={3} value={block.text}
            maxLength={Math.max(0, MAX_MODIFIER_TEXT - (pob.customModifierBlocks ?? []).reduce((n, b, i) => n + (i === index ? 0 : b.text.length), 0))}
            onChange={e => {
              const text = e.target.value;
              store.setPob2State(prev => ({
                ...prev, customModifierBlocks: prev.customModifierBlocks?.map((b, i) => i === index ? { ...b, text } : b),
              }));
            }}/>
        </section>
      ))}
      <section className="panel panel-body" aria-label="사용자 지정 옵션" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 10 }}>
          <label htmlFor={customId} style={{ fontSize: 13.5, fontWeight: 600 }}>
            사용자 지정 옵션
          </label>
          <span className="num" style={{ fontSize: 12, color: tooManyLines ? 'var(--crimson)' : 'var(--text-muted)' }}>
            {draftLines.length} / {CUSTOM_MOD_LINES_MAX}줄
          </span>
        </div>
        <textarea
          id={customId}
          className="textarea mono"
          rows={6}
          spellCheck={false}
          placeholder={'한 줄에 옵션 하나를 적습니다.\n40% increased Spell Damage\n+80 to maximum Life'}
          value={customDraft}
          onChange={(e) => {
            setCustomDraft(e.target.value);
            store.updatePob2Config({ customModLines: linesOf(e.target.value) });
          }}
        />
        {(tooManyLines || tooLongLine) && (
          <p role="alert" style={{ ...HINT_STYLE, color: 'var(--crimson)' }}>
            {tooManyLines && `${CUSTOM_MOD_LINES_MAX}줄까지만 계산에 넣습니다. `}
            {tooLongLine && `한 줄은 ${CUSTOM_MOD_LINE_MAX_CHARS}자까지만 읽습니다.`}
          </p>
        )}
        {withoutEffect.length > 0 && (
          <div role="status">
            <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--crimson)' }}>지금 빌드의 계산을 바꾸지 않는 줄</span>
            <ul className="mono" style={{ margin: '4px 0 0', paddingLeft: 18, fontSize: 12, lineHeight: 1.55, color: 'var(--text-secondary)' }}>
              {withoutEffect.map((line, i) => (
                <li key={`${i}-${line}`} style={{ overflowWrap: 'anywhere' }}>
                  {line}
                </li>
              ))}
            </ul>
          </div>
        )}
        <p style={HINT_STYLE}>
          장비 옵션과 같은 문구로 읽습니다. 버프, 제단, 지도 속성처럼 장비나 트리에 없는 효과를 넣을 때 씁니다. 읽지 못한 문구, 지금
          주력 스킬과 맞지 않는 옵션, 꺼 둔 조건이 붙은 옵션은 계산을 바꾸지 않는 줄로 표시합니다.
        </p>
      </section>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Download, FolderOpen, ShieldCheck } from 'lucide-react';
import type { AppStore } from '../../store/useAppStore';
import type { OfficialBuildGuide } from '../../data/buildData';
import { formatAscendancyKo, formatClassKo } from '../../data/curatedCommunityCatalog';
import { buildForSharing, previewConversion } from '../../engine/buildTransfer';
import { encodePob2BuildCode } from '../../engine/pob2Engine';
import { encodePob2XmlCode } from '../../engine/pob2XmlCodec';
import { safeKoreanFileName } from '../../engine/universalImport';
import { isEmptyGearSlot } from '../../engine/pobItemText';
import { downloadBuildFiles, openBuildPlannerDir, writeClipboard } from '../../services/nativeBridge';
import { serializeOfficialBuildJson } from '../../engine/buildCalcEngine';
import { ManualCopy } from '../../components/ManualCopy';

const labels = {
  game: '게임용 가이드로 내보내기',
  editor: '편집한 가이드 저장',
  guide: '공략 가이드 저장',
  passives: '패시브만 저장',
  public: '공개 링크 만들기',
  pob: 'PoB2 코드 복사',
  party: '파티에 빌드 보내기',
  wlp: '수첩 공유 코드 복사',
};
type Target = keyof typeof labels;
type Request = { target: Target; name?: string; guide?: OfficialBuildGuide; downloads?: boolean; warnings?: string[] };

export function useBuildTransfer(store: AppStore) {
  const [request, open] = useState<Request | null>(null);
  return {
    open,
    dialog: request && <TransferDialog store={store} request={request} close={() => open(null)} />,
  };
}

function TransferDialog({ store, request, close }: { store: AppStore; request: Request; close: () => void }) {
  const { target } = request;
  const { pob2State: source, pob2Bundle: bundle } = store;
  const ref = useRef<HTMLDialogElement>(null);
  const [notes, setNotes] = useState(false);
  const [replace, setReplace] = useState(false);
  const [downloads, setDownloads] = useState(!!request.downloads || !store.buildPlannerDir);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState('');
  const [manual, setManual] = useState('');
  const state = useMemo(() => buildForSharing(source, notes), [source, notes]);
  const conversion = useMemo<{ guide?: OfficialBuildGuide | null; warnings: string[]; error?: string }>(() => {
    try {
      return target === 'game' || target === 'pob'
        ? previewConversion(target, state, bundle)
        : { guide: request.guide, warnings: request.warnings ?? [] };
    } catch (e) {
      return { guide: null, warnings: [], error: e instanceof Error ? e.message : String(e) };
    }
  }, [target, state, bundle, request]);
  const { guide, warnings } = conversion;
  const name = request.name?.trim() || safeKoreanFileName(source.buildName, '.build');
  const file = name.endsWith('.build') ? name : name + '.build';
  const inPlanner = store.isDesktop && !downloads;
  const existing = inPlanner && store.localBuildFiles.some(path =>
    path.split(/[\\/]/).pop()?.toLowerCase() === file.toLowerCase());
  const network = target === 'public' || target === 'party';
  useEffect(() => { ref.current?.showModal(); }, []);
  const submit = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      if (guide) {
        if (/[\\/]/.test(file)) throw new Error('파일 이름에서 폴더 경로를 지워 주세요.');
        const path = inPlanner
          ? await store.saveOfficialBuildToDisk(file, guide, existing && replace)
          : (await downloadBuildFiles([{ name: file, content: serializeOfficialBuildJson(guide) }])).files[0];
        if (!path) throw new Error('저장할 수 없습니다. 폴더와 쓰기 권한을 확인하거나 다운로드 폴더를 선택하세요.');
        setReceipt(path);
      } else if (target === 'public') {
        const url = await store.createPublicShortLink('build', state.buildName,
          `${formatClassKo(state.classId)} · ${formatAscendancyKo(state.ascendancyId)} Lv.${state.level}`, { code: encodePob2BuildCode(state) });
        if (url) close();
        else setError('공개 링크를 만들지 못했습니다. 서버 연결을 확인하거나 수첩 코드를 사용하세요.');
      } else if (target === 'party') {
        if (await store.publishSharedItem('snapshot', state.buildName,
          `${formatClassKo(state.classId)} · ${formatAscendancyKo(state.ascendancyId)} Lv.${state.level}`, { pob2State: state })) close();
        else setError('파티에 보내지 못했습니다. 연결을 확인한 뒤 다시 시도하세요.');
      } else {
        const code = target === 'pob' ? await encodePob2XmlCode(state, bundle) : encodePob2BuildCode(state);
        if (await writeClipboard(code)) {
          store.pushToast('jade', '코드를 복사했습니다', target === 'pob'
            ? 'PoB2의 Import/Export Build에서 새 빌드로 여세요.' : '수첩의 빌드 가져오기에 붙여넣으세요.');
          close();
        } else setManual(code);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };
  return <dialog className="panel transfer-dialog" ref={ref} aria-label={labels[target]}
    onClose={close} onCancel={e => { if (busy) e.preventDefault(); }}>
    <h2 className="panel-title">{labels[target]}</h2>
    {receipt ? <>
      <p role="status">{store.isDesktop ? '파일을 저장했습니다.' : '다운로드를 요청했습니다.'}</p>
      <code>{receipt}</code>
      <p>{!inPlanner && '받은 파일을 문서 → My Games → Path of Exile 2 → BuildPlanner에 넣으세요. '}
        게임의 패시브 트리에서 빌드 플래너를 열고 ‘{guide?.name}’을 선택하세요.</p>
      {inPlanner && <button type="button" className="btn" onClick={() => void openBuildPlannerDir(store.buildPlannerDir).catch(e => setError(String(e)))}>
        <FolderOpen size={14}/> 저장 폴더 열기</button>}
    </> : manual ? <ManualCopy text={manual}/> : <>
      <section className="sub-card transfer-summary">
        <small>{target === 'editor' ? '가이드 편집본' : target === 'guide' ? '선택한 공략' : '현재 빌드'} <ArrowRight size={12}/> {guide ? file : labels[target]}</small>
        <strong>{guide?.name ?? state.buildName}</strong>
        <span>{guide ? `${formatClassKo(guide.class)} · 패시브 ${guide.passives?.length ?? 0} · 스킬 ${guide.skills?.length ?? 0} · 장비 안내 ${guide.inventory_slots?.length ?? 0} · 육성 구간 ${guide.level_intervals.length}`
          : `${formatClassKo(state.classId)} · Lv.${state.level} · 스킬 ${state.skills.length} · 장착 장비 ${Object.values(state.gear).filter(g => !isEmptyGearSlot(g)).length} · 무기 세트 ${state.activeWeaponSet ?? 1}`}</span>
      </section>
      {target === 'pob' && <p>긴 코드를 복사합니다. PoB2의 Import/Export Build에서 붙여넣고 Import to a new build → Import를 누르세요.</p>}
      {target === 'wlp' && <p>다른 수첩에서 여는 코드입니다. 장비와 계산 설정이 포함됩니다.</p>}
      {network && <section className="transfer-audience">
        <strong><ShieldCheck size={15}/> {target === 'public' ? '링크가 있으면 누구나 로그인 없이 볼 수 있어요.' :
          store.squadUser ? '파티원이 빌드를 볼 수 있어요.' : '로그인 전이라 이 기기의 임시 보드에만 남습니다.'}</strong>
        <div>작성자 · {store.squadUser?.displayName ?? '익명'}<br/>서버 · {store.serverUrl || '연결되지 않음'}</div>
        트리, 스킬, 장비와 계산 설정이 포함됩니다.
      </section>}
      {guide && <>
        <p>{target === 'passives' ? '패시브만 담습니다. 스킬과 장비는 포함되지 않습니다.' :
          '게임에서 따라 볼 안내 파일입니다. 장비 설명과 전투 설정이 게임 캐릭터에 자동 적용되지는 않습니다.'}</p>
        {store.isDesktop && <label>저장 위치
          <select className="select" value={downloads ? 'downloads' : 'planner'}
            onChange={e => { setDownloads(e.target.value === 'downloads'); setReplace(false); }}>
            <option value="planner" disabled={!store.buildPlannerDir}>게임 폴더</option>
            <option value="downloads">다운로드 폴더</option>
          </select>
          {inPlanner && <small>{store.buildPlannerDir}</small>}
        </label>}
        {existing && <label><input type="checkbox" checked={replace} onChange={e => setReplace(e.target.checked)}/>
          같은 이름의 원본을 교체합니다. 선택하지 않으면 번호를 붙여 사본을 저장합니다.</label>}
      </>}
      {source.notes && !request.guide && <label><input type="checkbox" checked={notes}
        onChange={e => setNotes(e.target.checked)}/> 개인 메모 포함 ({source.notes.length.toLocaleString()}자)</label>}
      {warnings.length > 0 && <details open><summary>옮기기 전에 확인할 내용 {warnings.length}건</summary>
        <ul>{warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></details>}
    </>}
    {(error || conversion.error) && <div className="a2ui-alert a2ui-alert-crimson" role="alert">{error || conversion.error}</div>}
    <footer className="road-actions">
      <button type="button" className="btn" disabled={busy} onClick={close}>{receipt || manual ? '닫기' : '취소'}</button>
      {!receipt && !manual && <button type="button" className="btn btn-primary" disabled={busy || !!conversion.error} onClick={() => void submit()}>
        {guide && <Download size={14}/>}{busy ? '처리 중…' : guide ? existing && replace ? '원본 교체 확인' : '새 파일로 저장' : labels[target]}
      </button>}
    </footer>
  </dialog>;
}

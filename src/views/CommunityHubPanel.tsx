import { buildForSharing } from '../engine/buildTransfer';
import { encodePob2BuildCode } from '../engine/pob2Engine';
import { GuideNotebook } from './GuideNotebook';
import { currentResults } from '../engine/calculationEvidence';
import { headlineDps, pobNum } from './build/pobFormat';
import { guideInfo } from '../engine/guideRank';
import { starterGoals, type StarterGoal } from '../ai/starterSimulation';
import { isCompleteBuildState } from '../engine/buildStateGuard';
import { resolveBuildPreset } from '../engine/buildPresetEngine';
import { loadFullPob2Bundle } from '../services/pob2DataLoader';
import { reviewBuild, useImportReview } from './build/ImportReview';
import { fingerprintOf } from '../store/usePobPrecise';
import { importUniversalBuildCode } from '../engine/pob2XmlCodec';
import { useCallback, useRef, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileCode2,
  GitFork,
  MessageSquare,
  Search,
  Send,
  Share2,
  ThumbsUp,
} from 'lucide-react';
import {
  CLASS_NAME_KO,
  CURATED_COMMUNITY_ENTRIES,
  formatAscendancyKo,
  formatClassKo,
} from '../data/curatedCommunityCatalog';
import { buildCreatorPublishPackage, type PublishAudience } from '../engine/guidePublishPackage';
import { encodePob2XmlCode } from '../engine/pob2XmlCodec';
import { isTauriRuntime, writeClipboard } from '../services/nativeBridge';
import { squadApi } from '../services/squadApi';
import type { AppStore } from '../store/useAppStore';
import type {
  CommunityBudgetTier,
  CommunityCommentRecord,
  CommunityEntryKind,
  CommunityEntryRecord,
} from '../types/poe2';

interface CommunityHubPanelProps {
  store: AppStore;
  initialSearchQuery?: string;
  onConsumeInitialQuery?: () => void;
}

const LOCAL_VOTES_STORAGE_KEY = 'wl.community.localVotes.v1';
const LOCAL_COMMENTS_STORAGE_KEY = 'wl.community.localComments.v1';

function loadLocalVotes(): Record<string, boolean> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(LOCAL_VOTES_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function loadLocalComments(): Record<string, CommunityCommentRecord[]> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(LOCAL_COMMENTS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, CommunityCommentRecord[]>) : {};
  } catch {
    return {};
  }
}

const KIND_LABELS: Record<CommunityEntryKind, string> = {
  build: '빌드',
  craft_recipe: '제작 레시피',
  regex: '상점·창고 검색어',
  cheat_note: '치트시트 메모',
};

const BUDGET_LABELS: Record<CommunityBudgetTier, string> = {
  starter: '스타터',
  budget: '가성비',
  mid: '중자본',
  endgame: '엔드게임',
};

function fmtNum(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '—';
  return Math.round(val).toLocaleString('ko-KR');
}

const DEFAULT_LOCAL_SERVER_RE = /^https?:\/\/(127\.0\.0\.1|localhost):8787\/?$/i;

function isUnconfiguredDefaultLocalServer(serverUrl: string | undefined): boolean {
  if (!serverUrl) return true;
  if (typeof window === 'undefined') return false;
  const clean = serverUrl.trim().replace(/\/+$/, '');
  if (!clean) return true;
  if (!DEFAULT_LOCAL_SERVER_RE.test(clean)) return false;
  const origin = window.location.origin.replace(/\/+$/, '');
  if (origin === clean) return false;
  try {
    if (window.localStorage.getItem('wraeclast_server_url')) return false;
  } catch {
    // Restricted storage -> treat as unconfigured default
  }
  return true;
}

export function CommunityHubPanel({ store, initialSearchQuery = '', onConsumeInitialQuery }: CommunityHubPanelProps) {
  const {requestReview,reviewDialog}=useImportReview();
  const generation=useRef(0);
  const [author,setAuthor]=useState('');
  const [patch,setPatch]=useState('');
  const [difficulty,setDifficulty]=useState('');
  const [goal,setGoal]=useState<StarterGoal|''>('');
  const [kindFilter, setKindFilter] = useState<CommunityEntryKind | 'all'>('all');
  const [leagueFilter, setLeagueFilter] = useState<string>('all');
  const [classFilter, setClassFilter] = useState<string>('all');
  const [budgetFilter, setBudgetFilter] = useState<CommunityBudgetTier | 'all'>('all');
  const [sortBy, setSortBy] = useState<'popular' | 'newest' | 'views' | 'dps'>('popular');
  const [searchQuery, setSearchQuery] = useState<string>(initialSearchQuery);

  useEffect(() => {
    if (!initialSearchQuery) return;
    setSearchQuery(initialSearchQuery);
    onConsumeInitialQuery?.();
  }, [initialSearchQuery, onConsumeInitialQuery]);

  const [serverEntries, setServerEntries] = useState<CommunityEntryRecord[]>([]);
  const [serverConnected, setServerConnected] = useState<boolean>(false);
  const [loadingServer, setLoadingServer] = useState<boolean>(false);
  const [localVotes, setLocalVotes] = useState<Record<string, boolean>>(loadLocalVotes);
  const [serverVotedIds, setServerVotedIds] = useState<Record<string, boolean>>({});
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);
  const [detailComments, setDetailComments] = useState<CommunityCommentRecord[]>([]);
  const [localComments, setLocalComments] = useState<Record<string, CommunityCommentRecord[]>>(loadLocalComments);
  const [commentDraft, setCommentDraft] = useState<string>('');
  const [commentBusy, setCommentBusy] = useState<boolean>(false);

  // Publish / Fork form state
  const [includePrivate, setIncludePrivate] = useState(false);
  const [confirmedAudience, setConfirmedAudience] = useState(false);
  const publicBuild = useMemo(() => buildForSharing(store.pob2State, includePrivate), [store.pob2State, includePrivate]);
  const [showPublishBox, setShowPublishBox] = useState<boolean>(false);
  const [publishTitle, setPublishTitle] = useState<string>(() => store.pob2State?.buildName ?? '');
  const [publishSubtitle, setPublishSubtitle] = useState<string>('');
  const [publishTagsDraft, setPublishTagsDraft] = useState<string>('1.0, 스타터');
  const [publishBudget, setPublishBudget] = useState<CommunityBudgetTier>('starter');
  const [forkedFromId, setForkedFromId] = useState<string | null>(null);
  const [publishBusy, setPublishBusy] = useState<boolean>(false);
  const [shareLinkBusy, setShareLinkBusy] = useState<boolean>(false);
  const [lastCreatedShareUrl, setLastCreatedShareUrl] = useState<string | null>(null);

  // Creator 1-click publish package state
  const [audience, setAudience] = useState<PublishAudience>('inven');
  const [pob2XmlSnippet, setPob2XmlSnippet] = useState<string | null>(null);
  const [copiedPkg, setCopiedPkg] = useState<boolean>(false);

  const canAutoCallServer = Boolean(
    store.serverUrl && (store.squadToken || isTauriRuntime() || !isUnconfiguredDefaultLocalServer(store.serverUrl)),
  );

  const loadServerEntries = useCallback(async () => {
    const request=++generation.current;
    setServerEntries([]);
    if (!canAutoCallServer) { setServerConnected(false); setLoadingServer(false); return; }
    setLoadingServer(true);
    try {
      const res = await squadApi.listCommunityEntries(store.serverUrl, {
        kind: kindFilter,
        league: leagueFilter,
        classId: classFilter,
        budgetTier: budgetFilter,
        q: searchQuery,
        sort: sortBy,
        limit: 60,
      });
      if(request!==generation.current) return;
      setServerEntries(res.entries.map(entry=>({...entry,isCurated:false})));
      setServerConnected(true);
    } catch {
      if(request===generation.current) setServerConnected(false);
    } finally {
      if(request===generation.current) setLoadingServer(false);
    }
  }, [canAutoCallServer, store.serverUrl, kindFilter, leagueFilter, classFilter, budgetFilter, searchQuery, sortBy]);

  useEffect(() => {
    void loadServerEntries();
  }, [loadServerEntries]);

  const filteredCurated = useMemo(() => {
    let list = [...CURATED_COMMUNITY_ENTRIES];
    if (kindFilter !== 'all') list = list.filter((e) => e.kind === kindFilter);
    if (leagueFilter !== 'all') list = list.filter((e) => e.league.toLowerCase() === leagueFilter.toLowerCase());
    if (classFilter !== 'all') list = list.filter((e) => e.classId.toLowerCase() === classFilter.toLowerCase());
    if (budgetFilter !== 'all') list = list.filter((e) => e.budgetTier === budgetFilter);
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      const terms = q.split(/\s+/).filter(Boolean);
      list = list.filter((e) => {
        const hay = [
          e.title,
          e.subtitle,
          e.mainSkill,
          e.classId,
          formatClassKo(e.classId),
          e.ascendancyId,
          formatAscendancyKo(e.ascendancyId),
          e.authorName,
          ...e.tags,
        ]
          .join(' ')
          .toLowerCase();
        return terms.every((t) => hay.includes(t));
      });
    }
    return list;
  }, [kindFilter, leagueFilter, classFilter, budgetFilter, searchQuery]);

  const mergedEntries = useMemo(() => {
    const map = new Map<string, CommunityEntryRecord>();
    for (const entry of serverEntries) map.set(entry.id, entry);
    for (const entry of filteredCurated) {
      if (!map.has(entry.id)) map.set(entry.id, entry);
    }
    const list = [...map.values()].filter(e =>
      e.authorName.toLowerCase().includes(author.trim().toLowerCase()) && (e.patch??'').startsWith(patch.trim()) &&
      (!goal || e.kind==='build') && (!difficulty || guideInfo(e,goal||'easy').difficulty===difficulty));

    list.sort((a, b) => {
      if(goal) {
        const rank=guideInfo(b,goal).score-guideInfo(a,goal).score;
        if(rank) return rank;
      }
      const aVotes = a.votesCount + (localVotes[a.id] ? 1 : 0);
      const bVotes = b.votesCount + (localVotes[b.id] ? 1 : 0);
      if (sortBy === 'newest') return b.createdAt.localeCompare(a.createdAt);
      if (sortBy === 'views') return b.views - a.views || bVotes - aVotes;
      if (sortBy === 'dps') return Number(b.metrics?.dps ?? 0) - Number(a.metrics?.dps ?? 0) || bVotes - aVotes;
      return bVotes - aVotes || b.views - a.views;
    });
    return list;
  }, [serverEntries, filteredCurated, localVotes, sortBy, author, patch, difficulty, goal]);

  const selectedEntry = useMemo(
    () => mergedEntries.find((e) => e.id === selectedEntryId) ?? null,
    [mergedEntries, selectedEntryId],
  );

  useEffect(() => {
    setCommentDraft('');
    if (!selectedEntryId || selectedEntryId.startsWith('curated-')) {
      setDetailComments([]);
      return;
    }
    let cancelled = false;
    void squadApi
      .getCommunityEntry(store.serverUrl, selectedEntryId)
      .then((res) => {
        if (!cancelled) setDetailComments(res.comments);
      })
      .catch(() => {
        if (!cancelled) setDetailComments([]);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedEntryId, store.serverUrl]);

  useEffect(() => {
    if (showPublishBox && !forkedFromId && store.pob2State?.buildName) {
      setPublishTitle(store.pob2State.buildName);
    }
  }, [showPublishBox, forkedFromId, store.pob2State?.buildName]);

  useEffect(() => {
    setIncludePrivate(false);
    setConfirmedAudience(false);
  }, [showPublishBox, store.pob2State, store.officialBuildGuide, store.serverUrl, store.squadUser?.id]);

  useEffect(() => {
    setConfirmedAudience(false);
    setPob2XmlSnippet(null);
    setLastCreatedShareUrl(null);
    if (!showPublishBox || !publicBuild) return;
    let cancelled = false;
    void encodePob2XmlCode(publicBuild, store.pob2Bundle)
      .then((code) => {
        if (!cancelled) setPob2XmlSnippet(code || null);
      })
      .catch(() => {
        if (!cancelled) setPob2XmlSnippet(null);
      });
    return () => {
      cancelled = true;
    };
  }, [showPublishBox, publicBuild, store.pob2Bundle, store.serverUrl, store.squadUser?.id]);

  const resetAllFilters = () => {
    setKindFilter('all');
    setLeagueFilter('all');
    setClassFilter('all');
    setBudgetFilter('all');
    setSearchQuery('');
    setAuthor('');
    setPatch('');
    setDifficulty('');
    setGoal('');
  };
  const hasActiveFilter =
    kindFilter !== 'all' ||
    leagueFilter !== 'all' ||
    classFilter !== 'all' ||
    budgetFilter !== 'all' ||
    Boolean(searchQuery.trim() || author.trim() || patch.trim() || difficulty || goal);

  const creatorPackage = useMemo(() => {
    if (!store.pob2State || !store.pob2Report) return null;
    return buildCreatorPublishPackage(publicBuild, store.pob2Report, {
      bundle: store.pob2Bundle,
      preciseView: store.pobPrecise?.view ?? null,
      shareUrl: lastCreatedShareUrl,
      pob2Code: pob2XmlSnippet,
      wlp2Code: encodePob2BuildCode(publicBuild),
      guideFileName: includePrivate && store.officialBuildGuide?.name ? `${store.officialBuildGuide.name}.build` : null,
      league: store.selectedLeague ?? 'Conquerors of Wraeclast',
      audience,
    });
  }, [
    store,
    lastCreatedShareUrl,
    publicBuild,
    includePrivate,
    pob2XmlSnippet,
    audience,
  ]);

  const handleVote = async (entry: CommunityEntryRecord) => {
    if (entry.isCurated) {
      setLocalVotes((prev) => {
        const next = { ...prev, [entry.id]: !prev[entry.id] };
        try { window.localStorage.setItem(LOCAL_VOTES_STORAGE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
        return next;
      });
      return;
    }
    try {
      const res = await squadApi.voteCommunityEntry(store.serverUrl, entry.id, store.squadToken || undefined);
      setServerEntries((prev) =>
        prev.map((item) => (item.id === entry.id ? { ...item, votesCount: res.votesCount } : item)),
      );
      setServerVotedIds((prev) => ({ ...prev, [entry.id]: Boolean(res.voted) }));
      store.pushToast('jade', res.voted ? '추천 반영 완료' : '추천 취소', entry.title);
    } catch (err) {
      store.pushToast('crimson', '추천 실패', err instanceof Error ? err.message : String(err));
    }
  };

  const handleApplyEntry = async (entry: CommunityEntryRecord) => {
    const p = entry.payload ?? {};
    if (entry.kind === 'build') {
      try {
        const preset=guideInfo(entry,'easy').preset;
        const warnings:string[]=[];
        let state=isCompleteBuildState(p.pob2State) ? p.pob2State : undefined;
        if(preset) {
          const bundle=store.pob2Bundle?.tree.version==='1_0' ? store.pob2Bundle : await loadFullPob2Bundle('1_0');
          const resolved=resolveBuildPreset(bundle.tree,preset);
          state=resolved.state;
          warnings.push(...resolved.missingPassives,...resolved.missingAscendancy);
        } else if (!state && (p.code || p.pob2Code)) {
          const decoded=await importUniversalBuildCode(String(p.code??p.pob2Code),store.pob2Bundle);
          if(decoded) {state=decoded.state;warnings.push(...(decoded.warnings??[]));}
        }
        if(state){
          const draft=await reviewBuild('커뮤니티',state,warnings,store.pob2Bundle);
          requestReview(draft.review,()=>{
            if (store.canCreateBuildInVault && !store.canCreateBuildInVault()) {
              store.pushToast('gold', '보관함이 가득 찼습니다 (최대 50개)', '기존 빌드를 삭제한 뒤 다시 시도해 주세요.');
              return;
            }
            if (store.isDemoDataActive) store.clearDemoData();
            store.createBlankBuildInVault(draft.state.buildName,draft.state);
          });
          return;
        }
      } catch {store.pushToast('gold','빌드 확인 실패','원본과 패치를 확인하세요.'); return;}
      store.pushToast('gold', '빌드 요약 확인', `${entry.title} — 상세 패널에서 스펙과 가이드를 확인하세요.`);
      setSelectedEntryId(entry.id);
      return;
    }

    if (entry.kind === 'regex') {
      const regex = String(p.regex ?? '');
      if (regex) {
        const ok = await writeClipboard(regex);
        store.saveRegexQuickslot?.({
          nameKo: String(p.nameKo ?? entry.title),
          mode: (p.mode as 'waystone' | 'vendor' | 'tablet') ?? 'waystone',
          clientLang: (p.clientLang as 'ko' | 'en') ?? 'ko',
          regex,
        });
        if (!ok) {
          store.pushToast('gold', '검색어 퀵슬롯에 저장됨 (클립보드 복사 실패)', '상점/보관함 검색어 탭에서 직접 복사해 주세요.');
        }
      }
      return;
    }

    if (entry.kind === 'craft_recipe') {
      const text = String(p.recipe ?? (Array.isArray(p.steps) ? p.steps.join('\n') : entry.subtitle));
      const ok = await writeClipboard(text);
      store.pushToast(
        ok ? 'jade' : 'crimson',
        ok ? '크래프팅 레시피 복사 완료' : '크래프팅 레시피 복사 실패',
        ok ? entry.title : '클립보드 권한을 확인하거나 상세 패널에서 직접 복사해 주세요.',
      );
      return;
    }

    if (entry.kind === 'cheat_note') {
      const note = String(p.note ?? entry.subtitle);
      const ok = await writeClipboard(note);
      store.pushToast(
        ok ? 'jade' : 'crimson',
        ok ? '치트시트 메모 복사 완료' : '치트시트 메모 복사 실패',
        ok ? entry.title : '클립보드 권한을 확인하거나 상세 패널에서 직접 복사해 주세요.',
      );
    }
  };

  const handleStartFork = (entry: CommunityEntryRecord) => {
    setForkedFromId(entry.id);
    setPublishTitle(`[포크] ${entry.title}`.slice(0, 100));
    setPublishSubtitle(entry.subtitle);
    setPublishTagsDraft(entry.tags.join(', '));
    setPublishBudget(entry.budgetTier);
    setShowPublishBox(true);
  };

  const handlePublishBuild = async () => {
    if (!store.pob2State || !store.pob2Report || publishBusy) return;
    const title = publishTitle.trim() || store.pob2State.buildName;
    if (!title) return;
    setPublishBusy(true);
    try {
      const pob2Code = await encodePob2XmlCode(publicBuild, store.pob2Bundle).catch(() => null);
      const wlp2Code = encodePob2BuildCode(publicBuild);
      const tags = publishTagsDraft
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      const activeSetup =
        store.pob2State.skills.find((s) => s.id === store.pob2State.activeSkillSetupId) ??
        store.pob2State.skills[0];

      const precise = currentResults(store.pobPrecise?.view);
      const precisePlayer = precise?.player ?? null;
      const publishedMetrics = precisePlayer
        ? {
            dps: Math.round(headlineDps(precisePlayer, precise?.mainSkill.isMinion ? precise.minion : null).value ?? 0),
            ehp: Math.round(pobNum(precisePlayer, 'TotalEHP') ?? 0),
            life: Math.round(pobNum(precisePlayer, 'Life') ?? 0),
            es: Math.round(pobNum(precisePlayer, 'EnergyShield') ?? 0),
            eleResPct: Math.round(
              Math.min(
                pobNum(precisePlayer, 'FireResist') ?? 0,
                pobNum(precisePlayer, 'ColdResist') ?? 0,
                pobNum(precisePlayer, 'LightningResist') ?? 0,
              ),
            ),
            chaosResPct: Math.round(pobNum(precisePlayer, 'ChaosResist') ?? 0),
            physMaxHit: Math.round(pobNum(precisePlayer, 'PhysicalMaximumHitTaken') ?? 0),
            eleMaxHit: Math.round(
              Math.min(
                pobNum(precisePlayer, 'FireMaximumHitTaken') ?? 0,
                pobNum(precisePlayer, 'ColdMaximumHitTaken') ?? 0,
                pobNum(precisePlayer, 'LightningMaximumHitTaken') ?? 0,
              ),
            ),
            spirit: Math.round(pobNum(precisePlayer, 'Spirit') ?? 0),
            completeDpsAvailable: true,
          }
        : store.pob2Report.calculation.completeDpsAvailable
          ? {
              dps: store.pob2Report.effectiveDps,
              ehp: store.pob2Report.overallEhp,
              life: store.pob2Report.totalLife,
              es: store.pob2Report.totalEs,
              eleResPct: store.pob2Report.eleResPct,
              chaosResPct: store.pob2Report.chaosResPct,
              physMaxHit: store.pob2Report.physMaxHit,
              eleMaxHit: store.pob2Report.eleMaxHit,
              spirit: store.pob2Report.totalSpirit,
              completeDpsAvailable: true,
            }
          : { completeDpsAvailable: false };

      const res = await squadApi.createCommunityEntry(
        store.serverUrl,
        {
          kind: 'build',
          league: store.selectedLeague || 'Conquerors of Wraeclast',
          patch: store.pob2State.patchMode === '0.5' ? '0.5' : '1.0.0',
          title,
          subtitle:
            publishSubtitle.trim() ||
            `${formatClassKo(store.pob2State.classId)} · ${formatAscendancyKo(store.pob2State.ascendancyId)} Lv.${store.pob2State.level}`,
          authorName: store.squadUser?.displayName || '익명 유배자',
          classId: store.pob2State.classId,
          ascendancyId: store.pob2State.ascendancyId,
          mainSkill: activeSetup?.nameKo ?? '',
          tags,
          budgetTier: publishBudget,
          metrics: publishedMetrics,
          payload: {
            code: wlp2Code,
            pob2Code: pob2Code || wlp2Code,
            pob2State: publicBuild,
            ...(includePrivate ? { guide: store.officialBuildGuide } : {}),
          },
          forkedFromId,
        },
        store.squadToken || undefined,
      );
      setServerEntries((prev) => [res.entry, ...prev]);
      setServerConnected(true);
      setForkedFromId(null);
      store.pushToast('jade', '커뮤니티 허브 등록 완료', res.entry.title);
    } catch (err) {
      store.pushToast(
        'crimson',
        '커뮤니티 서버 등록 실패',
        `${err instanceof Error ? err.message : String(err)} (서버 연결 상태를 확인하세요)`,
      );
    } finally {
      setPublishBusy(false);
    }
  };

  const handleGenerateShareAndPackage = async () => {
    if (!store.pob2State || !store.pob2Report || shareLinkBusy) return;
    setShareLinkBusy(true);
    try {
    const pob2Code = await encodePob2XmlCode(publicBuild, store.pob2Bundle).catch(() => null);

    const activeSetup =
      store.pob2State.skills.find((s) => s.id === store.pob2State.activeSkillSetupId) ?? store.pob2State.skills[0];
    const precise = currentResults(store.pobPrecise?.view);
    const precisePlayer = precise?.player ?? null;
    const shortMetrics = precisePlayer
      ? {
          dps: Math.round(headlineDps(precisePlayer, precise?.mainSkill.isMinion ? precise.minion : null).value ?? 0),
          ehp: Math.round(pobNum(precisePlayer, 'TotalEHP') ?? 0),
          life: Math.round(pobNum(precisePlayer, 'Life') ?? 0),
          es: Math.round(pobNum(precisePlayer, 'EnergyShield') ?? 0),
          eleResPct: Math.round(
            Math.min(
              pobNum(precisePlayer, 'FireResist') ?? 0,
              pobNum(precisePlayer, 'ColdResist') ?? 0,
              pobNum(precisePlayer, 'LightningResist') ?? 0,
            ),
          ),
          chaosResPct: Math.round(pobNum(precisePlayer, 'ChaosResist') ?? 0),
          maxHit: Math.round(
            Math.min(
              pobNum(precisePlayer, 'FireMaximumHitTaken') ?? 0,
              pobNum(precisePlayer, 'ColdMaximumHitTaken') ?? 0,
              pobNum(precisePlayer, 'LightningMaximumHitTaken') ?? 0,
            ),
          ),
          completeDpsAvailable: true,
        }
      : store.pob2Report.calculation.completeDpsAvailable
        ? {
            dps: store.pob2Report.effectiveDps,
            ehp: store.pob2Report.overallEhp,
            life: store.pob2Report.totalLife,
            es: store.pob2Report.totalEs,
            eleResPct: store.pob2Report.eleResPct,
            chaosResPct: store.pob2Report.chaosResPct,
            maxHit: store.pob2Report.eleMaxHit,
            completeDpsAvailable: true,
          }
        : { completeDpsAvailable: false };
    const url = await store.createPublicShortLink(
      'build',
      store.pob2State.buildName,
      `${formatClassKo(store.pob2State.classId)} · ${formatAscendancyKo(store.pob2State.ascendancyId)} Lv.${store.pob2State.level}`,
      {
        code: encodePob2BuildCode(publicBuild),
        pob2Code: pob2Code || encodePob2BuildCode(publicBuild),
        league: store.selectedLeague || 'Conquerors of Wraeclast',
        patch: store.pob2State.patchMode === '0.5' ? '0.5' : '1.0.0',
        classId: store.pob2State.classId,
        classKo: formatClassKo(store.pob2State.classId),
        ascendancyId: store.pob2State.ascendancyId,
        ascendancyKo: formatAscendancyKo(store.pob2State.ascendancyId),
        mainSkill: activeSetup?.nameKo ?? '',
        metrics: shortMetrics,
        gear: Object.values(store.pob2State.gear)
          .filter((g) => g.nameKo && g.nameKo !== '비움')
          .map((g) => ({
            slotKo: g.slotKo,
            nameKo: g.nameKo,
            baseType: g.baseType,
            modLines: g.modLines.slice(0, 4),
          })),
        ...(includePrivate ? { guide: store.officialBuildGuide } : {}),
      },
    );
    if (url) setLastCreatedShareUrl(url);
    } finally {
      setShareLinkBusy(false);
    }
  };

  const handleCopyMarkdownPackage = async () => {
    if (!creatorPackage) return;
    const ok = await writeClipboard(creatorPackage.markdown);
    if (!ok) {
      store.pushToast('crimson', '마크다운 복사 실패', '위 텍스트 영역에서 직접 선택해 복사하세요.');
      return;
    }
    setCopiedPkg(true);
    store.pushToast('jade', '공략 마크다운 복사 완료', '디시·인벤·유튜브에 바로 붙여넣을 수 있습니다.');
    window.setTimeout(() => setCopiedPkg(false), 1800);
  };

  const handleSubmitComment = async () => {
    if (!selectedEntry || commentBusy) return;
    const body = commentDraft.trim();
    if (!body) return;
    if (selectedEntry.isCurated) {
      const localCmt: CommunityCommentRecord = {
        id: `cc-local-${Date.now()}`,
        entryId: selectedEntry.id,
        authorName: store.squadUser?.displayName || '나 (이 기기 메모)',
        body: body.slice(0, 500),
        createdAt: new Date().toISOString(),
      };
      setLocalComments((prev) => {
        const next = {
          ...prev,
          [selectedEntry.id]: [...(prev[selectedEntry.id] ?? []), localCmt],
        };
        try { window.localStorage.setItem(LOCAL_COMMENTS_STORAGE_KEY, JSON.stringify(next)); } catch { /* ignore */ }
        return next;
      });
      setCommentDraft('');
      return;
    }
    setCommentBusy(true);
    try {
      const res = await squadApi.addCommunityComment(
        store.serverUrl,
        selectedEntry.id,
        { authorName: store.squadUser?.displayName || '익명 유배자', body },
        store.squadToken || undefined,
      );
      setDetailComments((prev) => [...prev, res.comment]);
      setCommentDraft('');
    } catch (err) {
      store.pushToast('crimson', '댓글 등록 실패', err instanceof Error ? err.message : String(err));
    } finally {
      setCommentBusy(false);
    }
  };

  const activeComments = selectedEntry
    ? selectedEntry.isCurated
      ? (localComments[selectedEntry.id] ?? [])
      : detailComments
    : [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {reviewDialog}
      <section className="panel">
        <div className="panel-header" style={{ flexWrap: 'wrap', gap: 10 }}>
          <div>
            <h2 className="panel-title">1.0 커뮤니티 빌드 · 크래프팅 · 정규식 허브</h2>
            <span className="panel-hint">
              {serverConnected
                ? `서버 허브 + 내장 1.0 큐레이션 ${mergedEntries.length}건`
                : `오프라인 1.0 큐레이션 카탈로그 ${mergedEntries.length}건 (서버 연결 시 실시간 등록·투표 동기화)`}
            </span>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => setShowPublishBox((v) => !v)}
            >
              <FileCode2 size={13} />
              {showPublishBox ? '공략 발행 · 등록 패널 닫기' : '1클릭 공략 패키지 · 빌드 등록'}
            </button>
          </div>
        </div>

        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <details open={store.displayPrefs?.uiMode === 'expert'}>
            <summary style={{ cursor: 'pointer', fontSize: 12.5, color: 'var(--text-secondary)' }}>
              상세 필터 (작성자 · 패치 · 난이도 · 목표별 티어)
            </summary>
            <div className="road-actions" style={{ marginTop: 8 }}>
              <input className="input" aria-label="가이드 작성자" placeholder="작성자" value={author} onChange={e=>setAuthor(e.target.value)}/>
              <input className="input" aria-label="가이드 패치" placeholder="패치 예) 1.0" value={patch} onChange={e=>setPatch(e.target.value)}/>
              <select className="select" aria-label="가이드 난이도" value={difficulty} onChange={e=>setDifficulty(e.target.value)}>
                <option value="">모든 난이도</option>{['입문','보통','숙련','미평가'].map(d=><option key={d}>{d}</option>)}
              </select>
              <select className="select" aria-label="목표별 티어" value={goal} onChange={e=>setGoal(e.target.value as StarterGoal|'')}>
                <option value="">목표별 티어 보기</option>{Object.entries(starterGoals).map(([k,v])=><option value={k} key={k}>{v}</option>)}
              </select>
            </div>
          </details>
          <small>내장 예시의 추천·조회·성능 수치는 편집용 예시입니다. 서버 등록 자료와 구분해 보세요.</small>
          {goal && <p>현행 스타터 편집 점수의 첫 항목 5~1점은 S~D입니다. 동점은 표시된 다음 항목 순으로 정렬합니다. 편의 4점 이상은 입문, 3점은 보통입니다. 실제 승률이나 래더 순위와 무관합니다.</p>}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} role="tablist" aria-label="커뮤니티 카테고리 필터">
            {(['all', 'build', 'craft_recipe', 'regex', 'cheat_note'] as const).map((k) => (
              <button
                key={k}
                type="button"
                role="tab"
                aria-selected={kindFilter === k}
                className={`filter-chip ${kindFilter === k ? 'active' : ''}`}
                onClick={() => setKindFilter(k)}
              >
                {k === 'all' ? '전체' : KIND_LABELS[k]}
              </button>
            ))}
          </div>

          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <div style={{ position: 'relative', flex: '1 1 220px' }}>
              <Search
                size={14}
                style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }}
              />
              <input
                className="input"
                style={{ width: '100%', paddingLeft: 30, fontSize: 13 }}
                aria-label="커뮤니티 허브 검색"
                placeholder="빌드, 전직, 스킬, 태그, 작성자 검색 (한글/영문)"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            <select
              className="input"
              aria-label="리그 필터"
              style={{ width: 'auto', maxWidth: '100%', fontSize: 12.5 }}
              value={leagueFilter}
              onChange={(e) => setLeagueFilter(e.target.value)}
            >
              <option value="all">모든 리그</option>
              {(store.availableLeagues ?? [{ slug: 'Conquerors of Wraeclast', labelKo: '정복자 리그 1.0' }]).map((lg) => (
                <option key={lg.slug} value={lg.slug}>
                  {lg.labelKo}
                </option>
              ))}
            </select>

            <select
              className="input"
              aria-label="직업 필터"
              style={{ width: 'auto', maxWidth: '100%', fontSize: 12.5 }}
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value)}
            >
              <option value="all">모든 직업</option>
              {Object.entries(CLASS_NAME_KO).map(([id, ko]) => (
                <option key={id} value={id}>
                  {ko} ({id})
                </option>
              ))}
            </select>

            <select
              className="input"
              aria-label="예산 티어 필터"
              style={{ width: 'auto', maxWidth: '100%', fontSize: 12.5 }}
              value={budgetFilter}
              onChange={(e) => setBudgetFilter(e.target.value as CommunityBudgetTier | 'all')}
            >
              <option value="all">모든 예산</option>
              {(['starter', 'budget', 'mid', 'endgame'] as const).map((tier) => (
                <option key={tier} value={tier}>
                  {BUDGET_LABELS[tier]}
                </option>
              ))}
            </select>

            <select
              className="input"
              aria-label="정렬 기준"
              style={{ width: 'auto', maxWidth: '100%', fontSize: 12.5 }}
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'popular' | 'newest' | 'views' | 'dps')}
            >
              <option value="popular">인기순</option>
              <option value="newest">최신순</option>
              <option value="views">조회수순</option>
              <option value="dps">표시 DPS순</option>
            </select>
            {hasActiveFilter && (
              <button type="button" className="btn btn-sm btn-ghost" onClick={resetAllFilters}>
                필터 초기화
              </button>
            )}
          </div>
        </div>
      </section>

      {showPublishBox && (
        <div className="two-col-split">
          <section className="panel">
            <div className="panel-header">
              <h3 className="panel-title">
                {forkedFromId ? '커뮤니티 빌드 포크 등록' : '현재 빌드 커뮤니티 허브 등록'}
              </h3>
              {forkedFromId && (
                <button type="button" className="btn btn-sm" onClick={() => setForkedFromId(null)}>
                  포크 해제
                </button>
              )}
            </div>
            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
              <label className="calc-field">
                제목
                <input
                  className="input"
                  value={publishTitle}
                  onChange={(e) => setPublishTitle(e.target.value)}
                  placeholder="예: 1.0 바라쉬타 진 명령 스타터 (T15 검증)"
                />
              </label>
              <label className="calc-field">
                한 줄 요약
                <input
                  className="input"
                  value={publishSubtitle}
                  onChange={(e) => setPublishSubtitle(e.target.value)}
                  placeholder="핵심 메커닉이나 운영 팁을 적으세요"
                />
              </label>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <label className="calc-field" style={{ flex: '1 1 180px', minWidth: 0 }}>
                  태그 (쉼표 구분)
                  <input
                    className="input"
                    value={publishTagsDraft}
                    onChange={(e) => setPublishTagsDraft(e.target.value)}
                  />
                </label>
                <label className="calc-field" style={{ minWidth: 0 }}>
                  예산 티어
                  <select
                    className="input"
                    value={publishBudget}
                    onChange={(e) => setPublishBudget(e.target.value as CommunityBudgetTier)}
                  >
                    {(['starter', 'budget', 'mid', 'endgame'] as const).map((tier) => (
                      <option key={tier} value={tier}>
                        {BUDGET_LABELS[tier]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="sub-card" style={{ display: 'grid', gap: 8, overflowWrap: 'anywhere' }}>
                <strong>공개 범위 확인</strong>
                <span>{store.squadUser?.displayName || '익명 유배자'} · {store.serverUrl}</span>
                <label><input type="checkbox" checked={includePrivate} onChange={e => setIncludePrivate(e.target.checked)} /> 개인 메모와 현재 가이드 편집본도 포함</label>
                <label><input type="checkbox" checked={confirmedAudience} onChange={e => setConfirmedAudience(e.target.checked)} /> 등록한 자료와 공개 링크는 로그인 없이 볼 수 있음을 확인했습니다.</label>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  disabled={!confirmedAudience || publishBusy || !publishTitle.trim() || !serverConnected}
                  title={!serverConnected ? '커뮤니티 서버 연결 후 등록할 수 있습니다.' : undefined}
                  onClick={() => void handlePublishBuild()}
                >
                  <Send size={13} />
                  {publishBusy ? '등록 중...' : '커뮤니티에 등록'}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={!confirmedAudience || shareLinkBusy || !serverConnected}
                  title={!serverConnected ? '서버 연결 후 단축 웹 프리뷰 링크를 생성할 수 있습니다.' : undefined}
                  onClick={() => void handleGenerateShareAndPackage()}
                >
                  <Share2 size={13} />
                  {shareLinkBusy ? '공유 링크 생성 중…' : '웹 프리뷰(/b/...) + 패키지 생성'}
                </button>
              </div>
              {!serverConnected && (
                <div className="panel-hint" role="status" style={{ fontSize: 12 }}>
                  현재 오프라인 모드입니다. 커뮤니티 서버에 연결하면 직접 등록 및 단축 링크 생성이 가능하며, 오프라인에서도 오른쪽 1클릭 공략 마크다운 패키지를 바로 복사해 공유할 수 있습니다.
                </div>
              )}
              {lastCreatedShareUrl && (
                <div style={{ fontSize: 12.5, color: 'var(--jade)' }}>
                  생성된 웹 프리뷰: <span className="mono">{lastCreatedShareUrl}</span>
                </div>
              )}
            </div>
          </section>

          <section className="panel" style={{ minWidth: 0, maxWidth: '100%' }}>
            <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
              <h3 className="panel-title">1클릭 공략 발행 패키지 (디시 · 인벤 · 유튜브)</h3>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                {(['inven', 'dcinside', 'youtube'] as const).map((aud) => (
                  <button
                    key={aud}
                    type="button"
                    className={`filter-chip ${audience === aud ? 'active' : ''}`}
                    onClick={() => setAudience(aud)}
                  >
                    {aud === 'inven' ? '인벤' : aud === 'dcinside' ? '디시인사이드' : '유튜브'}
                  </button>
                ))}
              </div>
            </div>
            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
              {creatorPackage ? (
                <>
                  <textarea
                    className="textarea mono"
                    rows={9}
                    readOnly
                    aria-label="공략 발행 패키지 마크다운"
                    value={creatorPackage.markdown}
                  />
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span style={{ fontSize: 12, color: 'var(--text-muted)', minWidth: 0, overflowWrap: 'anywhere' }}>
                      {creatorPackage.headline}
                    </span>
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => void handleCopyMarkdownPackage()}
                    >
                      {copiedPkg ? <Check size={13} /> : <Copy size={13} />}
                      {copiedPkg ? '복사됨' : '마크다운 복사'}
                    </button>
                  </div>
                </>
              ) : (
                <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                  현재 빌드 데이터가 없어 패키지를 생성할 수 없습니다.
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      <div className={selectedEntry ? 'two-col-split' : undefined} style={{ minWidth: 0, maxWidth: '100%' }}>
        <section className="panel" style={{ minWidth: 0, maxWidth: '100%' }}>
          <div className="panel-header" style={{ flexWrap: 'wrap', gap: 8 }}>
            <h3 className="panel-title">
              등록 목록 ({mergedEntries.length}건)
            </h3>
            {loadingServer && <span className="panel-hint">서버 동기화 중...</span>}
          </div>

          <div style={{ minWidth: 0, maxWidth: '100%' }}>
            {mergedEntries.length === 0 ? (
              <div style={{ padding: '28px 16px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13, display: 'grid', gap: 10, justifyItems: 'center' }}>
                <span>조건에 맞는 커뮤니티 항목이 없습니다. 필터를 초기화해 보세요.</span>
                {hasActiveFilter && (
                  <button type="button" className="btn btn-sm btn-primary" onClick={resetAllFilters}>
                    필터 초기화
                  </button>
                )}
              </div>
            ) : (
              mergedEntries.map((entry) => {
                const voteTotal = entry.votesCount + (localVotes[entry.id] ? 1 : 0);
                const isSelected = selectedEntryId === entry.id;
                return (
                  <div
                    key={entry.id}
                    className="step-row"
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      gap: 10,
                      minWidth: 0,
                      maxWidth: '100%',
                      background: isSelected ? 'var(--gold-dim)' : undefined,
                    }}
                  >
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: '1 1 240px', minWidth: 0, maxWidth: '100%' }}>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', minWidth: 0, maxWidth: '100%' }}>
                        <span className={`meta-chip ${entry.kind === 'build' ? 'meta-chip-gold' : entry.kind === 'regex' ? 'meta-chip-jade' : ''}`}>
                          {KIND_LABELS[entry.kind]}
                        </span>
                        <span className="meta-chip">{BUDGET_LABELS[entry.budgetTier]}</span>
                        {entry.classId && (
                          <span className="meta-chip">
                            {formatClassKo(entry.classId)} · {formatAscendancyKo(entry.ascendancyId || entry.classId)}
                          </span>
                        )}
                        {entry.isCurated && <span className="tag tag-jade">1.0 큐레이션</span>}
                        {entry.forkedFromId && <span className="tag tag-quiet">포크</span>}
                        <span style={{ fontSize: 12, color: 'var(--text-muted)', overflowWrap: 'anywhere' }}>
                          {entry.authorName} · 조회 {entry.views}
                        </span>
                      </div>

                      <div className="step-title" style={{ overflowWrap: 'anywhere' }}>{entry.title}</div>
                      {goal && <small>{guideInfo(entry,goal).tier} · {guideInfo(entry,goal).reason} · {guideInfo(entry,goal).difficulty}</small>}
                      {entry.subtitle && (
                        <div className="step-detail" style={{ marginTop: 0, overflowWrap: 'anywhere' }}>
                          {entry.subtitle}
                        </div>
                      )}

                      {entry.kind === 'build' && entry.metrics && (
                        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 12, color: 'var(--text-secondary)' }}>
                          {entry.metrics.dps != null && (
                            <span>
                              {entry.isCurated ? '예시 DPS' : '등록 DPS'} <strong className="num gold">{fmtNum(entry.metrics.dps)}</strong>
                            </span>
                          )}
                          {entry.metrics.ehp != null && (
                            <span>
                              EHP <strong className="num jade">{fmtNum(entry.metrics.ehp)}</strong>
                            </span>
                          )}
                          {entry.metrics.life != null && <span>생명력 {fmtNum(entry.metrics.life)}</span>}
                          {entry.metrics.es != null && entry.metrics.es > 0 && <span>ES {fmtNum(entry.metrics.es)}</span>}
                        </div>
                      )}

                      {entry.tags.length > 0 && (
                        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginTop: 2 }}>
                          {entry.tags.slice(0, 6).map((tag) => (
                            <span key={tag} className="tag tag-quiet" style={{ fontSize: 11 }}>
                              #{tag}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'flex-end', maxWidth: '100%' }}>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                        <button
                          type="button"
                          className={`btn btn-sm ${(entry.isCurated ? localVotes[entry.id] : serverVotedIds[entry.id]) ? 'btn-primary' : ''}`}
                          aria-pressed={Boolean(entry.isCurated ? localVotes[entry.id] : serverVotedIds[entry.id])}
                          onClick={() => void handleVote(entry)}
                        >
                          <ThumbsUp size={12} />
                          <span className="num">{voteTotal}</span>
                          <span className="sr-only">명 추천 · {entry.title} 추천 전환</span>
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => setSelectedEntryId(isSelected ? null : entry.id)}
                        >
                          <MessageSquare size={12} />
                          상세
                        </button>
                      </div>
                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                        {entry.kind === 'build' && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => handleStartFork(entry)}
                          >
                            <GitFork size={12} />
                            포크
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => void handleApplyEntry(entry)}
                        >
                          <Download size={12} />
                          {entry.kind === 'build' ? '빌드 불러오기' : entry.kind === 'regex' ? '퀵슬롯 저장' : '복사'}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {selectedEntry && (
          <section className="panel" style={{ minWidth: 0, maxWidth: '100%' }}>
            <div className="panel-header">
              <h3 className="panel-title">{selectedEntry.title}</h3>
              <button type="button" className="btn btn-sm" onClick={() => setSelectedEntryId(null)}>
                닫기
              </button>
            </div>
            <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{selectedEntry.subtitle}</div>

              {selectedEntry.kind==='build' && <GuideNotebook entry={selectedEntry} level={store.characterLevel||store.pob2State?.level||1}
                key={selectedEntry.id} storageKey={'wl.guide.notes.'+fingerprintOf(JSON.stringify([selectedEntry.isCurated?'local':store.serverUrl,selectedEntry.id]))}/>}
              {selectedEntry.mainSkill && (
                <div style={{ fontSize: 13 }}>
                  주력 스킬: <strong className="gold">{selectedEntry.mainSkill}</strong>
                </div>
              )}

              {Array.isArray(selectedEntry.payload?.keystones) && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {(selectedEntry.payload.keystones as string[]).map((ks) => (
                    <span key={ks} className="meta-chip meta-chip-gold">
                      {ks}
                    </span>
                  ))}
                </div>
              )}

              {typeof selectedEntry.payload?.regex === 'string' && (
                <pre className="regex-output-box" style={{ margin: 0 }}>
                  {selectedEntry.payload.regex}
                </pre>
              )}

              {typeof selectedEntry.payload?.recipe === 'string' && (
                <pre style={{ margin: 0, whiteSpace: 'pre-wrap', fontSize: 12.5, padding: 10, borderRadius: 6, background: 'var(--bg-input)' }}>
                  {selectedEntry.payload.recipe}
                </pre>
              )}

              {typeof selectedEntry.payload?.note === 'string' && (
                <div style={{ padding: 10, borderRadius: 6, background: 'var(--bg-input)', fontSize: 13 }}>
                  {selectedEntry.payload.note}
                </div>
              )}

              {!selectedEntry.isCurated && (
                <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                  <span>등록 ID: <code className="mono">{selectedEntry.id}</code></span>
                </div>
              )}

              <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 12 }}>
                <h4 style={{ margin: '0 0 8px', fontSize: 13.5 }}>댓글 ({activeComments.length})</h4>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 10 }}>
                  {activeComments.length === 0 ? (
                    <div style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>아직 댓글이 없습니다.</div>
                  ) : (
                    activeComments.map((c) => (
                      <div
                        key={c.id}
                        style={{
                          padding: '7px 10px',
                          borderRadius: 6,
                          background: 'var(--bg-input)',
                          fontSize: 12.5,
                        }}
                      >
                        <div style={{ fontWeight: 600, color: 'var(--gold)', marginBottom: 2 }}>
                          {c.authorName}
                        </div>
                        <div>{c.body}</div>
                      </div>
                    ))
                  )}
                </div>

                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="input"
                    style={{ flex: 1, fontSize: 12.5 }}
                    maxLength={500}
                    placeholder="빌드 피드백·질문 댓글 (최대 500자)"
                    value={commentDraft}
                    onChange={(e) => setCommentDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                        e.preventDefault();
                        void handleSubmitComment();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={commentBusy || !commentDraft.trim()}
                    onClick={() => void handleSubmitComment()}
                  >
                    등록
                  </button>
                </div>
              </div>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

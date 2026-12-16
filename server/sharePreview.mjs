const KIND_LABELS_KO = {
  build: 'PoE 2 빌드 공유',
  regex: '한글 창고 정규식',
  craft_recipe: '크래프팅 레시피',
  cheat: '치트시트 메모',
};

export function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatNum(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return null;
  return Math.round(num).toLocaleString('ko-KR');
}

function safeFileSlug(title) {
  const cleaned = String(title || 'wraeclast-build')
    .replace(/[<>:"/\\|?*\x00-\x1f]+/g, '-')
    .trim()
    .slice(0, 60);
  return cleaned || 'wraeclast-build';
}

function normalizeGearRows(gear) {
  if (!gear) return [];
  if (Array.isArray(gear)) {
    return gear
      .filter((item) => item && typeof item === 'object')
      .map((item) => ({
        slot: String(item.slotKo || item.slotId || item.slot || '장비'),
        name: String(item.nameKo || item.name || item.baseType || '-'),
        base: String(item.baseType || ''),
        mods: Array.isArray(item.modLines) ? item.modLines.slice(0, 4).map((m) => String(m)) : [],
      }));
  }
  if (typeof gear === 'object') {
    return Object.entries(gear)
      .filter(([, item]) => item && typeof item === 'object')
      .map(([slotKey, item]) => ({
        slot: String(item.slotKo || slotKey),
        name: String(item.nameKo || item.name || item.baseType || '-'),
        base: String(item.baseType || ''),
        mods: Array.isArray(item.modLines) ? item.modLines.slice(0, 4).map((m) => String(m)) : [],
      }));
  }
  return [];
}

function normalizeGuideStages(payload) {
  const intervals = payload?.guide?.level_intervals;
  if (Array.isArray(intervals) && intervals.length > 0) {
    return intervals.map((iv) => ({
      range: `Lv.${Number(iv.min_level ?? 1)}~${Number(iv.max_level ?? 100)}`,
      title: String(iv.title || ''),
      skills: String(iv.skills_note || ''),
      gear: [iv.weapon_note, iv.armour_note, iv.ring_amulet_note].filter(Boolean).join(' · '),
    }));
  }
  if (Array.isArray(payload?.stages) && payload.stages.length > 0) {
    return payload.stages.map((st) => ({
      range: st.levelRange ? String(st.levelRange) : `Lv.${Number(st.minLevel ?? 1)}~${Number(st.maxLevel ?? 100)}`,
      title: String(st.title || st.name || ''),
      skills: Array.isArray(st.gems) ? st.gems.join(', ') : String(st.skills || st.note || ''),
      gear: String(st.gear || ''),
    }));
  }
  return [];
}

function buildMetricsBadges(payload) {
  const m = payload?.metrics && typeof payload.metrics === 'object' ? payload.metrics : payload || {};
  const badges = [];
  const dps = formatNum(m.dps ?? m.effectiveDps);
  if (dps !== null) {
    const partial = m.completeDpsAvailable === false ? ' (부분 계산)' : '';
    badges.push({ label: `표시 DPS${partial}`, value: dps, tone: 'gold' });
  }
  const ehp = formatNum(m.ehp ?? m.overallEhp);
  if (ehp !== null) badges.push({ label: '유효 생명력 (EHP)', value: ehp, tone: 'jade' });
  const maxHit = formatNum(m.maxHit ?? m.eleMaxHit ?? m.physMaxHit);
  if (maxHit !== null) badges.push({ label: '최대 일격 (MaxHit)', value: maxHit, tone: 'jade' });
  const life = formatNum(m.life ?? m.totalLife);
  if (life !== null) badges.push({ label: '최대 생명력', value: life, tone: 'neutral' });
  const es = formatNum(m.es ?? m.totalEs);
  if (es !== null) badges.push({ label: '에너지 보호막', value: es, tone: 'sky' });
  if (m.resists && typeof m.resists === 'object') {
    const r = m.resists;
    const resText = `${Number(r.fire ?? m.eleResPct ?? 75)}% / ${Number(r.cold ?? m.eleResPct ?? 75)}% / ${Number(r.lightning ?? m.eleResPct ?? 75)}% · 카오스 ${Number(r.chaos ?? m.chaosResPct ?? 0)}%`;
    badges.push({ label: '저항 (화/냉/번·카)', value: resText, tone: 'neutral' });
  } else if (Number.isFinite(Number(m.eleResPct))) {
    const chaosStr = Number.isFinite(Number(m.chaosResPct)) ? ` · 카오스 ${Number(m.chaosResPct)}%` : '';
    badges.push({ label: '원소 / 카오스 저항', value: `${Number(m.eleResPct)}%${chaosStr}`, tone: 'neutral' });
  }
  return badges;
}

function buildOgDescription(share, kindLabel) {
  const p = share.payload && typeof share.payload === 'object' ? share.payload : {};
  const parts = [kindLabel];
  if (share.subtitle) parts.push(share.subtitle);
  const classAsc = [p.classKo || p.classId, p.ascendancyKo || p.ascendancyId].filter(Boolean).join(' · ');
  if (classAsc && !String(share.subtitle || '').includes(classAsc)) parts.push(classAsc);
  if (p.mainSkill) parts.push(`주력: ${p.mainSkill}`);
  const m = p.metrics && typeof p.metrics === 'object' ? p.metrics : p;
  const dps = formatNum(m.dps ?? m.effectiveDps);
  const ehp = formatNum(m.ehp ?? m.overallEhp);
  if (dps) parts.push(`DPS ${dps}`);
  if (ehp) parts.push(`EHP ${ehp}`);
  parts.push(`작성: ${share.authorName || '익명 유배자'}`);
  return parts.join(' | ').slice(0, 220);
}

/**
 * Renders a self-contained, XSS-safe, CSP-friendly Korean pobb.in-grade preview HTML page for `/b/<id>`.
 */
export function renderSharePreviewHtml(share, origin = '', options = {}) {
  const payload = share?.payload && typeof share.payload === 'object' ? share.payload : {};
  const kind = KIND_LABELS_KO[share.kind] ? share.kind : 'build';
  const kindLabel = KIND_LABELS_KO[kind];
  const title = String(share.title || '공유 스냅샷');
  const subtitle = String(share.subtitle || '');
  const authorName = String(share.authorName || '익명 유배자');
  const cleanOrigin = String(origin || '').replace(/\/+$/, '');
  const shareUrl = cleanOrigin ? `${cleanOrigin}/b/${encodeURIComponent(share.id)}` : `/b/${encodeURIComponent(share.id)}`;
  const ogDesc = buildOgDescription(share, kindLabel);
  const createdDate = share.createdAt ? String(share.createdAt).slice(0, 10) : '';
  const views = Number(share.views ?? 0);
  const nonceAttr = options.nonce ? ` nonce="${escapeHtml(options.nonce)}"` : '';

  const league = String(payload.league || '');
  const patch = String(payload.patch || payload.guide?.version || '');
  const classLabel = [payload.classKo || payload.classId, payload.ascendancyKo || payload.ascendancyId].filter(Boolean).join(' · ');
  const mainSkill = String(payload.mainSkill || '');
  const keystones = Array.isArray(payload.keystones) ? payload.keystones.map((k) => String(k)).filter(Boolean) : [];

  const copyCode =
    kind === 'build'
      ? String(payload.pob2Code || payload.code || '')
      : kind === 'regex'
        ? String(payload.regex || payload.code || '')
        : kind === 'craft_recipe'
          ? String(payload.recipe || payload.stepsText || (Array.isArray(payload.steps) ? payload.steps.join('\n') : '') || payload.note || '')
          : String(payload.note || payload.content || payload.regex || payload.code || '');

  const fallbackText = copyCode || JSON.stringify(payload, null, 2);
  const guideJson = payload.guide && typeof payload.guide === 'object' ? JSON.stringify(payload.guide, null, 2) : '';
  const buildFilename = `${safeFileSlug(title)}.build`;
  const deepLink = `wraeclast://open?share=${encodeURIComponent(String(share.id || ''))}`;

  const badges = kind === 'build' ? buildMetricsBadges(payload) : [];
  const gearRows = kind === 'build' ? normalizeGearRows(payload.gear) : [];
  const stages = kind === 'build' ? normalizeGuideStages(payload) : [];
  const recipeSteps = kind === 'craft_recipe' && Array.isArray(payload.steps) ? payload.steps.map((s) => String(s)) : [];

  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} — 레이클라스트 수첩</title>
<meta name="description" content="${escapeHtml(ogDesc)}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="레이클라스트 수첩 · Wraeclast Ledger">
<meta property="og:title" content="${escapeHtml(`${title} (${kindLabel})`)}">
<meta property="og:description" content="${escapeHtml(ogDesc)}">
${cleanOrigin ? `<meta property="og:url" content="${escapeHtml(shareUrl)}">` : ''}
<meta name="twitter:card" content="summary">
<meta name="twitter:title" content="${escapeHtml(`${title} (${kindLabel})`)}">
<meta name="twitter:description" content="${escapeHtml(ogDesc)}">
<style>
  :root {
    --bg: #0c0e13;
    --panel: #141821;
    --elev: #1b202c;
    --border: #283042;
    --gold: #d4a853;
    --gold-dim: rgba(212, 168, 83, 0.14);
    --jade: #3fb88c;
    --jade-dim: rgba(63, 184, 140, 0.14);
    --sky: #6cb4ee;
    --text: #eef1f7;
    --muted: #98a2b3;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: radial-gradient(circle at top right, #191d28 0%, var(--bg) 52%);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Pretendard", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif;
    line-height: 1.55;
  }
  .wrap { max-width: 980px; margin: 0 auto; padding: 28px 18px 56px; }
  .brand {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    margin-bottom: 18px; color: var(--muted); font-size: 13px;
  }
  .brand strong { color: var(--gold); letter-spacing: -0.01em; }
  .hero {
    background: var(--panel); border: 1px solid var(--border); border-radius: 12px;
    padding: 22px; margin-bottom: 16px;
  }
  .chips { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
  .chip {
    display: inline-flex; align-items: center; padding: 3px 10px; border-radius: 999px;
    font-size: 12px; font-weight: 600; border: 1px solid var(--border); background: var(--elev); color: var(--muted);
  }
  .chip-gold { background: var(--gold-dim); color: var(--gold); border-color: rgba(212, 168, 83, 0.35); }
  .chip-jade { background: var(--jade-dim); color: var(--jade); border-color: rgba(63, 184, 140, 0.35); }
  h1 { margin: 0 0 6px; font-size: 24px; line-height: 1.25; }
  .sub { margin: 0 0 14px; color: var(--muted); font-size: 14.5px; }
  .meta-line { display: flex; flex-wrap: wrap; gap: 14px; font-size: 13px; color: var(--muted); margin-bottom: 16px; }
  .actions { display: flex; flex-wrap: wrap; gap: 10px; }
  .btn {
    display: inline-flex; align-items: center; gap: 6px; cursor: pointer; text-decoration: none;
    padding: 9px 14px; border-radius: 8px; border: 1px solid var(--border); background: var(--elev);
    color: var(--text); font-size: 13.5px; font-weight: 600;
  }
  .btn:hover { border-color: var(--gold); }
  .btn-primary { background: var(--gold); color: #111317; border-color: var(--gold); }
  .btn-jade { background: var(--jade-dim); color: var(--jade); border-color: rgba(63, 184, 140, 0.45); }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 10px; margin-bottom: 16px; }
  .metric {
    background: var(--panel); border: 1px solid var(--border); border-radius: 10px; padding: 12px 14px;
  }
  .metric-label { font-size: 12px; color: var(--muted); display: block; margin-bottom: 4px; }
  .metric-val { font-size: 18px; font-weight: 700; }
  .tone-gold { color: var(--gold); }
  .tone-jade { color: var(--jade); }
  .tone-sky { color: var(--sky); }
  .card {
    background: var(--panel); border: 1px solid var(--border); border-radius: 12px;
    padding: 18px; margin-bottom: 16px;
  }
  .card h2 { margin: 0 0 12px; font-size: 16px; color: var(--gold); }
  pre {
    margin: 0; padding: 14px; border-radius: 8px; background: #0a0c10; border: 1px solid var(--border);
    color: #d9e0ec; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    font-size: 12.5px; white-space: pre-wrap; word-break: break-all; max-height: 260px; overflow: auto;
  }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 9px 10px; border-bottom: 1px solid var(--border); vertical-align: top; }
  th { color: var(--muted); font-weight: 600; font-size: 12px; }
  .status-msg { margin-left: 8px; font-size: 13px; color: var(--jade); font-weight: 600; }
  .hidden { display: none; }
  .wrap { overflow-wrap: anywhere; }
  :focus-visible { outline: 3px solid var(--sky); outline-offset: 3px; }
  @media (max-width: 560px) {
    .wrap { padding: 14px 10px 24px; }
    .card { padding: 12px; }
    table { table-layout: fixed; }
    th, td { padding: 6px 4px; }
    button, a { min-height: 40px; white-space: normal; }
  }
</style>
</head>
<body>
  <main class="wrap">
    <header class="brand">
      <div><strong>레이클라스트 수첩</strong> · Korean PoE 2 Companion</div>
      <div>단축 ID: <code>${escapeHtml(share.id)}</code> · 조회 ${escapeHtml(String(views))}</div>
    </header>

    <section class="hero">
      <div class="chips">
        <span class="chip chip-gold">${escapeHtml(kindLabel)}</span>
        ${league ? `<span class="chip">${escapeHtml(league)}</span>` : ''}
        ${patch ? `<span class="chip">패치 ${escapeHtml(patch)}</span>` : ''}
        ${classLabel ? `<span class="chip chip-jade">${escapeHtml(classLabel)}</span>` : ''}
        ${mainSkill ? `<span class="chip">${escapeHtml(mainSkill)}</span>` : ''}
      </div>
      <h1>${escapeHtml(title)}</h1>
      ${subtitle ? `<p class="sub">${escapeHtml(subtitle)}</p>` : ''}
      <div class="meta-line">
        <span>작성자: <strong>${escapeHtml(authorName)}</strong></span>
        ${createdDate ? `<span>등록일: ${escapeHtml(createdDate)}</span>` : ''}
        <span>원본 API: <code>/api/share/${escapeHtml(share.id)}</code></span>
      </div>
      <div class="actions">
        <button type="button" class="btn btn-primary" id="btn-copy-code">
          ${kind === 'build' ? 'PoB2 코드 복사' : kind === 'regex' ? '정규식 복사' : '내용 복사'}
        </button>
        ${guideJson ? `<button type="button" class="btn btn-jade" id="btn-download-build">.build 파일 다운로드</button>` : ''}
        <button type="button" class="btn" id="btn-copy-share-url" data-share-url="${escapeHtml(shareUrl)}">공유 링크 복사 (앱에서 붙여넣기)</button>
        ${cleanOrigin ? `<a class="btn" href="${escapeHtml(`${cleanOrigin}/?share=${encodeURIComponent(String(share.id || ''))}`)}">웹에서 열기</a>` : ''}
        <span class="status-msg" id="copy-status" aria-live="polite"></span>
      </div>
    </section>

    ${badges.length > 0 ? `<section class="grid" aria-label="빌드 핵심 지표">
      ${badges
        .map(
          (b) => `<div class="metric">
        <span class="metric-label">${escapeHtml(b.label)}</span>
        <span class="metric-val tone-${escapeHtml(b.tone)}">${escapeHtml(b.value)}</span>
      </div>`,
        )
        .join('')}
    </section>` : ''}

    ${keystones.length > 0 ? `<section class="card">
      <h2>핵심 키스톤 · 전직 노드</h2>
      <div class="chips">${keystones.map((k) => `<span class="chip chip-gold">${escapeHtml(k)}</span>`).join('')}</div>
    </section>` : ''}

    ${gearRows.length > 0 ? `<section class="card">
      <h2>장착 장비 요약</h2>
      <table>
        <thead><tr><th>부위</th><th>장비명 / 베이스</th><th>핵심 옵션</th></tr></thead>
        <tbody>
          ${gearRows
            .map(
              (g) => `<tr>
            <td><strong>${escapeHtml(g.slot)}</strong></td>
            <td>${escapeHtml(g.name)}${g.base && g.base !== g.name ? `<br><small style="color:var(--muted)">${escapeHtml(g.base)}</small>` : ''}</td>
            <td>${g.mods.length ? g.mods.map((m) => escapeHtml(m)).join('<br>') : '<span style="color:var(--muted)">—</span>'}</td>
          </tr>`,
            )
            .join('')}
        </tbody>
      </table>
    </section>` : ''}

    ${stages.length > 0 ? `<section class="card">
      <h2>레벨링 젬 · 구간 가이드</h2>
      <table>
        <thead><tr><th>레벨</th><th>구간</th><th>스킬 · 젬</th><th>장비 메모</th></tr></thead>
        <tbody>
          ${stages
            .map(
              (st) => `<tr>
            <td><code>${escapeHtml(st.range)}</code></td>
            <td><strong>${escapeHtml(st.title)}</strong></td>
            <td>${escapeHtml(st.skills || '—')}</td>
            <td>${escapeHtml(st.gear || '—')}</td>
          </tr>`,
            )
            .join('')}
        </tbody>
      </table>
    </section>` : ''}

    ${recipeSteps.length > 0 ? `<section class="card">
      <h2>크래프팅 단계</h2>
      <ol style="margin:0;padding-left:20px;">
        ${recipeSteps.map((step) => `<li style="margin-bottom:6px;">${escapeHtml(step)}</li>`).join('')}
      </ol>
    </section>` : ''}

    <section class="card">
      <h2>${kind === 'build' ? '공유 빌드 코드 (PoB2 / WLP2)' : '공유 텍스트 원문'}</h2>
      <pre id="copy-source">${escapeHtml(fallbackText)}</pre>
      <p style="margin:12px 0 0;font-size:13px;color:var(--muted);">
        앱 가져오기 방법: 레이클라스트 수첩 → <strong>[빌드 워크스테이션 → 가져오기]</strong>에서 위 코드 또는 <code>${escapeHtml(shareUrl)}</code> 주소(또는 <code>${escapeHtml(deepLink)}</code>)를 붙여넣으세요.
      </p>
    </section>

    ${guideJson ? `<pre id="guide-json-source" class="hidden" data-filename="${escapeHtml(buildFilename)}">${escapeHtml(guideJson)}</pre>` : ''}
  </main>

  <script${nonceAttr}>
    (function () {
      var copyBtn = document.getElementById('btn-copy-code');
      var src = document.getElementById('copy-source');
      var status = document.getElementById('copy-status');
      if (copyBtn && src) {
        copyBtn.addEventListener('click', function () {
          var text = src.textContent || '';
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(text).then(function () {
              if (status) status.textContent = '클립보드에 복사되었습니다.';
            }).catch(function () {
              if (status) status.textContent = '복사 권한을 확인해 주세요.';
            });
          } else {
            if (status) status.textContent = '브라우저 클립보드 API를 사용할 수 없습니다.';
          }
        });
      }
      var copyLinkBtn = document.getElementById('btn-copy-share-url');
      if (copyLinkBtn) {
        copyLinkBtn.addEventListener('click', function () {
          var linkText = copyLinkBtn.getAttribute('data-share-url') || window.location.href || '';
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(linkText).then(function () {
              if (status) status.textContent = '공유 링크를 복사했습니다. 레이클라스트 수첩에서 Ctrl+V로 여세요.';
            }).catch(function () {
              if (status) status.textContent = '복사 권한을 확인해 주세요.';
            });
          } else {
            if (status) status.textContent = '브라우저 클립보드 API를 사용할 수 없습니다.';
          }
        });
      }
      var dlBtn = document.getElementById('btn-download-build');
      var guideSrc = document.getElementById('guide-json-source');
      if (dlBtn && guideSrc) {
        dlBtn.addEventListener('click', function () {
          var content = guideSrc.textContent || '{}';
          var fileName = guideSrc.getAttribute('data-filename') || 'build.build';
          var blob = new Blob([content], { type: 'application/json;charset=utf-8' });
          var url = URL.createObjectURL(blob);
          var a = document.createElement('a');
          a.href = url;
          a.download = fileName;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
          if (status) status.textContent = fileName + ' 다운로드 시작';
        });
      }
    })();
  </script>
</body>
</html>`;
}

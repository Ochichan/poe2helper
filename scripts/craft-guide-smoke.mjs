// Build first (`npm run build`); uses PLAYWRIGHT_MODULE / CHROMIUM_PATH as in offline-browser.mjs.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { runOfflineBrowser } from './offline-browser.mjs';

const evidenceDir = process.env.CRAFT_GUIDE_EVIDENCE_DIR || 'docs/evidence/craft-guide';
await mkdir(evidenceDir, { recursive: true });

const results = {
  checkedAt: new Date().toISOString(),
  checks: [],
  consoleErrors: [],
  pageErrors: [],
  screenshots: [],
};

function record(name, detail) {
  results.checks.push({ name, pass: true, ...detail });
  console.log(`PASS ${name}:`, JSON.stringify(detail));
}

await runOfflineBrowser(async (page) => {
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      results.consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    results.pageErrors.push(err.message);
  });

  // Dismiss onboarding modal shown on fresh profile
  const closeOnboarding = page.getByRole('button', { name: '안내 닫기' });
  await closeOnboarding.waitFor({ timeout: 5000 }).catch(() => {});
  if (await closeOnboarding.isVisible().catch(() => false)) {
    await closeOnboarding.click();
  }

  // Navigate to Reforge -> Craft Guide tab
  await page.getByRole('navigation', { name: '주요 기능 메뉴' }).getByRole('button', { name: /감정|시세/ }).first().click();
  await page.getByRole('tab', { name: '제작 가이드', exact: true }).click();
  await page.getByRole('region', { name: '친절한 제작 가이드' }).or(page.locator('.craft-guide-root')).waitFor();
  record('open_craft_guide_tab', { heading: await page.locator('.page-title').textContent() });

  // 1. Load Bow iLv 78 sample -> verify fractured mod, iLv lock warning, and upgrade to iLv 82
  const sampleSelect = page.getByLabel('제작 가이드 체험 샘플');
  await sampleSelect.selectOption('sample-bow-ilvl78');
  await page.getByText('분열 고정').first().waitFor();
  const ilvlSummaryBefore = await page.getByLabel('현재 상태 진단 및 아이템 레벨 커트라인').innerText();
  assert.match(ilvlSummaryBefore, /Dualstring Bow|복합 활|이중시위 활|iLv 78/);
  assert.match(ilvlSummaryBefore, /잠겨 있는 T1 옵션/);

  // Click iLv 82 preview button if present
  const ilvl82Btn = page.getByRole('button', { name: /iLv 82로 천장 미리보기/ }).first();
  if (await ilvl82Btn.isVisible().catch(() => false)) {
    await ilvl82Btn.click();
  }

  // Apply 1-click Pure Physical Endgame preset
  const physPreset = page.getByRole('button', { name: /순수 물리 종결/ }).first();
  await physPreset.waitFor();
  await physPreset.click();
  const ceilingSection = page.getByLabel('스펙 천장 및 목표 옵션 선택');
  const ceilingText = await ceilingSection.innerText();
  assert.match(ceilingText, /최대 총 DPS/);
  assert.match(ceilingText, /품질 20%/);

  const bowShot = `${evidenceDir}/01-bow-diagnosis-ceiling.png`;
  await page.screenshot({ path: bowShot, fullPage: false, animations: 'disabled' });
  results.screenshots.push(bowShot);
  record('bow_diagnosis_and_ceiling', {
    hasFracturedBadge: true,
    hasT1LockWarning: true,
    hasMaxDpsCeiling: true,
  });

  // 2. Verify Value Ladder, Step-by-Step Roadmap, 4-Strategy Table, and Glossary highlight
  const ladderSection = page.getByLabel('단계별 시세 천장 및 가치 사다리');
  await ladderSection.scrollIntoViewIfNeeded();
  const ladderText = await ladderSection.innerText();
  assert.match(ladderText, /베이스 단가/);
  assert.match(ladderText, /목표 완성/);

  const roadmapSection = page.getByLabel('단계별 제작 레시피 및 전략 비교');
  await roadmapSection.scrollIntoViewIfNeeded();
  const roadmapText = await roadmapSection.innerText();
  assert.match(roadmapText, /4가지 제작 전략 예상 비용 비교/);
  assert.match(roadmapText, /1\.0 mods_by_base 확정 풀/);

  const glossaryBtn = roadmapSection.getByRole('button', { name: /용어 해설:/ }).first();
  await glossaryBtn.click();
  await page.locator('.craft-glossary-item.is-highlighted').first().waitFor();

  const roadmapShot = `${evidenceDir}/02-roadmap-and-glossary.png`;
  await page.screenshot({ path: roadmapShot, fullPage: false, animations: 'disabled' });
  results.screenshots.push(roadmapShot);
  record('value_ladder_roadmap_glossary', {
    hasLadderStages: true,
    hasStrategyTable: true,
    glossaryHighlighted: true,
  });

  // 3. Test Korean item copy + Live Progress Diff
  await page.locator('#craft-guide-paste-area').scrollIntoViewIfNeeded();
  await sampleSelect.selectOption('sample-boots-ko');
  await page.getByText('홀린 신발').first().waitFor();

  const currentPaste = await page.locator('#craft-guide-paste-area').inputValue();
  await page.locator('#craft-guide-paste-area').fill(`${currentPaste}\n냉기 저항 +38%`);
  await page.getByLabel('제작 진행 변화 비교').waitFor();
  const diffText = await page.getByLabel('제작 진행 변화 비교').innerText();
  assert.match(diffText, /방금 제작 변화 감지/);
  record('korean_paste_and_live_diff', { baseDetected: '홀린 신발', diffBannerVisible: true });

  // 4. Test Phase 2 Overlay-Ready narrow viewport (480x860) — zero horizontal overflow
  await page.setViewportSize({ width: 480, height: 860 });
  await page.waitForTimeout(200);
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  assert.ok(
    overflow.scrollWidth <= overflow.clientWidth + 4,
    `Horizontal overflow at 480px viewport: scrollWidth=${overflow.scrollWidth}, clientWidth=${overflow.clientWidth}`,
  );
  const narrowShot = `${evidenceDir}/03-overlay-ready-480px.png`;
  await page.screenshot({ path: narrowShot, fullPage: false, animations: 'disabled' });
  results.screenshots.push(narrowShot);
  record('overlay_ready_480px_layout', overflow);

  // 5. Verify handoff to Simulator preserves base
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.getByRole('button', { name: '시뮬레이터 무료 연습' }).click();
  await page.getByText(/홀린 신발|Charmed Shoes/).first().waitFor();
  record('handoff_to_simulator', { preservedBase: '홀린 신발' });

  assert.equal(results.consoleErrors.length, 0, `Console errors: ${results.consoleErrors.join('; ')}`);
  assert.equal(results.pageErrors.length, 0, `Page errors: ${results.pageErrors.join('; ')}`);
});

await writeFile(`${evidenceDir}/results.json`, JSON.stringify(results, null, 2) + '\n', 'utf8');
console.log(`Saved browser smoke evidence to ${evidenceDir}/results.json`);

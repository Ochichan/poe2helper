// Build first. Shares the offline browser and PLAYWRIGHT_MODULE with browser-smoke.mjs.
import assert from 'node:assert/strict';
import { runOfflineBrowser } from './offline-browser.mjs';

await runOfflineBrowser(async page => {
  const nav = page.getByRole('navigation', { name: '주요 기능 메뉴' });
  const button = name => page.getByRole('button', { name, exact: true });
  const chat = page.locator('.ai-main-panel');
  const input = chat.getByRole('textbox', { name: 'AI 빌드 코치에게 질문 입력' });
  const draft = '장비를 바꿨을 때의 차이를 알려 줘.';
  await nav.getByRole('button', { name: 'AI 빌드 코치', exact: true }).click();
  await input.fill(draft);

  for (const [width, height, layout, minChat] of [
    [2560, 1440, 'wide', 1450], [1920, 1080, 'wide', 910], [1440, 900, 'wide', 620],
    [1366, 768, 'wide', 570], [1280, 720, 'split', 680], [1024, 600, 'single', 760],
    [768, 900, 'single', 650], [390, 844, 'single', 300], [360, 640, 'single', 280],
  ]) {
    await page.setViewportSize({ width, height });
    await page.locator(`.ai-workspace[data-layout="${layout}"]`).waitFor();
    const metrics = await chat.evaluate(panel => {
      const main = panel.closest('main');
      const messages = panel.querySelector('.ai-messages-scroll');
      return {
        width: panel.clientWidth,
        bottom: panel.querySelector('.ai-composer').getBoundingClientRect().bottom,
        outerScroll: main.scrollHeight - main.clientHeight,
        horizontal: main.scrollWidth - main.clientWidth,
        clipped: messages.scrollHeight - messages.clientHeight,
      };
    });
    const label = width + 'px ' + JSON.stringify(metrics);
    assert.ok(metrics.width >= minChat, label);
    assert.ok(metrics.bottom <= height && metrics.bottom >= height - 52, label);
    assert.equal(metrics.outerScroll, 0, label);
    assert.equal(metrics.horizontal, 0, label);
    if (width >= 1280) assert.equal(metrics.clipped, 0, label);
  }

  await button('대화 목록 열기').click();
  await page.getByLabel('대화·빌드 검색').waitFor();
  assert.equal(await input.isVisible(), false);
  await button('빌드 인스펙터').click();
  await page.getByLabel('실시간 빌드 및 AI 제안 인스펙터').waitFor();
  await button('인스펙터 숨김').click();
  assert.equal(await input.inputValue(), draft);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.locator('.ai-workspace[data-layout="wide"]').waitFor();
  await button('대화 목록 숨기기').click();
  await button('인스펙터 숨김').click();
  assert.ok((await chat.boundingBox()).width > 1550);
  assert.equal(await input.inputValue(), draft);
  console.log('PASS coach: wide chat, pinned composer, side panels and draft across nine window sizes');

  await button('전송').click();
  await chat.locator('.ai-msg-assistant .ai-msg-body').waitFor();
  await button('생성 중단').waitFor({ state: 'hidden' });
  const messages = chat.locator('.ai-messages-scroll');
  const result = await messages.evaluate(async el => {
    const chunk = document.createElement('div');
    chunk.dataset.streamTest = '';
    el.querySelector('.ai-msg-assistant .ai-msg-body').append(chunk);
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
    // Grow the reply after the frame's scroll events, before ResizeObserver runs.
    chunk.style.height = '1200px';
    await frame();
    await frame();
    const bottomGap = el.scrollHeight - el.clientHeight - el.scrollTop;
    el.scrollTop -= 120;
    const readingAt = el.scrollTop;
    for (let i = 1; i <= 6; i++) {
      chunk.style.height = (1200 + 24 * i) + 'px';
      await frame();
    }
    return { bottomGap, readingAt, afterGrowth: el.scrollTop };
  });
  assert.ok(result.bottomGap <= 1, 'chat should follow growth while pinned');
  assert.equal(result.afterGrowth, result.readingAt, 'new content stole the reading position');
  await button('최신 대화').click();
  await messages.evaluate(el => { el.querySelector('[data-stream-test]').style.height = '1600px'; });
  await page.waitForFunction(el => el.scrollHeight - el.clientHeight - el.scrollTop <= 1, await messages.elementHandle());
  await messages.evaluate(el => { el.querySelector('[data-stream-test]').remove(); });
  console.log('PASS coach: same-frame scrolling pauses auto-follow until the reader returns to the latest reply');

  for (const width of [360, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    let screens = 0;
    for (const link of await nav.locator('.nav-item').all()) {
      await link.click();
      const tabs = await page.locator('.page-tabbar [role=tablist] [role=tab]').all();
      for (const target of tabs.length ? tabs : [link]) {
        if (target !== link) await target.click();
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const overflow = await page.locator('main').evaluate(el => el.scrollWidth - el.clientWidth);
        assert.equal(overflow, 0, width + 'px ' + (await target.getAttribute('aria-label') || await target.textContent()));
        screens++;
      }
    }
    assert.ok(screens >= 27);
    console.log('PASS main navigation and tabs:', screens, 'screens at', width, 'px');
  }
});

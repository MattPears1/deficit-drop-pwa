import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';

const APP_URL = process.env.APP_URL ?? 'http://localhost:4173/index.html';
const DEBUG_PORT = 9239;
const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean);

test('browser flow creates vault, logs values, and renders chart', async () => {
  const chromePath = await firstExistingChrome();
  const profileDir = resolve('.tmp/chrome-smoke-profile');
  rmSync(profileDir, { recursive: true, force: true });
  mkdirSync(profileDir, { recursive: true });

  const chrome = spawn(
    chromePath,
    [
      '--headless=new',
      '--disable-gpu',
      '--disable-extensions',
      '--no-first-run',
      `--remote-debugging-port=${DEBUG_PORT}`,
      `--user-data-dir=${profileDir}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  try {
    const page = await openCdpPage();
    await page.send('Page.enable');
    await page.send('Runtime.enable');
    await page.send('Emulation.setDeviceMetricsOverride', {
      width: 430,
      height: 932,
      deviceScaleFactor: 3,
      mobile: true,
    });
    await page.send('Page.navigate', { url: APP_URL });
    await page.waitForLoad();

    const result = await page.evaluate(`
      (async () => {
        const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        const setValue = (selector, value) => {
          const element = document.querySelector(selector);
          element.value = value;
          element.dispatchEvent(new Event('input', { bubbles: true }));
          element.dispatchEvent(new Event('change', { bubbles: true }));
        };
        const submit = async (selector) => {
          document.querySelector(selector).requestSubmit();
          await wait(900);
        };

        await wait(500);
        const restorePanelPresent = Boolean(document.querySelector('#restoreSyncForm'));
        const restorePanelVisible = !document.querySelector('#restorePanel')?.hidden;
        setValue('#setupPassphrase', 'river delta 2026');
        setValue('#setupStartWeight', '182');
        setValue('#setupGoalWeight', '150');
        setValue('#setupDailyBudget', '1200');
        setValue('#setupMaintenance', '1500');
        await submit('#setupForm');

        const dashboardDefault = document.querySelector('#dashboardCalorieAmount')?.value;
        const logDefault = document.querySelector('#calorieAmount')?.value;
        document.querySelector('[data-calorie-preset="250"]').click();
        const presetValue = document.querySelector('#dashboardCalorieAmount')?.value;
        document.querySelector('[data-calorie-preset="100"]').click();
        document.querySelector('#markZeroCalories').click();
        await wait(500);
        const fastDebt = document.querySelector('#remainingDebt')?.textContent;
        const fastStreak = document.querySelector('#loggingStreak')?.textContent;
        const fastTodayDeficit = document.querySelector('#todayDeficit')?.textContent;
        document.querySelector('#loadDemoWeek').click();
        await wait(900);
        await submit('#dashboardCalorieForm');

        setValue('#dashboardWeightAmount', '180.2');
        await submit('#dashboardWeightForm');

        await wait(400);
        const beforeChart = window.__deficitDropDebug.getChartView();
        document.querySelector('#chartZoomXIn').click();
        await wait(300);
        const afterXButtonZoom = window.__deficitDropDebug.getChartView();
        document.querySelector('#chartZoomYIn').click();
        await wait(300);
        const afterButtonZoom = window.__deficitDropDebug.getChartView();

        const canvas = document.querySelector('#trendCanvas');
        const rect = canvas.getBoundingClientRect();
        let touchInteractionSupported = typeof Touch === 'function' && typeof TouchEvent === 'function';
        let verticalSwipeAllowed = false;
        if (touchInteractionSupported) {
          const makeTouch = (identifier, x, y) =>
            new Touch({
              identifier,
              target: canvas,
              clientX: rect.left + x,
              clientY: rect.top + y,
              pageX: rect.left + x,
              pageY: rect.top + y,
              screenX: rect.left + x,
              screenY: rect.top + y,
            });
          const pinchStart = [
            makeTouch(1, rect.width * 0.42, rect.height * 0.45),
            makeTouch(2, rect.width * 0.58, rect.height * 0.55),
          ];
          canvas.dispatchEvent(
            new TouchEvent('touchstart', {
              bubbles: true,
              cancelable: true,
              touches: pinchStart,
              targetTouches: pinchStart,
              changedTouches: pinchStart,
            }),
          );
          const pinchMove = [
            makeTouch(1, rect.width * 0.33, rect.height * 0.35),
            makeTouch(2, rect.width * 0.67, rect.height * 0.65),
          ];
          canvas.dispatchEvent(
            new TouchEvent('touchmove', {
              bubbles: true,
              cancelable: true,
              touches: pinchMove,
              targetTouches: pinchMove,
              changedTouches: pinchMove,
            }),
          );
          canvas.dispatchEvent(
            new TouchEvent('touchend', {
              bubbles: true,
              cancelable: true,
              touches: [],
              targetTouches: [],
              changedTouches: pinchMove,
            }),
          );

          const verticalStart = [makeTouch(4, rect.width * 0.5, rect.height * 0.45)];
          const verticalMove = [makeTouch(4, rect.width * 0.52, rect.height * 0.72)];
          const verticalStartAllowed = canvas.dispatchEvent(
            new TouchEvent('touchstart', {
              bubbles: true,
              cancelable: true,
              touches: verticalStart,
              targetTouches: verticalStart,
              changedTouches: verticalStart,
            }),
          );
          const verticalMoveAllowed = canvas.dispatchEvent(
            new TouchEvent('touchmove', {
              bubbles: true,
              cancelable: true,
              touches: verticalMove,
              targetTouches: verticalMove,
              changedTouches: verticalMove,
            }),
          );
          canvas.dispatchEvent(
            new TouchEvent('touchend', {
              bubbles: true,
              cancelable: true,
              touches: [],
              targetTouches: [],
              changedTouches: verticalMove,
            }),
          );
          verticalSwipeAllowed = verticalStartAllowed && verticalMoveAllowed;

          const dragStart = [makeTouch(3, rect.width * 0.62, rect.height * 0.5)];
          canvas.dispatchEvent(
            new TouchEvent('touchstart', {
              bubbles: true,
              cancelable: true,
              touches: dragStart,
              targetTouches: dragStart,
              changedTouches: dragStart,
            }),
          );
          const dragMove = [makeTouch(3, rect.width * 0.38, rect.height * 0.44)];
          canvas.dispatchEvent(
            new TouchEvent('touchmove', {
              bubbles: true,
              cancelable: true,
              touches: dragMove,
              targetTouches: dragMove,
              changedTouches: dragMove,
            }),
          );
          canvas.dispatchEvent(
            new TouchEvent('touchend', {
              bubbles: true,
              cancelable: true,
              touches: [],
              targetTouches: [],
              changedTouches: dragMove,
            }),
          );
        }
        await wait(400);
        const afterTouch = window.__deficitDropDebug.getChartView();

        await wait(500);
        const ctx = canvas.getContext('2d');
        const sample = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let coloredPixels = 0;
        for (let i = 0; i < sample.length; i += 4) {
          const r = sample[i];
          const g = sample[i + 1];
          const b = sample[i + 2];
          if (!(r > 245 && g > 245 && b > 240)) coloredPixels += 1;
        }
        const registrations = await navigator.serviceWorker.getRegistrations();
        document.querySelector('[data-section="settingsSection"]').click();
        await wait(200);
        setValue('#syncToken', 'test-token');
        setValue('#syncGistId', 'gist-12345678');
        await submit('#syncSettingsForm');
        const syncStatus = document.querySelector('#cloudSyncStatus')?.textContent;
        const cloudPanelVisible = !document.querySelector('.cloud-panel')?.hidden;
        document.querySelector('[data-section="dashboardSection"]').click();
        await wait(200);
        const tabbarStyle = getComputedStyle(document.querySelector('.tabbar'));
        const touchTargetFailures = [...document.querySelectorAll('button, input, textarea')]
          .filter((element) => {
            if (element.type === 'hidden') return false;
            const rect = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden';
          })
          .map((element) => ({
            label:
              element.getAttribute('aria-label') ||
              element.textContent.trim() ||
              element.id ||
              element.name ||
              element.tagName,
            width: Math.round(element.getBoundingClientRect().width),
            height: Math.round(element.getBoundingClientRect().height),
          }))
          .filter((target) => target.width < 44 || target.height < 44);
        return {
          appVisible: !document.querySelector('#appView').hidden,
          restorePanelPresent,
          restorePanelVisible,
          remaining: document.querySelector('#remainingCalories').textContent,
          latestScale: document.querySelector('#latestScale').textContent,
          remainingDebt: document.querySelector('#remainingDebt').textContent,
          dashboardDefault,
          logDefault,
          presetValue,
          fastDebt,
          fastStreak,
          fastTodayDeficit,
          streak: document.querySelector('#loggingStreak')?.textContent,
          calendarCells: document.querySelectorAll('#deficitCalendar .heat-cell').length,
          ledgerRows: document.querySelectorAll('#weekLedger .ledger-row').length,
          goalEta: document.querySelector('#goalEta')?.textContent,
          nextPound: document.querySelector('#nextPound')?.textContent,
          bankedPounds: document.querySelector('#bankedPounds')?.textContent,
          demoStatus: document.querySelector('#demoStatus')?.textContent,
          previewHidden: document.querySelector('.demo-card')?.hidden,
          installHidden: document.querySelector('.install-panel')?.hidden,
          cloudPanelVisible,
          syncStatus,
          chartWindow: document.querySelector('#chartWindowLabel')?.textContent,
          chartReadout: document.querySelector('#chartReadout')?.textContent,
          beforeChart,
          afterXButtonZoom,
          afterButtonZoom,
          afterTouch,
          touchInteractionSupported,
          verticalSwipeAllowed,
          viewportWidth: window.innerWidth,
          tabbarPosition: tabbarStyle.position,
          tabbarBottom: tabbarStyle.bottom,
          noHorizontalOverflow:
            document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
          touchTargetsOk: touchTargetFailures.length === 0,
          touchTargetFailures,
          coloredPixels,
          serviceWorkerRegistered: registrations.length > 0,
        };
      })()
    `);

    assert.equal(result.appVisible, true);
    assert.equal(result.restorePanelPresent, true);
    assert.equal(result.restorePanelVisible, true);
    assert.equal(result.remaining, '75');
    assert.equal(result.latestScale, '180.2 lb');
    assert.equal(result.remainingDebt, '108,825');
    assert.equal(result.dashboardDefault, '100');
    assert.equal(result.logDefault, '100');
    assert.equal(result.presetValue, '250');
    assert.equal(result.fastDebt, '110,500');
    assert.equal(result.fastStreak, '1 days');
    assert.equal(result.fastTodayDeficit, '1,500');
    assert.equal(result.streak, '8 days');
    assert.equal(result.calendarCells, 28);
    assert.equal(result.ledgerRows, 8);
    assert.match(result.goalEta, /--|\d{4}-\d{2}-\d{2}/);
    assert.equal(result.nextPound, '325');
    assert.equal(result.bankedPounds, '0 lb');
    assert.match(result.demoStatus, /active/i);
    assert.equal(result.previewHidden, true);
    assert.equal(result.installHidden, true);
    assert.equal(result.cloudPanelVisible, true);
    assert.match(result.syncStatus, /Sync settings saved/);
    assert.ok(
      result.afterXButtonZoom.xMax - result.afterXButtonZoom.xMin <
        result.beforeChart.xMax - result.beforeChart.xMin,
    );
    assert.equal(
      Number((result.afterButtonZoom.xMax - result.afterButtonZoom.xMin).toFixed(2)),
      Number((result.afterXButtonZoom.xMax - result.afterXButtonZoom.xMin).toFixed(2)),
    );
    assert.ok(result.afterButtonZoom.yZoom > result.afterXButtonZoom.yZoom);
    assert.equal(result.touchInteractionSupported, true);
    assert.equal(result.verticalSwipeAllowed, true);
    assert.ok(result.afterTouch.yZoom > result.afterButtonZoom.yZoom);
    assert.notEqual(result.afterTouch.xMin, result.afterButtonZoom.xMin);
    assert.match(result.chartWindow, /Y zoom/);
    assert.match(result.chartReadout, /Pinch|scale|trend|theory/);
    assert.equal(result.viewportWidth, 430);
    assert.equal(result.tabbarPosition, 'fixed');
    assert.notEqual(result.tabbarBottom, 'auto');
    assert.equal(result.noHorizontalOverflow, true);
    assert.equal(
      result.touchTargetsOk,
      true,
      `small touch targets: ${JSON.stringify(result.touchTargetFailures)}`,
    );
    assert.equal(result.serviceWorkerRegistered, true);
    assert.ok(result.coloredPixels > 1000, `expected chart pixels, got ${result.coloredPixels}`);

    await page.evaluate(`
      document.querySelector('.chart-panel')?.scrollIntoView({ block: 'start' });
      new Promise((resolve) => setTimeout(resolve, 300));
    `);
    const screenshot = await page.send('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: false,
    });
    mkdirSync('.tmp', { recursive: true });
    writeFileSync(join('.tmp', 'browser-smoke.png'), Buffer.from(screenshot.data, 'base64'));
    await page.close();
  } finally {
    chrome.kill();
  }
});

async function firstExistingChrome() {
  const { access } = await import('node:fs/promises');
  for (const candidate of CHROME_CANDIDATES) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      continue;
    }
  }
  throw new Error('No Chrome or Edge executable found.');
}

async function openCdpPage() {
  await waitForCdp();
  const target = await fetch(
    `http://127.0.0.1:${DEBUG_PORT}/json/new?${encodeURIComponent(APP_URL)}`,
    { method: 'PUT' },
  ).then((response) => response.json());
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });

  let id = 0;
  const pending = new Map();
  const loadWaiters = [];
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
    }
    if (message.method === 'Page.loadEventFired') {
      while (loadWaiters.length) loadWaiters.shift()();
    }
  });

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      id += 1;
      pending.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params }));
    });

  return {
    send,
    close: () => socket.close(),
    evaluate: async (expression) => {
      const result = await send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (result.exceptionDetails) {
        throw new Error(result.exceptionDetails.text ?? 'Runtime evaluation failed');
      }
      return result.result.value;
    },
    waitForLoad: () =>
      new Promise((resolve) => {
        const timer = setTimeout(resolve, 2500);
        loadWaiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      }),
  };
}

async function waitForCdp() {
  const started = Date.now();
  while (Date.now() - started < 8000) {
    try {
      const response = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`);
      if (response.ok) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  throw new Error('Chrome DevTools endpoint did not start.');
}

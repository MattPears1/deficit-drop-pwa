import {
  buildDemoWeekData,
  buildChartSeries,
  buildChartViewport,
  clampChartViewport,
  classifyChartDragIntent,
  computeChartYDomain,
  computeDeficitCalendar,
  computeDeficitSummary,
  computeGoalPace,
  computeLoggingStreak,
  computeMomentumStats,
  computePeriodChanges,
  computePredictions,
  computeTrendSeries,
  computeWeeklyComparison,
  filterSeriesByRange,
  formatChartTickLabel,
  normalizeCalories,
  normalizeWeight,
  panChartViewport,
  shiftChartY,
  todayIso,
  weekStartIso,
  zoomChartViewport,
} from './app-core.js';

const DB_NAME = 'deficit-drop-vault';
const DB_VERSION = 1;
const STORE_NAME = 'vault';
const VAULT_KEY = 'state';
const KDF_ITERATIONS = 250000;
const SYNC_CONFIG_KEY = 'deficit-drop-sync-config';
const CLOUD_FILE_NAME = 'deficit-drop-vault.json';
const GITHUB_API_BASE = 'https://api.github.com';

const defaultState = {
  version: 1,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  settings: {
    startWeight: 182,
    goalWeight: 150,
    dailyBudget: 1200,
    maintenanceCalories: 1500,
  },
  calories: [],
  weights: [],
  demoBackup: null,
};

const app = {
  db: null,
  vaultRecord: null,
  key: null,
  state: null,
  selectedDate: todayIso(),
  graphRange: 'daily',
  chartView: null,
  chartPlot: null,
  chartTouch: null,
  chartPoints: [],
  exportFormat: 'json',
  toastTimer: null,
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => Array.from(document.querySelectorAll(selector));

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function uid() {
  return `${Date.now().toString(36)}-${crypto.getRandomValues(new Uint32Array(1))[0].toString(36)}`;
}

function toBase64(bytes) {
  const view = new Uint8Array(bytes);
  let binary = '';
  for (let index = 0; index < view.length; index += 0x8000) {
    binary += String.fromCharCode(...view.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

function fromBase64(value) {
  return Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
}

function textEncoder() {
  return new TextEncoder();
}

function textDecoder() {
  return new TextDecoder();
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE_NAME);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function getVaultRecord() {
  return new Promise((resolve, reject) => {
    const tx = app.db.transaction(STORE_NAME, 'readonly');
    const request = tx.objectStore(STORE_NAME).get(VAULT_KEY);
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(request.error);
  });
}

function putVaultRecord(record) {
  return new Promise((resolve, reject) => {
    const tx = app.db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record, VAULT_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function deleteVaultRecord() {
  return new Promise((resolve, reject) => {
    const tx = app.db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(VAULT_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function deriveKey(passphrase, salt) {
  const material = await crypto.subtle.importKey(
    'raw',
    textEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey'],
  );

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations: KDF_ITERATIONS,
      hash: 'SHA-256',
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function encryptState(state, key) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoded = textEncoder().encode(JSON.stringify(state));
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoded);

  return {
    iv: toBase64(iv),
    payload: toBase64(ciphertext),
  };
}

async function decryptState(record, key) {
  const iv = fromBase64(record.iv);
  const payload = fromBase64(record.payload);
  const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, payload);
  return JSON.parse(textDecoder().decode(plaintext));
}

async function persistState() {
  if (!app.key || !app.state) return;
  app.state.updatedAt = new Date().toISOString();
  const encrypted = await encryptState(app.state, app.key);
  app.vaultRecord = {
    version: 1,
    salt: app.vaultRecord.salt,
    ...encrypted,
  };
  await putVaultRecord(app.vaultRecord);
}

function readSyncConfig() {
  try {
    return JSON.parse(localStorage.getItem(SYNC_CONFIG_KEY) ?? '{}');
  } catch {
    return {};
  }
}

function writeSyncConfig(config) {
  const clean = {
    token: String(config.token ?? '').trim(),
    gistId: String(config.gistId ?? '').trim(),
  };
  localStorage.setItem(SYNC_CONFIG_KEY, JSON.stringify(clean));
  return clean;
}

function syncConfigFromFields(source = 'settings') {
  const tokenSelector = source === 'restore' ? '#restoreSyncToken' : '#syncToken';
  const gistSelector = source === 'restore' ? '#restoreSyncGistId' : '#syncGistId';
  return {
    token: $(tokenSelector)?.value.trim() ?? '',
    gistId: $(gistSelector)?.value.trim() ?? '',
  };
}

function updateSyncStatus(message, showToast = false) {
  setText('cloudSyncStatus', message);
  setText('restoreSyncStatus', message);
  if (showToast) toast(message);
}

function requireSyncConfig({ gistRequired = true, source = 'settings' } = {}) {
  const config = writeSyncConfig({
    ...readSyncConfig(),
    ...syncConfigFromFields(source),
  });
  if (!config.token) {
    throw new Error('Add a GitHub token first.');
  }
  if (gistRequired && !config.gistId) {
    throw new Error('Create or paste a Gist ID first.');
  }
  return config;
}

function validateVaultRecord(record) {
  if (
    !record ||
    typeof record !== 'object' ||
    !record.salt ||
    !record.iv ||
    !record.payload
  ) {
    throw new Error('Cloud backup does not contain a valid encrypted vault.');
  }
}

function buildCloudEnvelope() {
  validateVaultRecord(app.vaultRecord);
  return {
    app: 'deficit-drop',
    kind: 'encrypted-vault',
    version: 1,
    updatedAt: new Date().toISOString(),
    vaultRecord: app.vaultRecord,
  };
}

function cloudFileContent() {
  return JSON.stringify(buildCloudEnvelope(), null, 2);
}

function parseCloudEnvelope(content) {
  const parsed = JSON.parse(content);
  const record = parsed.vaultRecord ?? parsed;
  validateVaultRecord(record);
  return record;
}

async function githubRequest(path, { token, method = 'GET', body } = {}) {
  const response = await fetch(`${GITHUB_API_BASE}${path}`, {
    method,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`GitHub ${response.status}: ${detail.slice(0, 160)}`);
  }

  return response.json();
}

function aggregateCaloriesByDay() {
  const byDate = new Map();
  for (const entry of app.state.calories) {
    const existing = byDate.get(entry.date) ?? { date: entry.date, eatenCalories: 0 };
    existing.eatenCalories += normalizeCalories(entry.calories);
    byDate.set(entry.date, existing);
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function getCaloriesForDate(date) {
  return app.state.calories
    .filter((entry) => entry.date === date)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

function getCaloriesTotalForDate(date) {
  return getCaloriesForDate(date).reduce(
    (total, entry) => total + normalizeCalories(entry.calories),
    0,
  );
}

function latestWeightEntry() {
  return [...app.state.weights].sort((a, b) => b.date.localeCompare(a.date))[0] ?? null;
}

function formatCalories(value) {
  const rounded = Math.round(Number(value) || 0);
  return rounded.toLocaleString();
}

function formatWeight(value) {
  return Number.isFinite(Number(value)) ? `${Number(value).toFixed(1)} lb` : '--';
}

function formatChange(value) {
  if (value === null || value === undefined) return '--';
  const sign = value > 0 ? '+' : '';
  return `${sign}${Number(value).toFixed(2)} lb`;
}

function targetSettingsFromFields(prefix) {
  return {
    startWeight: normalizeWeight($(`#${prefix}StartWeight`).value),
    goalWeight: normalizeWeight($(`#${prefix}GoalWeight`).value),
    dailyBudget: normalizeCalories($(`#${prefix}DailyBudget`).value),
    maintenanceCalories: normalizeCalories($(`#${prefix}Maintenance`).value),
  };
}

function validateTargetSettings(settings) {
  if (settings.startWeight <= settings.goalWeight) {
    toast('Start weight must be above goal weight for this deficit target.');
    return false;
  }
  if (settings.maintenanceCalories <= 0) {
    toast('Baseline burn must be above 0 calories.');
    return false;
  }
  return true;
}

function setText(id, value) {
  const element = typeof id === 'string' ? $(`#${id}`) : id;
  if (element) element.textContent = value;
}

function syncDateFields(date) {
  for (const selector of [
    '#calorieDate',
    '#weightDate',
    '#dashboardCalorieDate',
    '#dashboardWeightDate',
  ]) {
    const field = $(selector);
    if (field) field.value = date;
  }
}

function toast(message) {
  const element = $('#toast');
  element.textContent = message;
  element.classList.add('show');
  clearTimeout(app.toastTimer);
  app.toastTimer = setTimeout(() => element.classList.remove('show'), 2200);
}

function calorieRows() {
  return aggregateCaloriesByDay();
}

function summary() {
  return computeDeficitSummary({
    startWeight: app.state.settings.startWeight,
    goalWeight: app.state.settings.goalWeight,
    maintenanceCalories: app.state.settings.maintenanceCalories,
    calorieDays: calorieRows(),
  });
}

function trendSeries() {
  return computeTrendSeries(app.state.weights);
}

function chartSeries() {
  return buildChartSeries({
    settings: app.state.settings,
    calorieDays: calorieRows(),
    weights: app.state.weights,
  });
}

function setAuthMode(hasVault) {
  $('#authView').hidden = false;
  $('#appView').hidden = true;
  $('#setupPanel').hidden = hasVault;
  $('#unlockPanel').hidden = !hasVault;
  $('#vaultStatus').textContent = hasVault ? 'Locked' : 'New';
  renderRestoreSyncSettings();
}

function setUnlockedMode() {
  $('#authView').hidden = true;
  $('#appView').hidden = false;
  $('#vaultStatus').textContent = 'Unlocked';
  syncDateFields(app.selectedDate);
  render();
}

function showSection(sectionId) {
  $$('.section-view').forEach((section) => {
    section.hidden = section.id !== sectionId;
  });
  $$('.tab-button').forEach((button) => {
    button.classList.toggle('active', button.dataset.section === sectionId);
  });
}

function render() {
  renderToday();
  renderDemoStatus();
  renderMetrics();
  renderMomentum();
  renderProgress();
  renderWeekLedger();
  renderChart();
  renderLists();
  renderSettings();
}

function renderDemoStatus() {
  const demoActive =
    app.state.calories.some((entry) => entry.source === 'demo') ||
    app.state.weights.some((entry) => entry.source === 'demo');
  setText(
    'demoStatus',
    demoActive
      ? 'Demo active. Remove demo to restore your non-demo logs.'
      : 'Demo inactive. Load it to preview a full week.',
  );
}

function renderToday() {
  const todayTotal = getCaloriesTotalForDate(app.selectedDate);
  const remaining = normalizeCalories(app.state.settings.dailyBudget) - todayTotal;
  const remainingElement = $('#remainingCalories');
  remainingElement.textContent = formatCalories(remaining);
  remainingElement.classList.toggle('negative', remaining < 0);
  setText('todayEaten', formatCalories(todayTotal));
  setText('dailyBudgetText', formatCalories(app.state.settings.dailyBudget));
}

function renderMetrics() {
  const deficit = summary();
  const trends = trendSeries();
  const latestTrend = trends.at(-1);
  const latestScale = latestWeightEntry();
  const changes = computePeriodChanges(trends);
  const comparison = computeWeeklyComparison(trends);
  const predictions = computePredictions(trends);
  const latestTheory = chartSeries().filter((point) => point.theoreticalWeight).at(-1);

  setText('remainingDebt', formatCalories(deficit.remainingDebtCalories));
  setText('poundsRemoved', `${deficit.poundsRemoved.toFixed(2)} lb removed`);
  setText('latestScale', latestScale ? formatWeight(latestScale.weight) : '--');
  setText('latestScaleDate', latestScale?.date ?? 'No entry');
  setText('latestTrend', latestTrend ? formatWeight(latestTrend.trendWeight) : '--');
  setText(
    'scaleTrendDelta',
    latestTrend ? `${formatChange(latestTrend.scaleTrendDifference)} scale vs trend` : '--',
  );
  setText(
    'theoreticalWeight',
    latestTheory ? formatWeight(latestTheory.theoreticalWeight) : formatWeight(app.state.settings.startWeight),
  );
  setText(
    'theoryDelta',
    latestTrend && latestTheory
      ? `${formatChange(latestTrend.trendWeight - latestTheory.theoreticalWeight)} actual vs theory`
      : 'calorie line',
  );

  for (const period of [3, 7, 14, 30]) {
    setText(`change${period}`, formatChange(changes[period]));
  }

  const warning = $('#paceWarning');
  const weeklyLoss = changes[7] ? -changes[7] : null;
  warning.classList.remove('good', 'hot');
  if (weeklyLoss === null) {
    setText('paceLabel', '--');
    setText('paceDetail', 'Needs logs');
  } else if (weeklyLoss > 2) {
    warning.classList.add('hot');
    setText('paceLabel', `${weeklyLoss.toFixed(1)} lb/wk`);
    setText('paceDetail', 'Aggressive');
  } else {
    warning.classList.add('good');
    setText('paceLabel', `${weeklyLoss.toFixed(1)} lb/wk`);
    setText(
      'paceDetail',
      comparison.previousWeek === null
        ? 'This week'
        : `Prev ${formatChange(comparison.previousWeek)}`,
    );
  }

  for (const horizon of [7, 14, 21]) {
    const prediction = predictions[horizon];
    setText(`predict${horizon}`, prediction?.predictedWeight ? formatWeight(prediction.predictedWeight) : '--');
    setText(`predict${horizon}Date`, prediction?.date ?? '--');
  }
}

function renderMomentum() {
  const deficit = summary();
  const momentum = computeMomentumStats({
    maintenanceCalories: app.state.settings.maintenanceCalories,
    dailyBudget: app.state.settings.dailyBudget,
    totalDebtCalories: deficit.totalDebtCalories,
    cumulativeDeficitCalories: deficit.cumulativeDeficitCalories,
    calorieDays: calorieRows(),
    today: todayIso(),
  });

  setText('todayDeficit', formatCalories(momentum.todayDeficitCalories));
  setText('weekDeficit', formatCalories(momentum.last7DeficitCalories));
  setText('nextPound', formatCalories(momentum.caloriesToNextPound));
  setText('bankedPounds', `${momentum.wholePoundsBanked} lb`);
}

function renderProgress() {
  const deficit = summary();
  const days = calorieRows();
  const pace = computeGoalPace({
    settings: app.state.settings,
    summary: deficit,
    calorieDays: days,
    today: todayIso(),
  });
  const percent = Math.max(0, Math.min(100, deficit.percentComplete));
  $('#progressBar').style.width = `${percent}%`;
  setText('progressPercent', `${percent.toFixed(1)}%`);
  setText(
    'plannedPace',
    pace.plannedDailyDeficit > 0
      ? `${pace.plannedPoundsPerWeek.toFixed(2)} lb/wk`
      : 'No deficit',
  );
  setText(
    'actualPace',
    pace.actualPoundsPerWeek7 === null
      ? '--'
      : `${pace.actualPoundsPerWeek7.toFixed(2)} lb/wk`,
  );
  setText('goalEta', pace.goalDateByActual7 ?? '--');
  setText('loggingStreak', `${computeLoggingStreak(days, todayIso())} days`);

  const calendar = computeDeficitCalendar({
    calorieDays: days,
    maintenanceCalories: app.state.settings.maintenanceCalories,
    endDate: todayIso(),
    days: 28,
  });
  $('#deficitCalendar').innerHTML = calendar
    .map((day) => {
      const datePart = day.date.slice(-2);
      const title =
        day.status === 'empty'
          ? `${day.date}: no calorie log`
          : `${day.date}: ${formatCalories(day.eatenCalories)} eaten, ${formatCalories(day.deficitCalories)} deficit`;
      return `<span class="heat-cell ${day.status}" data-day="${datePart}" title="${escapeHtml(title)}"></span>`;
    })
    .join('');
}

function renderWeekLedger() {
  const rows = chartSeries()
    .filter((point) => Number.isFinite(point.theoreticalWeight))
    .slice(-8);
  const dayTotals = new Map(calorieRows().map((day) => [day.date, day.eatenCalories]));
  const baseline = normalizeCalories(app.state.settings.maintenanceCalories);

  $('#weekLedger').innerHTML = rows.length
    ? rows
        .map((point) => {
          const eaten = dayTotals.get(point.date);
          const deficit = eaten === undefined ? null : baseline - eaten;
          const state =
            deficit === null
              ? 'empty'
              : deficit > 0
                ? 'deficit'
                : deficit < 0
                  ? 'surplus'
                  : 'even';
          return `
            <div class="ledger-row ${state}">
              <div>
                <span>Date</span>
                <strong>${point.date.slice(5)}</strong>
              </div>
              <div>
                <span>Eaten</span>
                <em>${eaten === undefined ? '--' : formatCalories(eaten)}</em>
              </div>
              <div>
                <span>Deficit</span>
                <em>${deficit === null ? '--' : formatCalories(deficit)}</em>
              </div>
              <div>
                <span>Theory</span>
                <em>${formatWeight(point.theoreticalWeight)}</em>
              </div>
            </div>
          `;
        })
        .join('')
    : '<p class="fine-print">Log calories to build the recent-day ledger.</p>';
}

function renderLists() {
  setText('selectedDayTitle', app.selectedDate);
  const calorieList = $('#calorieList');
  const calories = getCaloriesForDate(app.selectedDate);
  calorieList.innerHTML = calories.length
    ? calories
        .map(
          (entry) => `
            <div class="entry-row">
              <div>
                <strong>${escapeHtml(entry.label)}</strong>
                <span>${formatCalories(entry.calories)} cal</span>
              </div>
              <div class="entry-actions">
                <button class="small-button" type="button" data-edit-calorie="${entry.id}">Edit</button>
                <button class="small-button" type="button" data-delete-calorie="${entry.id}">Delete</button>
              </div>
            </div>
          `,
        )
        .join('')
    : '<p class="fine-print">No calorie entries for this date.</p>';

  const weightList = $('#weightList');
  const weights = [...app.state.weights].sort((a, b) => b.date.localeCompare(a.date));
  weightList.innerHTML = weights.length
    ? weights
        .map(
          (entry) => `
            <div class="entry-row">
              <div>
                <strong>${formatWeight(entry.weight)}</strong>
                <span>${entry.date}</span>
              </div>
              <div class="entry-actions">
                <button class="small-button" type="button" data-edit-weight="${entry.date}">Edit</button>
                <button class="small-button" type="button" data-delete-weight="${entry.date}">Delete</button>
              </div>
            </div>
          `,
        )
        .join('')
    : '<p class="fine-print">No weight entries yet.</p>';
}

function renderSettings() {
  $('#settingsStartWeight').value = app.state.settings.startWeight;
  $('#settingsGoalWeight').value = app.state.settings.goalWeight;
  $('#settingsDailyBudget').value = app.state.settings.dailyBudget;
  $('#settingsMaintenance').value = app.state.settings.maintenanceCalories;
  const config = readSyncConfig();
  if (document.activeElement !== $('#syncToken')) {
    $('#syncToken').value = config.token ?? '';
  }
  if (document.activeElement !== $('#syncGistId')) {
    $('#syncGistId').value = config.gistId ?? '';
  }
  updateSyncStatus(
    config.gistId
      ? `Ready to sync encrypted vault ${config.gistId.slice(0, 8)}...`
      : 'Cloud backup stores the encrypted vault blob only. Unlock still needs the passphrase.',
  );
}

function renderRestoreSyncSettings() {
  const config = readSyncConfig();
  if (document.activeElement !== $('#restoreSyncToken')) {
    $('#restoreSyncToken').value = config.token ?? '';
  }
  if (document.activeElement !== $('#restoreSyncGistId')) {
    $('#restoreSyncGistId').value = config.gistId ?? '';
  }
}

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function aggregateGraphSeries(series, mode) {
  if (mode === 'daily' || mode === 'all') {
    return mode === 'daily' ? filterSeriesByRange(series, 'daily') : series;
  }

  const groups = new Map();
  for (const point of series) {
    const key = mode === 'weekly' ? weekStartIso(point.date) : point.date.slice(0, 7);
    const group = groups.get(key) ?? {
      date: key,
      scaleValues: [],
      trendValues: [],
      theoryValues: [],
    };
    if (Number.isFinite(point.scaleWeight)) group.scaleValues.push(point.scaleWeight);
    if (Number.isFinite(point.trendWeight)) group.trendValues.push(point.trendWeight);
    if (Number.isFinite(point.theoreticalWeight)) group.theoryValues.push(point.theoreticalWeight);
    groups.set(key, group);
  }

  return [...groups.values()].map((group) => ({
    date: group.date,
    scaleWeight: average(group.scaleValues),
    trendWeight: average(group.trendValues),
    theoreticalWeight: average(group.theoryValues),
  }));
}

function average(values) {
  if (!values.length) return undefined;
  return values.reduce((total, value) => total + value, 0) / values.length;
}

function renderChart() {
  const canvas = $('#trendCanvas');
  const ctx = canvas.getContext('2d');
  const ratio = window.devicePixelRatio || 1;
  const cssWidth = canvas.clientWidth || 720;
  const cssHeight = Math.max(260, Math.round(cssWidth / 1.55));
  canvas.width = Math.round(cssWidth * ratio);
  canvas.height = Math.round(cssHeight * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

  const width = cssWidth;
  const height = cssHeight;
  const points = aggregateGraphSeries(chartSeries(), app.graphRange);
  app.chartPoints = points;

  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = '#fbfcf6';
  ctx.fillRect(0, 0, width, height);

  const values = points.flatMap((point) =>
    [point.scaleWeight, point.trendWeight, point.theoreticalWeight].filter(Number.isFinite),
  );

  if (points.length < 2 || values.length < 2) {
    drawEmptyChart(ctx, width, height);
    setText('chartWindowLabel', 'Fit view');
    setText('chartReadout', 'No chart point yet.');
    return;
  }

  if (!app.chartView) {
    app.chartView = buildChartViewport({
      pointCount: points.length,
      desiredWindow: app.graphRange === 'daily' ? 14 : points.length,
    });
  }
  app.chartView = clampChartViewport(app.chartView, points.length);

  const margin = { top: 24, right: 18, bottom: 54, left: 54 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const visibleValues = points.flatMap((point, index) => {
    if (index < Math.floor(app.chartView.xMin) || index > Math.ceil(app.chartView.xMax)) return [];
    return [point.scaleWeight, point.trendWeight, point.theoreticalWeight].filter(Number.isFinite);
  });
  const yDomain = computeChartYDomain(visibleValues.length ? visibleValues : values, app.chartView);
  const x = (index) =>
    margin.left +
    (plotWidth * (index - app.chartView.xMin)) /
      Math.max(0.0001, app.chartView.xMax - app.chartView.xMin);
  const y = (value) =>
    margin.top +
    plotHeight -
    ((value - yDomain.min) / (yDomain.max - yDomain.min)) * plotHeight;

  app.chartPlot = {
    margin,
    plotWidth,
    plotHeight,
    xMin: app.chartView.xMin,
    xMax: app.chartView.xMax,
    yMin: yDomain.min,
    yMax: yDomain.max,
  };

  drawGrid(ctx, width, height, margin, yDomain, points, x);
  ctx.save();
  ctx.beginPath();
  ctx.rect(margin.left, margin.top, plotWidth, plotHeight);
  ctx.clip();
  drawLine(ctx, points, x, y, 'theoreticalWeight', '#24c66d', 3, [7, 5]);
  drawLine(ctx, points, x, y, 'trendWeight', '#161712', 4);
  drawLine(ctx, points, x, y, 'scaleWeight', '#ff4f3d', 2);
  drawDots(ctx, points, x, y, 'scaleWeight', '#ff4f3d');
  drawCrosshair(ctx, points, x, y, app.chartTouch?.inspectIndex);
  ctx.restore();

  const first = points[Math.max(0, Math.ceil(app.chartView.xMin))];
  const last = points[Math.min(points.length - 1, Math.floor(app.chartView.xMax))];
  setText(
    'chartWindowLabel',
    `${first?.date ?? '--'} to ${last?.date ?? '--'} | Y zoom ${app.chartView.yZoom.toFixed(1)}x`,
  );
  if (!Number.isInteger(app.chartTouch?.inspectIndex)) {
    updateChartReadout(Math.min(points.length - 1, Math.floor(app.chartView.xMax)), {
      prefix: 'Latest',
      persist: false,
    });
  }
}

function drawEmptyChart(ctx, width, height) {
  ctx.strokeStyle = '#d6d9c7';
  ctx.lineWidth = 2;
  for (let i = 1; i < 5; i += 1) {
    const y = (height / 5) * i;
    ctx.beginPath();
    ctx.moveTo(18, y);
    ctx.lineTo(width - 18, y);
    ctx.stroke();
  }
  ctx.fillStyle = '#161712';
  ctx.font = '900 22px Bahnschrift, Aptos, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Add weight and calories', width / 2, height / 2 - 8);
  ctx.fillStyle = '#62645a';
  ctx.font = '800 13px Aptos, sans-serif';
  ctx.fillText('The graph will draw scale, trend, and theory lines.', width / 2, height / 2 + 18);
}

function drawGrid(ctx, width, height, margin, yDomain, points, x) {
  ctx.strokeStyle = '#d6d9c7';
  ctx.lineWidth = 1;
  ctx.fillStyle = '#62645a';
  ctx.font = '800 11px Aptos, sans-serif';
  ctx.textAlign = 'right';

  const plotHeight = height - margin.top - margin.bottom;
  const plotBottom = height - margin.bottom;
  const visibleStart = Math.max(0, Math.ceil(app.chartView.xMin));
  const visibleEnd = Math.min(points.length - 1, Math.floor(app.chartView.xMax));
  const visibleCount = Math.max(1, visibleEnd - visibleStart + 1);
  const xLabelStep = app.graphRange === 'daily' && visibleCount <= 14 ? 1 : Math.ceil(visibleCount / 6);

  for (const value of yDomain.ticks) {
    const y =
      margin.top +
      plotHeight -
      ((value - yDomain.min) / (yDomain.max - yDomain.min)) * plotHeight;
    ctx.beginPath();
    ctx.moveTo(margin.left, y);
    ctx.lineTo(width - margin.right, y);
    ctx.stroke();
    ctx.fillText(value.toFixed(1), margin.left - 8, y + 4);
  }

  ctx.textAlign = 'center';
  for (let index = visibleStart; index <= visibleEnd; index += xLabelStep) {
    const px = x(index);
    ctx.beginPath();
    ctx.moveTo(px, margin.top);
    ctx.lineTo(px, plotBottom);
    ctx.stroke();
    ctx.fillText(formatChartTickLabel(points[index].date, app.graphRange, visibleCount), px, height - 18);
  }
}

function drawLine(ctx, points, x, y, key, color, width, dash = []) {
  const drawable = points
    .map((point, index) => ({ index, value: point[key] }))
    .filter(
      (point) =>
        Number.isFinite(point.value) &&
        point.index >= Math.floor(app.chartView.xMin) - 1 &&
        point.index <= Math.ceil(app.chartView.xMax) + 1,
    );
  if (drawable.length < 2) return;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.setLineDash(dash);
  ctx.beginPath();
  drawable.forEach((point, index) => {
    const px = x(point.index);
    const py = y(point.value);
    if (index === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  });
  ctx.stroke();
  ctx.restore();
}

function drawDots(ctx, points, x, y, key, color) {
  ctx.fillStyle = color;
  points.forEach((point, index) => {
    if (index < Math.floor(app.chartView.xMin) || index > Math.ceil(app.chartView.xMax)) return;
    if (!Number.isFinite(point[key])) return;
    ctx.beginPath();
    ctx.arc(x(index), y(point[key]), 4, 0, Math.PI * 2);
    ctx.fill();
  });
}

function drawCrosshair(ctx, points, x, y, index) {
  if (!Number.isInteger(index) || !points[index]) return;
  const point = points[index];
  const px = x(index);
  const value = point.trendWeight ?? point.scaleWeight ?? point.theoreticalWeight;
  if (!Number.isFinite(value)) return;
  const py = y(value);
  ctx.save();
  ctx.strokeStyle = '#2f80ff';
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 5]);
  ctx.beginPath();
  ctx.moveTo(px, app.chartPlot.margin.top);
  ctx.lineTo(px, app.chartPlot.margin.top + app.chartPlot.plotHeight);
  ctx.moveTo(app.chartPlot.margin.left, py);
  ctx.lineTo(app.chartPlot.margin.left + app.chartPlot.plotWidth, py);
  ctx.stroke();
  ctx.restore();
}

function resetChartView() {
  app.chartView = null;
  app.chartTouch = null;
  setChartActive(false);
  renderChart();
}

function zoomChartBy({ scaleX = 1, scaleY = 1 }) {
  if (!app.chartView || app.chartPoints.length < 2) return;
  app.chartView = zoomChartViewport({
    viewport: app.chartView,
    scaleX,
    scaleY,
    anchorXRatio: 0.5,
    pointCount: app.chartPoints.length,
  });
  renderChart();
}

function localClamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function touchPoint(touch, canvas) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: touch.clientX - rect.left,
    y: touch.clientY - rect.top,
  };
}

function chartIndexFromPoint(point) {
  if (!app.chartPlot || !app.chartPoints.length) return null;
  const ratio = localClamp(
    (point.x - app.chartPlot.margin.left) / Math.max(1, app.chartPlot.plotWidth),
    0,
    1,
  );
  return Math.round(app.chartPlot.xMin + ratio * (app.chartPlot.xMax - app.chartPlot.xMin));
}

function setChartActive(active) {
  $('#trendCanvas')?.classList.toggle('chart-active', active);
}

function updateChartReadout(index, { prefix = 'Point', persist = true } = {}) {
  if (!Number.isInteger(index) || !app.chartPoints[index]) return;
  if (persist) app.chartTouch = { ...(app.chartTouch ?? {}), inspectIndex: index };
  const point = app.chartPoints[index];
  const parts = [
    `${prefix} ${point.date}`,
    Number.isFinite(point.scaleWeight) ? `scale ${formatWeight(point.scaleWeight)}` : null,
    Number.isFinite(point.trendWeight) ? `trend ${formatWeight(point.trendWeight)}` : null,
    Number.isFinite(point.theoreticalWeight) ? `theory ${formatWeight(point.theoreticalWeight)}` : null,
  ].filter(Boolean);
  setText('chartReadout', parts.join(' | '));
}

function handleChartTouchStart(event) {
  if (!app.chartView || !app.chartPlot) return;
  const canvas = event.currentTarget;
  const touches = [...event.touches].map((touch) => touchPoint(touch, canvas));
  if (touches.length === 1) {
    const index = chartIndexFromPoint(touches[0]);
    updateChartReadout(index);
    setChartActive(true);
    app.chartTouch = {
      ...(app.chartTouch ?? {}),
      mode: 'pending',
      startX: touches[0].x,
      startY: touches[0].y,
      lastX: touches[0].x,
      lastY: touches[0].y,
    };
    renderChart();
    return;
  }

  if (touches.length >= 2) {
    event.preventDefault();
    setChartActive(true);
    const dx = Math.abs(touches[1].x - touches[0].x);
    const dy = Math.abs(touches[1].y - touches[0].y);
    const midpointX = (touches[0].x + touches[1].x) / 2;
    app.chartTouch = {
      mode: 'pinch',
      startDx: Math.max(24, dx),
      startDy: Math.max(24, dy),
      startViewport: { ...app.chartView },
      anchorXRatio: localClamp(
        (midpointX - app.chartPlot.margin.left) / Math.max(1, app.chartPlot.plotWidth),
        0,
        1,
      ),
      inspectIndex: chartIndexFromPoint({ x: midpointX, y: (touches[0].y + touches[1].y) / 2 }),
    };
  }
}

function handleChartTouchMove(event) {
  if (!app.chartView || !app.chartTouch || !app.chartPlot) return;
  const canvas = event.currentTarget;
  const touches = [...event.touches].map((touch) => touchPoint(touch, canvas));

  if (
    (app.chartTouch.mode === 'pending' || app.chartTouch.mode === 'pan') &&
    touches.length === 1
  ) {
    const point = touches[0];
    if (app.chartTouch.mode === 'pending') {
      const intent = classifyChartDragIntent({
        deltaX: point.x - app.chartTouch.startX,
        deltaY: point.y - app.chartTouch.startY,
      });
      if (intent === 'pending') return;
      if (intent === 'page-scroll') {
        app.chartTouch = null;
        setChartActive(false);
        return;
      }
      app.chartTouch.mode = 'pan';
      app.chartTouch.lastX = app.chartTouch.startX;
      app.chartTouch.lastY = app.chartTouch.startY;
    }
    event.preventDefault();
    app.chartView = panChartViewport({
      viewport: app.chartView,
      deltaPixels: point.x - app.chartTouch.lastX,
      plotWidth: app.chartPlot.plotWidth,
      pointCount: app.chartPoints.length,
    });
    app.chartTouch.lastX = point.x;
    app.chartTouch.lastY = point.y;
    updateChartReadout(chartIndexFromPoint(point));
    renderChart();
    return;
  }

  if (app.chartTouch.mode === 'pinch' && touches.length >= 2) {
    event.preventDefault();
    const dx = Math.abs(touches[1].x - touches[0].x);
    const dy = Math.abs(touches[1].y - touches[0].y);
    const scaleX = Math.max(0.25, dx / app.chartTouch.startDx);
    const scaleY = Math.max(0.25, dy / app.chartTouch.startDy);
    app.chartView = zoomChartViewport({
      viewport: app.chartTouch.startViewport,
      scaleX,
      scaleY,
      anchorXRatio: app.chartTouch.anchorXRatio,
      pointCount: app.chartPoints.length,
    });
    setText('chartReadout', `Pinch zoom | X ${scaleX.toFixed(1)}x | Y ${app.chartView.yZoom.toFixed(1)}x`);
    renderChart();
  }
}

function handleChartTouchEnd(event) {
  if (event.touches.length === 0 && app.chartTouch) {
    app.chartTouch = { inspectIndex: app.chartTouch.inspectIndex };
    setChartActive(false);
  }
}

function handleChartPointerDown(event) {
  if (event.pointerType !== 'mouse' || !app.chartView || !app.chartPlot) return;
  event.preventDefault();
  event.currentTarget.setPointerCapture(event.pointerId);
  setChartActive(true);
  const rect = event.currentTarget.getBoundingClientRect();
  const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
  updateChartReadout(chartIndexFromPoint(point));
  app.chartTouch = {
    ...(app.chartTouch ?? {}),
    mode: 'mouse',
    pointerId: event.pointerId,
    lastX: point.x,
    lastY: point.y,
  };
  renderChart();
}

function handleChartPointerMove(event) {
  if (app.chartTouch?.mode !== 'mouse' || app.chartTouch.pointerId !== event.pointerId) return;
  event.preventDefault();
  const rect = event.currentTarget.getBoundingClientRect();
  const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
  app.chartView = panChartViewport({
    viewport: app.chartView,
    deltaPixels: point.x - app.chartTouch.lastX,
    plotWidth: app.chartPlot.plotWidth,
    pointCount: app.chartPoints.length,
  });
  app.chartView = shiftChartY({
    viewport: app.chartView,
    deltaPixels: point.y - app.chartTouch.lastY,
    plotHeight: app.chartPlot.plotHeight,
  });
  app.chartTouch.lastX = point.x;
  app.chartTouch.lastY = point.y;
  updateChartReadout(chartIndexFromPoint(point));
  renderChart();
}

function handleChartPointerUp(event) {
  if (app.chartTouch?.pointerId === event.pointerId) {
    app.chartTouch = { inspectIndex: app.chartTouch.inspectIndex };
    setChartActive(false);
  }
}

function handleChartWheel(event) {
  if (!app.chartView || !app.chartPlot) return;
  event.preventDefault();
  const rect = event.currentTarget.getBoundingClientRect();
  const anchorXRatio = localClamp(
    (event.clientX - rect.left - app.chartPlot.margin.left) / Math.max(1, app.chartPlot.plotWidth),
    0,
    1,
  );
  const scale = event.deltaY < 0 ? 1.16 : 0.86;
  app.chartView = zoomChartViewport({
    viewport: app.chartView,
    scaleX: scale,
    scaleY: event.shiftKey ? scale : 1,
    anchorXRatio,
    pointCount: app.chartPoints.length,
  });
  renderChart();
}

function setCaloriePreset(event) {
  const value = event.currentTarget.dataset.caloriePreset;
  if (!value) return;
  $('#dashboardCalorieAmount').value = value;
  $('#dashboardCalorieAmount').dispatchEvent(new Event('input', { bubbles: true }));
}

async function markZeroCalories() {
  const date = $('#dashboardCalorieDate').value || todayIso();
  const existingCalories = getCaloriesTotalForDate(date);
  if (existingCalories > 0) {
    toast('This date already has calories. Delete them first to mark zero.');
    return;
  }

  const existing = app.state.calories.find(
    (entry) => entry.date === date && normalizeCalories(entry.calories) === 0,
  );
  const entry = {
    id: existing?.id ?? uid(),
    date,
    label: 'Fasted / no food',
    calories: 0,
    createdAt: existing?.createdAt ?? new Date().toISOString(),
  };

  if (existing) {
    Object.assign(existing, entry);
  } else {
    app.state.calories.push(entry);
  }
  app.selectedDate = date;
  await persistState();
  syncDateFields(date);
  render();
  toast('Zero-calorie day logged.');
}

async function createVault(event) {
  event.preventDefault();
  const passphrase = $('#setupPassphrase').value.trim();
  if (passphrase.length < 8) {
    toast('Use at least 8 characters.');
    return;
  }
  const settings = targetSettingsFromFields('setup');
  if (!validateTargetSettings(settings)) return;

  const salt = crypto.getRandomValues(new Uint8Array(16));
  app.key = await deriveKey(passphrase, salt);
  app.state = clone(defaultState);
  app.state.settings = settings;
  app.vaultRecord = {
    version: 1,
    salt: toBase64(salt),
    iv: '',
    payload: '',
  };
  await persistState();
  $('#setupForm').reset();
  setUnlockedMode();
  toast('Vault created.');
}

async function unlockVault(event) {
  event.preventDefault();
  try {
    const passphrase = $('#unlockPassphrase').value;
    app.key = await deriveKey(passphrase, fromBase64(app.vaultRecord.salt));
    app.state = await decryptState(app.vaultRecord, app.key);
    $('#unlockPassphrase').value = '';
    setUnlockedMode();
    toast('Unlocked.');
  } catch (error) {
    app.key = null;
    app.state = null;
    toast('Passphrase did not unlock the vault.');
  }
}

async function saveCalories(event) {
  event.preventDefault();
  const isDashboard = event.currentTarget.id === 'dashboardCalorieForm';
  const idField = isDashboard ? $('#dashboardCalorieEntryId') : $('#calorieEntryId');
  const dateField = isDashboard ? $('#dashboardCalorieDate') : $('#calorieDate');
  const labelField = isDashboard ? $('#dashboardCalorieLabel') : $('#calorieLabel');
  const amountField = isDashboard ? $('#dashboardCalorieAmount') : $('#calorieAmount');
  const id = idField.value || uid();
  const entry = {
    id,
    date: dateField.value,
    label: labelField.value.trim() || 'Calories',
    calories: normalizeCalories(amountField.value),
    createdAt: new Date().toISOString(),
  };

  app.selectedDate = entry.date;
  const index = app.state.calories.findIndex((item) => item.id === id);
  if (index >= 0) {
    entry.createdAt = app.state.calories[index].createdAt;
    app.state.calories[index] = entry;
  } else {
    app.state.calories.push(entry);
  }
  await persistState();
  idField.value = '';
  labelField.value = isDashboard ? 'Coffee with milk' : '';
  amountField.value = '100';
  syncDateFields(app.selectedDate);
  render();
  toast('Calories saved.');
}

async function saveWeight(event) {
  event.preventDefault();
  const isDashboard = event.currentTarget.id === 'dashboardWeightForm';
  const dateField = isDashboard ? $('#dashboardWeightDate') : $('#weightDate');
  const amountField = isDashboard ? $('#dashboardWeightAmount') : $('#weightAmount');
  const date = dateField.value;
  const entry = {
    date,
    weight: normalizeWeight(amountField.value),
    createdAt: new Date().toISOString(),
  };
  const index = app.state.weights.findIndex((item) => item.date === date);
  if (index >= 0) {
    entry.createdAt = app.state.weights[index].createdAt;
    app.state.weights[index] = entry;
  } else {
    app.state.weights.push(entry);
  }
  app.selectedDate = date;
  await persistState();
  syncDateFields(date);
  amountField.value = '';
  render();
  toast('Weight saved.');
}

async function saveSettings(event) {
  event.preventDefault();
  const settings = targetSettingsFromFields('settings');
  if (!validateTargetSettings(settings)) return;
  app.state.settings = settings;
  await persistState();
  render();
  toast('Targets saved.');
}

async function loadDemoWeek() {
  const demo = buildDemoWeekData({
    today: todayIso(),
    settings: app.state.settings,
  });
  app.state.demoBackup = {
    calories: app.state.calories.filter((entry) => entry.source !== 'demo'),
    weights: app.state.weights.filter((entry) => entry.source !== 'demo'),
  };
  app.state.calories = demo.calories;
  app.state.weights = demo.weights;
  app.selectedDate = todayIso();
  syncDateFields(app.selectedDate);
  await persistState();
  render();
  toast('One-week demo loaded.');
}

async function removeDemoWeek() {
  if (app.state.demoBackup) {
    app.state.calories = app.state.demoBackup.calories ?? [];
    app.state.weights = app.state.demoBackup.weights ?? [];
  } else {
    app.state.calories = app.state.calories.filter((entry) => entry.source !== 'demo');
    app.state.weights = app.state.weights.filter((entry) => entry.source !== 'demo');
  }
  app.state.demoBackup = null;
  await persistState();
  render();
  toast('Demo data removed.');
}

async function handleListClick(event) {
  const calorieEditId = event.target.dataset.editCalorie;
  const calorieDeleteId = event.target.dataset.deleteCalorie;
  const weightEditDate = event.target.dataset.editWeight;
  const weightDeleteDate = event.target.dataset.deleteWeight;

  if (calorieEditId) {
    const entry = app.state.calories.find((item) => item.id === calorieEditId);
    if (!entry) return;
    $('#calorieEntryId').value = entry.id;
    $('#calorieDate').value = entry.date;
    $('#calorieLabel').value = entry.label;
    $('#calorieAmount').value = entry.calories;
    showSection('logSection');
    return;
  }

  if (calorieDeleteId) {
    app.state.calories = app.state.calories.filter((item) => item.id !== calorieDeleteId);
    await persistState();
    render();
    toast('Calories deleted.');
    return;
  }

  if (weightEditDate) {
    const entry = app.state.weights.find((item) => item.date === weightEditDate);
    if (!entry) return;
    $('#weightDate').value = entry.date;
    $('#weightAmount').value = entry.weight;
    showSection('logSection');
    return;
  }

  if (weightDeleteDate) {
    app.state.weights = app.state.weights.filter((item) => item.date !== weightDeleteDate);
    await persistState();
    render();
    toast('Weight deleted.');
  }
}

function exportJson() {
  $('#exportOutput').value = JSON.stringify(app.state, null, 2);
  app.exportFormat = 'json';
  toast('JSON export ready.');
}

function exportCsv() {
  const rows = [
    ['type', 'date', 'label', 'calories', 'weight'],
    ...app.state.calories.map((entry) => [
      'calorie',
      entry.date,
      entry.label,
      entry.calories,
      '',
    ]),
    ...app.state.weights.map((entry) => ['weight', entry.date, '', '', entry.weight]),
  ];
  $('#exportOutput').value = rows.map((row) => row.map(csvCell).join(',')).join('\n');
  app.exportFormat = 'csv';
  toast('CSV export ready.');
}

function downloadExport() {
  const output = $('#exportOutput');
  if (!output.value.trim()) {
    exportJson();
  }
  const extension = app.exportFormat === 'csv' ? 'csv' : 'json';
  const mime = app.exportFormat === 'csv' ? 'text/csv' : 'application/json';
  const blob = new Blob([output.value], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `deficit-drop-${todayIso()}.${extension}`;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  toast('Download started.');
}

function csvCell(value) {
  const text = String(value ?? '');
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

async function importJson(event) {
  const file = event.target.files?.[0];
  if (!file) return;

  try {
    const imported = JSON.parse(await file.text());
    validateImportedState(imported);
    app.state = imported;
    await persistState();
    render();
    toast('Import saved.');
  } catch (error) {
    toast('Import was not valid.');
  } finally {
    event.target.value = '';
  }
}

function saveSyncSettings(event) {
  event.preventDefault();
  const config = writeSyncConfig(syncConfigFromFields());
  $('#syncToken').value = config.token;
  $('#syncGistId').value = config.gistId;
  updateSyncStatus(
    config.gistId
      ? `Sync settings saved for Gist ${config.gistId.slice(0, 8)}...`
      : 'Sync settings saved. Create a cloud vault next.',
    true,
  );
}

async function createCloudBackup() {
  try {
    const config = requireSyncConfig({ gistRequired: false });
    await persistState();
    const gist = await githubRequest('/gists', {
      token: config.token,
      method: 'POST',
      body: {
        description: 'Deficit Drop encrypted vault backup',
        public: false,
        files: {
          [CLOUD_FILE_NAME]: {
            content: cloudFileContent(),
          },
        },
      },
    });
    const nextConfig = writeSyncConfig({ ...config, gistId: gist.id });
    $('#syncGistId').value = nextConfig.gistId;
    updateSyncStatus(`Cloud vault created: ${gist.id.slice(0, 8)}...`, true);
  } catch (error) {
    updateSyncStatus(error.message || 'Cloud vault could not be created.', true);
  }
}

async function pushCloudBackup() {
  try {
    const config = requireSyncConfig();
    await persistState();
    await githubRequest(`/gists/${encodeURIComponent(config.gistId)}`, {
      token: config.token,
      method: 'PATCH',
      body: {
        files: {
          [CLOUD_FILE_NAME]: {
            content: cloudFileContent(),
          },
        },
      },
    });
    updateSyncStatus(`Encrypted backup pushed at ${new Date().toLocaleTimeString()}.`, true);
  } catch (error) {
    updateSyncStatus(error.message || 'Cloud backup could not be pushed.', true);
  }
}

async function pullCloudBackup({ source = 'settings' } = {}) {
  try {
    const config = requireSyncConfig({ source });
    if (app.state) {
      const confirmed = confirm('Replace this device vault with the encrypted cloud backup?');
      if (!confirmed) return;
    }
    const gist = await githubRequest(`/gists/${encodeURIComponent(config.gistId)}`, {
      token: config.token,
    });
    const file = gist.files?.[CLOUD_FILE_NAME];
    if (!file) throw new Error(`Gist does not contain ${CLOUD_FILE_NAME}.`);
    const content =
      file.content ??
      (file.raw_url ? await fetch(file.raw_url).then((response) => response.text()) : null);
    if (!content) throw new Error('Cloud backup file was empty.');
    const record = parseCloudEnvelope(content);
    await putVaultRecord(record);
    app.vaultRecord = record;
    app.key = null;
    app.state = null;
    setAuthMode(true);
    updateSyncStatus('Cloud backup pulled. Unlock with the vault passphrase.', true);
  } catch (error) {
    updateSyncStatus(error.message || 'Cloud backup could not be pulled.', true);
  }
}

async function restoreCloudBackup(event) {
  event.preventDefault();
  await pullCloudBackup({ source: 'restore' });
}

function validateImportedState(value) {
  if (!value || typeof value !== 'object') throw new Error('Missing state');
  if (!value.settings || !Array.isArray(value.calories) || !Array.isArray(value.weights)) {
    throw new Error('Invalid state shape');
  }
}

function lockVault() {
  app.key = null;
  app.state = null;
  app.selectedDate = todayIso();
  setAuthMode(true);
  toast('Locked.');
}

async function resetVault() {
  const confirmed = confirm('Delete the encrypted vault on this device?');
  if (!confirmed) return;
  await deleteVaultRecord();
  app.key = null;
  app.state = null;
  app.vaultRecord = null;
  setAuthMode(false);
  toast('Vault deleted.');
}

function bindEvents() {
  $('#setupForm').addEventListener('submit', createVault);
  $('#unlockForm').addEventListener('submit', unlockVault);
  $('#restoreSyncForm').addEventListener('submit', restoreCloudBackup);
  $('#calorieForm').addEventListener('submit', saveCalories);
  $('#dashboardCalorieForm').addEventListener('submit', saveCalories);
  $('#weightForm').addEventListener('submit', saveWeight);
  $('#dashboardWeightForm').addEventListener('submit', saveWeight);
  $('#settingsForm').addEventListener('submit', saveSettings);
  $('#syncSettingsForm').addEventListener('submit', saveSyncSettings);
  $('#calorieList').addEventListener('click', handleListClick);
  $('#weightList').addEventListener('click', handleListClick);
  $('#exportJson').addEventListener('click', exportJson);
  $('#exportCsv').addEventListener('click', exportCsv);
  $('#downloadExport').addEventListener('click', downloadExport);
  $('#importJson').addEventListener('change', importJson);
  $('#createCloudBackup').addEventListener('click', createCloudBackup);
  $('#pushCloudBackup').addEventListener('click', pushCloudBackup);
  $('#pullCloudBackup').addEventListener('click', pullCloudBackup);
  $('#loadDemoWeek').addEventListener('click', loadDemoWeek);
  $('#removeDemoWeek').addEventListener('click', removeDemoWeek);
  $('#lockVault').addEventListener('click', lockVault);
  $('#resetVault').addEventListener('click', resetVault);
  $('#markZeroCalories').addEventListener('click', markZeroCalories);
  $('#chartReset').addEventListener('click', resetChartView);
  $('#chartZoomXIn').addEventListener('click', () => zoomChartBy({ scaleX: 1.45 }));
  $('#chartZoomXOut').addEventListener('click', () => zoomChartBy({ scaleX: 0.72 }));
  $('#chartZoomYIn').addEventListener('click', () => zoomChartBy({ scaleY: 1.35 }));
  $('#chartZoomYOut').addEventListener('click', () => zoomChartBy({ scaleY: 0.74 }));
  $$('[data-calorie-preset]').forEach((button) => {
    button.addEventListener('click', setCaloriePreset);
  });

  const canvas = $('#trendCanvas');
  canvas.addEventListener('touchstart', handleChartTouchStart, { passive: false });
  canvas.addEventListener('touchmove', handleChartTouchMove, { passive: false });
  canvas.addEventListener('touchend', handleChartTouchEnd, { passive: false });
  canvas.addEventListener('touchcancel', handleChartTouchEnd, { passive: false });
  canvas.addEventListener('pointerdown', handleChartPointerDown);
  canvas.addEventListener('pointermove', handleChartPointerMove);
  canvas.addEventListener('pointerup', handleChartPointerUp);
  canvas.addEventListener('pointercancel', handleChartPointerUp);
  canvas.addEventListener('wheel', handleChartWheel, { passive: false });
  window.addEventListener('resize', () => {
    if (app.state) renderChart();
  });

  $$('.tab-button').forEach((button) => {
    button.addEventListener('click', () => showSection(button.dataset.section));
  });

  $$('.range-button').forEach((button) => {
    button.addEventListener('click', () => {
      app.graphRange = button.dataset.range;
      app.chartView = null;
      $$('.range-button').forEach((item) => item.classList.toggle('active', item === button));
      renderChart();
    });
  });

  for (const selector of ['#calorieDate', '#dashboardCalorieDate']) {
    $(selector).addEventListener('change', (event) => {
      app.selectedDate = event.target.value;
      syncDateFields(app.selectedDate);
      render();
    });
  }

  for (const selector of ['#weightDate', '#dashboardWeightDate']) {
    $(selector).addEventListener('change', (event) => {
      app.selectedDate = event.target.value;
      syncDateFields(app.selectedDate);
      render();
    });
  }
}

async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  try {
    let refreshing = false;
    const hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) return;
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });
    const registration = await navigator.serviceWorker.register('./sw.js');
    await registration.update();
    if (registration.waiting) {
      registration.waiting.postMessage({ type: 'SKIP_WAITING' });
    }
  } catch (error) {
    console.warn('Service worker registration failed', error);
  }
}

async function init() {
  bindEvents();
  syncDateFields(todayIso());
  app.db = await openDatabase();
  app.vaultRecord = await getVaultRecord();
  window.__deficitDropDebug = {
    getChartView: () => ({ ...(app.chartView ?? {}) }),
    getChartReadout: () => $('#chartReadout')?.textContent ?? '',
    getChartWindow: () => $('#chartWindowLabel')?.textContent ?? '',
  };
  setAuthMode(Boolean(app.vaultRecord));
  await registerServiceWorker();
}

init().catch((error) => {
  console.error(error);
  toast('App could not start.');
});

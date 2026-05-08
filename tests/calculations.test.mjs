import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildDemoWeekData,
  buildChartViewport,
  classifyChartDragIntent,
  computeDeficitSummary,
  computeDeficitCalendar,
  computeDailyCalorieRows,
  computeGoalPace,
  computeLoggingStreak,
  computeMomentumStats,
  computeTrendSeries,
  computePeriodChanges,
  computePredictions,
  computeChartYDomain,
  formatChartTickLabel,
  panChartViewport,
  weekStartIso,
  zoomChartViewport,
} from '../app-core.js';

test('calculates total calorie debt from pounds to lose', () => {
  const summary = computeDeficitSummary({
    startWeight: 182,
    goalWeight: 150,
    maintenanceCalories: 1500,
    calorieDays: [],
  });

  assert.equal(summary.totalDebtCalories, 112000);
  assert.equal(summary.remainingDebtCalories, 112000);
});

test('converts a 500 calorie daily deficit into one pound per week', () => {
  const summary = computeDeficitSummary({
    startWeight: 182,
    goalWeight: 150,
    maintenanceCalories: 1500,
    calorieDays: Array.from({ length: 7 }, (_, index) => ({
      date: `2026-05-${String(index + 1).padStart(2, '0')}`,
      eatenCalories: 1000,
    })),
  });

  assert.equal(summary.cumulativeDeficitCalories, 3500);
  assert.equal(summary.theoreticalWeight, 181);
  assert.equal(summary.remainingDebtCalories, 108500);
});

test('over-baseline days increase the remaining calorie debt', () => {
  const summary = computeDeficitSummary({
    startWeight: 182,
    goalWeight: 150,
    maintenanceCalories: 1500,
    calorieDays: [{ date: '2026-05-01', eatenCalories: 1700 }],
  });

  assert.equal(summary.cumulativeDeficitCalories, -200);
  assert.equal(summary.remainingDebtCalories, 112200);
  assert.equal(summary.theoreticalWeight, 182.06);
});

test('zero-calorie logged days reduce remaining debt by the full baseline burn', () => {
  const summary = computeDeficitSummary({
    startWeight: 182,
    goalWeight: 150,
    maintenanceCalories: 1500,
    calorieDays: [{ date: '2026-05-01', eatenCalories: 0 }],
  });

  const rows = computeDailyCalorieRows({
    startWeight: 182,
    maintenanceCalories: 1500,
    calorieDays: [{ date: '2026-05-01', eatenCalories: 0 }],
  });

  assert.equal(summary.cumulativeDeficitCalories, 1500);
  assert.equal(summary.remainingDebtCalories, 110500);
  assert.equal(summary.theoreticalWeight, 181.57);
  assert.equal(rows[0].deficitCalories, 1500);
});

test('unlogged days do not assume a fast', () => {
  const summary = computeDeficitSummary({
    startWeight: 182,
    goalWeight: 150,
    maintenanceCalories: 1500,
    calorieDays: [],
  });

  assert.equal(summary.cumulativeDeficitCalories, 0);
  assert.equal(summary.remainingDebtCalories, 112000);
});

test('builds raw, trend, and scale-vs-trend weight values', () => {
  const series = computeTrendSeries([
    { date: '2026-05-01', weight: 182 },
    { date: '2026-05-02', weight: 181 },
    { date: '2026-05-03', weight: 180 },
  ]);

  assert.deepEqual(series.map((point) => point.date), [
    '2026-05-01',
    '2026-05-02',
    '2026-05-03',
  ]);
  assert.equal(series[0].trendWeight, 182);
  assert.equal(series[1].trendWeight, 181.8);
  assert.equal(series[2].trendWeight, 181.44);
  assert.equal(series[2].scaleTrendDifference, -1.44);
});

test('computes available period changes from trend weight', () => {
  const entries = Array.from({ length: 31 }, (_, index) => ({
    date: `2026-05-${String(index + 1).padStart(2, '0')}`,
    weight: 182 - index * 0.2,
  }));
  const changes = computePeriodChanges(computeTrendSeries(entries));

  assert.equal(changes[3], -0.6);
  assert.equal(changes[7], -1.4);
  assert.equal(changes[14], -2.78);
  assert.equal(changes[30], -5.2);
});

test('predicts seven, fourteen, and twenty-one day weights from recent trend rate', () => {
  const entries = Array.from({ length: 8 }, (_, index) => ({
    date: `2026-05-${String(index + 1).padStart(2, '0')}`,
    weight: 182 - index * 0.5,
  }));

  const predictions = computePredictions(computeTrendSeries(entries), [7, 14, 21]);

  assert.equal(predictions[7].predictedWeight, 178.16);
  assert.equal(predictions[14].predictedWeight, 176.24);
  assert.equal(predictions[21].predictedWeight, 174.32);
});

test('computes current calorie logging streak ending today', () => {
  const streak = computeLoggingStreak(
    [
      { date: '2026-05-02', eatenCalories: 1200 },
      { date: '2026-05-04', eatenCalories: 1000 },
      { date: '2026-05-05', eatenCalories: 900 },
      { date: '2026-05-06', eatenCalories: 1100 },
    ],
    '2026-05-06',
  );

  assert.equal(streak, 3);
});

test('counts explicit zero-calorie days as logged days', () => {
  const streak = computeLoggingStreak(
    [
      { date: '2026-05-04', eatenCalories: 0 },
      { date: '2026-05-05', eatenCalories: 900 },
      { date: '2026-05-06', eatenCalories: 0 },
    ],
    '2026-05-06',
  );

  assert.equal(streak, 3);
});

test('builds a 28 day deficit calendar with deficit and surplus days', () => {
  const calendar = computeDeficitCalendar({
    calorieDays: [
      { date: '2026-05-05', eatenCalories: 1000 },
      { date: '2026-05-06', eatenCalories: 1700 },
    ],
    maintenanceCalories: 1500,
    endDate: '2026-05-06',
    days: 3,
  });

  assert.deepEqual(calendar.map((day) => day.date), [
    '2026-05-04',
    '2026-05-05',
    '2026-05-06',
  ]);
  assert.equal(calendar[0].status, 'empty');
  assert.equal(calendar[1].status, 'deficit');
  assert.equal(calendar[1].deficitCalories, 500);
  assert.equal(calendar[2].status, 'surplus');
  assert.equal(calendar[2].deficitCalories, -200);
});

test('computes planned and actual calorie pace toward goal', () => {
  const pace = computeGoalPace({
    settings: {
      startWeight: 182,
      goalWeight: 150,
      dailyBudget: 1200,
      maintenanceCalories: 1500,
    },
    summary: {
      remainingDebtCalories: 108500,
      cumulativeDeficitCalories: 3500,
    },
    calorieDays: Array.from({ length: 7 }, (_, index) => ({
      date: `2026-05-${String(index + 1).padStart(2, '0')}`,
      eatenCalories: 1000,
    })),
    today: '2026-05-07',
  });

  assert.equal(pace.plannedDailyDeficit, 300);
  assert.equal(pace.plannedPoundsPerWeek, 0.6);
  assert.equal(pace.actualAverageDeficit7, 500);
  assert.equal(pace.actualPoundsPerWeek7, 1);
  assert.equal(pace.daysToGoalByActual7, 217);
  assert.equal(pace.goalDateByActual7, '2026-12-10');
});

test('computes motivational momentum stats for today and next pound', () => {
  const stats = computeMomentumStats({
    maintenanceCalories: 1500,
    dailyBudget: 1200,
    totalDebtCalories: 112000,
    cumulativeDeficitCalories: 3900,
    calorieDays: [
      { date: '2026-05-04', eatenCalories: 1300 },
      { date: '2026-05-05', eatenCalories: 1000 },
      { date: '2026-05-06', eatenCalories: 900 },
    ],
    today: '2026-05-06',
  });

  assert.equal(stats.todayDeficitCalories, 600);
  assert.equal(stats.last7DeficitCalories, 1300);
  assert.equal(stats.averageEaten7, 1067);
  assert.equal(stats.caloriesToNextPound, 3100);
  assert.equal(stats.wholePoundsBanked, 1);
  assert.equal(stats.budgetBufferToday, 300);
});

test('treats an explicit zero-calorie today as a full baseline deficit', () => {
  const stats = computeMomentumStats({
    maintenanceCalories: 1500,
    dailyBudget: 1200,
    totalDebtCalories: 112000,
    cumulativeDeficitCalories: 1500,
    calorieDays: [{ date: '2026-05-06', eatenCalories: 0 }],
    today: '2026-05-06',
  });

  assert.equal(stats.todayDeficitCalories, 1500);
  assert.equal(stats.budgetBufferToday, 1200);
});

test('builds a one week demo dataset ending on the selected day', () => {
  const demo = buildDemoWeekData({
    today: '2026-05-08',
    settings: {
      startWeight: 182,
      dailyBudget: 1200,
      maintenanceCalories: 1500,
    },
  });

  assert.equal(demo.calories.length, 32);
  assert.equal(demo.weights.length, 8);
  assert.equal(demo.weights[0].date, '2026-05-01');
  assert.equal(demo.weights.at(-1).date, '2026-05-08');
  assert.equal(demo.weights[0].weight, 182.4);
  assert.equal(demo.weights.at(-1).weight, 180.4);
  assert.equal(demo.calories.every((entry) => entry.source === 'demo'), true);
  assert.equal(demo.weights.every((entry) => entry.source === 'demo'), true);
});

test('builds a chart viewport and pans it within available points', () => {
  const viewport = buildChartViewport({ pointCount: 30, desiredWindow: 8 });
  assert.deepEqual(viewport, {
    xMin: 22,
    xMax: 29,
    yZoom: 1,
    yOffset: 0,
  });

  const pannedLeft = panChartViewport({
    viewport,
    deltaPixels: 200,
    plotWidth: 400,
    pointCount: 30,
  });
  assert.deepEqual(pannedLeft, {
    xMin: 18.5,
    xMax: 25.5,
    yZoom: 1,
    yOffset: 0,
  });

  const clamped = panChartViewport({
    viewport: pannedLeft,
    deltaPixels: -2000,
    plotWidth: 400,
    pointCount: 30,
  });
  assert.deepEqual(clamped, {
    xMin: 22,
    xMax: 29,
    yZoom: 1,
    yOffset: 0,
  });
});

test('zooms chart viewport around x anchor and tightens y domain', () => {
  const viewport = buildChartViewport({ pointCount: 30, desiredWindow: 10 });
  const zoomed = zoomChartViewport({
    viewport,
    scaleX: 2,
    scaleY: 2,
    anchorXRatio: 0.5,
    pointCount: 30,
  });

  assert.equal(Number((zoomed.xMax - zoomed.xMin).toFixed(2)), 4.5);
  assert.equal(zoomed.yZoom, 2);

  const loose = computeChartYDomain([181, 181.5, 182], { yZoom: 1, yOffset: 0 });
  const tight = computeChartYDomain([181, 181.5, 182], { yZoom: 2, yOffset: 0 });
  assert.equal(loose.min, 180.7);
  assert.equal(loose.max, 182.3);
  assert.equal(tight.min, 181.1);
  assert.equal(tight.max, 181.9);
});

test('classifies mobile chart drags so vertical swipes keep page scroll', () => {
  assert.equal(classifyChartDragIntent({ deltaX: 5, deltaY: 4 }), 'pending');
  assert.equal(classifyChartDragIntent({ deltaX: 34, deltaY: 9 }), 'chart-pan');
  assert.equal(classifyChartDragIntent({ deltaX: 9, deltaY: 34 }), 'page-scroll');
});

test('formats dense mobile chart tick labels without crowding the axis', () => {
  assert.equal(formatChartTickLabel('2026-05-06', 'daily', 8), '06');
  assert.equal(formatChartTickLabel('2026-05-06', 'daily', 24), '05/06');
  assert.equal(formatChartTickLabel('2026-05-04', 'weekly', 6), '05/04');
  assert.equal(formatChartTickLabel('2026-05', 'monthly', 6), 'May 26');
});

test('computes Monday week starts without local timezone drift', () => {
  assert.equal(weekStartIso('2026-05-04'), '2026-05-04');
  assert.equal(weekStartIso('2026-05-03'), '2026-04-27');
  assert.equal(weekStartIso('2026-05-10'), '2026-05-04');
});

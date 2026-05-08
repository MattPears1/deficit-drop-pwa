const CALORIES_PER_POUND = 3500;
const DEFAULT_TREND_ALPHA = 0.2;

function round(value, decimals = 2) {
  if (!Number.isFinite(value)) return 0;
  const factor = 10 ** decimals;
  const rounded = Math.round((value + Number.EPSILON) * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function byDateAscending(a, b) {
  return String(a.date).localeCompare(String(b.date));
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

export function formatIsoDate(date) {
  return date.toISOString().slice(0, 10);
}

export function addDays(isoDate, days) {
  const [year, month, day] = isoDate.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return formatIsoDate(date);
}

export function daysBetween(startIso, endIso) {
  const [startYear, startMonth, startDay] = startIso.split('-').map(Number);
  const [endYear, endMonth, endDay] = endIso.split('-').map(Number);
  const start = Date.UTC(startYear, startMonth - 1, startDay);
  const end = Date.UTC(endYear, endMonth - 1, endDay);
  return Math.round((end - start) / 86400000);
}

export function weekStartIso(isoDate) {
  const [year, month, day] = String(isoDate).split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const weekday = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() - weekday + 1);
  return formatIsoDate(date);
}

export function normalizeCalories(value) {
  const calories = Number(value);
  return Number.isFinite(calories) ? Math.max(0, Math.round(calories)) : 0;
}

export function normalizeWeight(value) {
  const weight = Number(value);
  return Number.isFinite(weight) ? round(weight, 1) : 0;
}

export function computeDeficitSummary({
  startWeight,
  goalWeight,
  maintenanceCalories,
  calorieDays,
}) {
  const totalDebtCalories = Math.max(
    0,
    Math.round((Number(startWeight) - Number(goalWeight)) * CALORIES_PER_POUND),
  );
  const baseline = normalizeCalories(maintenanceCalories);
  const sortedDays = [...(calorieDays ?? [])].sort(byDateAscending);
  const cumulativeDeficitCalories = sortedDays.reduce((total, day) => {
    return total + (baseline - normalizeCalories(day.eatenCalories));
  }, 0);

  const theoreticalWeight = round(
    Number(startWeight) - cumulativeDeficitCalories / CALORIES_PER_POUND,
    2,
  );
  const remainingDebtCalories = Math.round(totalDebtCalories - cumulativeDeficitCalories);
  const poundsRemoved = round(cumulativeDeficitCalories / CALORIES_PER_POUND, 2);
  const percentComplete = totalDebtCalories
    ? round((cumulativeDeficitCalories / totalDebtCalories) * 100, 1)
    : 0;

  return {
    totalDebtCalories,
    cumulativeDeficitCalories: Math.round(cumulativeDeficitCalories),
    remainingDebtCalories,
    theoreticalWeight,
    poundsRemoved,
    percentComplete,
  };
}

export function computeDailyCalorieRows({
  startWeight,
  maintenanceCalories,
  calorieDays,
}) {
  const baseline = normalizeCalories(maintenanceCalories);
  let cumulativeDeficitCalories = 0;

  return [...(calorieDays ?? [])].sort(byDateAscending).map((day) => {
    const eatenCalories = normalizeCalories(day.eatenCalories);
    const deficitCalories = baseline - eatenCalories;
    cumulativeDeficitCalories += deficitCalories;

    return {
      date: day.date,
      eatenCalories,
      deficitCalories,
      cumulativeDeficitCalories,
      theoreticalWeight: round(
        Number(startWeight) - cumulativeDeficitCalories / CALORIES_PER_POUND,
        2,
      ),
    };
  });
}

export function computeTrendSeries(entries, alpha = DEFAULT_TREND_ALPHA) {
  const sortedEntries = [...(entries ?? [])]
    .filter((entry) => entry.date && Number.isFinite(Number(entry.weight)))
    .sort(byDateAscending);
  let previousTrend = null;

  return sortedEntries.map((entry) => {
    const weight = normalizeWeight(entry.weight);
    const trendWeight =
      previousTrend === null
        ? weight
        : previousTrend + alpha * (weight - previousTrend);
    previousTrend = trendWeight;

    return {
      date: entry.date,
      weight,
      trendWeight: round(trendWeight, 2),
      scaleTrendDifference: round(weight - trendWeight, 2),
    };
  });
}

export function computePeriodChanges(trendSeries, periods = [3, 7, 14, 30]) {
  const sortedSeries = [...(trendSeries ?? [])].sort(byDateAscending);
  const last = sortedSeries.at(-1);
  if (!last) return Object.fromEntries(periods.map((period) => [period, null]));

  return Object.fromEntries(
    periods.map((period) => {
      const previous = sortedSeries[sortedSeries.length - 1 - period];
      return [
        period,
        previous ? round(last.trendWeight - previous.trendWeight, 2) : null,
      ];
    }),
  );
}

export function computeWeeklyComparison(trendSeries) {
  const sortedSeries = [...(trendSeries ?? [])].sort(byDateAscending);
  const last = sortedSeries.at(-1);
  const lastWeek = sortedSeries.at(-8);
  const previousWeek = sortedSeries.at(-15);

  return {
    thisWeek: last && lastWeek ? round(last.trendWeight - lastWeek.trendWeight, 2) : null,
    previousWeek:
      lastWeek && previousWeek
        ? round(lastWeek.trendWeight - previousWeek.trendWeight, 2)
        : null,
  };
}

export function computePredictions(trendSeries, horizons = [7, 14, 21]) {
  const sortedSeries = [...(trendSeries ?? [])].sort(byDateAscending);
  const last = sortedSeries.at(-1);
  const anchor = sortedSeries.at(-8) ?? sortedSeries[0];
  const days = last && anchor ? Math.max(1, daysBetween(anchor.date, last.date)) : 1;
  const dailyRate =
    last && anchor ? (last.trendWeight - anchor.trendWeight) / days : 0;

  return Object.fromEntries(
    horizons.map((horizon) => [
      horizon,
      {
        horizon,
        dailyRate: round(dailyRate, 3),
        predictedWeight: last ? round(last.trendWeight + dailyRate * horizon, 2) : null,
        date: last ? addDays(last.date, horizon) : null,
      },
    ]),
  );
}

export function computeLoggingStreak(calorieDays, endDate = todayIso()) {
  const loggedDates = new Set(
    (calorieDays ?? [])
      .filter((day) => day.date && Number.isFinite(Number(day.eatenCalories)))
      .map((day) => day.date),
  );
  let streak = 0;
  let cursor = endDate;

  while (loggedDates.has(cursor)) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }

  return streak;
}

export function computeDeficitCalendar({
  calorieDays,
  maintenanceCalories,
  endDate = todayIso(),
  days = 28,
}) {
  const baseline = normalizeCalories(maintenanceCalories);
  const byDate = new Map(
    (calorieDays ?? []).map((day) => [day.date, normalizeCalories(day.eatenCalories)]),
  );

  return Array.from({ length: days }, (_, index) => {
    const date = addDays(endDate, index - days + 1);
    const eatenCalories = byDate.get(date);
    if (eatenCalories === undefined) {
      return {
        date,
        eatenCalories: null,
        deficitCalories: null,
        status: 'empty',
      };
    }

    const deficitCalories = baseline - eatenCalories;
    return {
      date,
      eatenCalories,
      deficitCalories,
      status:
        deficitCalories > 0
          ? 'deficit'
          : deficitCalories < 0
            ? 'surplus'
            : 'even',
    };
  });
}

export function computeGoalPace({
  settings,
  summary,
  calorieDays,
  today = todayIso(),
}) {
  const plannedDailyDeficit = Math.round(
    normalizeCalories(settings.maintenanceCalories) - normalizeCalories(settings.dailyBudget),
  );
  const recentDays = [...(calorieDays ?? [])]
    .sort(byDateAscending)
    .slice(-7);
  const actualAverageDeficit7 = recentDays.length
    ? Math.round(
        recentDays.reduce((total, day) => {
          return (
            total +
            (normalizeCalories(settings.maintenanceCalories) -
              normalizeCalories(day.eatenCalories))
          );
        }, 0) / recentDays.length,
      )
    : null;
  const daysToGoalByActual7 =
    actualAverageDeficit7 && actualAverageDeficit7 > 0
      ? Math.ceil(summary.remainingDebtCalories / actualAverageDeficit7)
      : null;

  return {
    plannedDailyDeficit,
    plannedPoundsPerWeek: round(
      (plannedDailyDeficit * 7) / CALORIES_PER_POUND,
      2,
    ),
    actualAverageDeficit7,
    actualPoundsPerWeek7:
      actualAverageDeficit7 === null
        ? null
        : round((actualAverageDeficit7 * 7) / CALORIES_PER_POUND, 2),
    daysToGoalByActual7,
    goalDateByActual7:
      daysToGoalByActual7 === null ? null : addDays(today, daysToGoalByActual7),
  };
}

export function computeMomentumStats({
  maintenanceCalories,
  dailyBudget,
  totalDebtCalories,
  cumulativeDeficitCalories,
  calorieDays,
  today = todayIso(),
}) {
  const baseline = normalizeCalories(maintenanceCalories);
  const budget = normalizeCalories(dailyBudget);
  const recentDays = [...(calorieDays ?? [])]
    .filter((day) => daysBetween(day.date, today) >= 0 && daysBetween(day.date, today) <= 6)
    .sort(byDateAscending);
  const todayEntry = (calorieDays ?? []).find((day) => day.date === today);
  const todayEaten = todayEntry ? normalizeCalories(todayEntry.eatenCalories) : 0;
  const todayDeficitCalories = todayEntry ? baseline - todayEaten : 0;
  const last7DeficitCalories = recentDays.reduce((total, day) => {
    return total + (baseline - normalizeCalories(day.eatenCalories));
  }, 0);
  const averageEaten7 = recentDays.length
    ? Math.round(
        recentDays.reduce((total, day) => total + normalizeCalories(day.eatenCalories), 0) /
          recentDays.length,
      )
    : null;
  const positiveDeficit = Math.max(0, Math.round(cumulativeDeficitCalories));
  const remainingInCurrentPound = CALORIES_PER_POUND - (positiveDeficit % CALORIES_PER_POUND);
  const caloriesToNextPound =
    positiveDeficit >= totalDebtCalories
      ? 0
      : remainingInCurrentPound === CALORIES_PER_POUND
        ? CALORIES_PER_POUND
        : remainingInCurrentPound;

  return {
    todayDeficitCalories,
    last7DeficitCalories,
    averageEaten7,
    caloriesToNextPound,
    wholePoundsBanked: Math.floor(positiveDeficit / CALORIES_PER_POUND),
    budgetBufferToday: budget - todayEaten,
  };
}

export function buildDemoWeekData({ today = todayIso(), settings }) {
  const startWeight = normalizeWeight(settings.startWeight) || 182;
  const caloriePattern = [
    [
      ['Coffee with milk', 55],
      ['Eggs and toast', 340],
      ['Chicken bowl', 520],
      ['Evening yoghurt', 245],
    ],
    [
      ['Coffee with milk', 50],
      ['Protein oats', 380],
      ['Soup and bread', 420],
      ['Apple', 190],
    ],
    [
      ['Coffee with milk', 60],
      ['Breakfast wrap', 430],
      ['Rice bowl', 560],
      ['Milk snack', 235],
    ],
    [
      ['Coffee with milk', 50],
      ['Greek yoghurt', 260],
      ['Chicken salad', 470],
      ['Soup', 200],
    ],
    [
      ['Coffee with milk', 55],
      ['Eggs', 300],
      ['Tuna potato', 505],
      ['Evening snack', 250],
    ],
    [
      ['Coffee with milk', 50],
      ['Porridge', 360],
      ['Chicken pasta', 590],
      ['Fruit', 195],
    ],
    [
      ['Coffee with milk', 50],
      ['Omelette', 330],
      ['Salmon salad', 420],
      ['Yoghurt', 130],
    ],
    [
      ['Coffee with milk', 50],
      ['Protein yoghurt', 280],
      ['Chicken rice', 520],
      ['Snack', 175],
    ],
  ];
  const weightOffsets = [0.4, 0.1, -0.2, 0, -0.7, -0.9, -1.3, -1.6];
  const startDate = addDays(today, -7);
  const createdAt = new Date().toISOString();

  const calories = caloriePattern.flatMap((items, dayIndex) => {
    const date = addDays(startDate, dayIndex);
    return items.map(([label, caloriesValue], itemIndex) => ({
      id: `demo-cal-${date}-${itemIndex}`,
      date,
      label,
      calories: caloriesValue,
      createdAt,
      source: 'demo',
    }));
  });

  const weights = weightOffsets.map((offset, dayIndex) => {
    const date = addDays(startDate, dayIndex);
    return {
      date,
      weight: normalizeWeight(startWeight + offset),
      createdAt,
      source: 'demo',
    };
  });

  return { calories, weights };
}

export function buildChartViewport({ pointCount, desiredWindow = 14 }) {
  const count = Math.max(0, Number(pointCount) || 0);
  if (count <= 1) {
    return { xMin: 0, xMax: 0, yZoom: 1, yOffset: 0 };
  }
  const windowSize = Math.min(count - 1, Math.max(1, desiredWindow - 1));
  return {
    xMin: round(count - 1 - windowSize, 2),
    xMax: round(count - 1, 2),
    yZoom: 1,
    yOffset: 0,
  };
}

export function clampChartViewport(viewport, pointCount) {
  const count = Math.max(0, Number(pointCount) || 0);
  if (count <= 1) {
    return {
      xMin: 0,
      xMax: 0,
      yZoom: clamp(Number(viewport?.yZoom) || 1, 0.6, 12),
      yOffset: clamp(Number(viewport?.yOffset) || 0, -10, 10),
    };
  }
  const maxIndex = count - 1;
  const rawSpan = Math.max(1, (Number(viewport.xMax) || maxIndex) - (Number(viewport.xMin) || 0));
  const span = Math.min(maxIndex, rawSpan);
  let xMin = Number(viewport.xMin);
  let xMax = Number(viewport.xMax);
  if (!Number.isFinite(xMin) || !Number.isFinite(xMax)) {
    xMax = maxIndex;
    xMin = maxIndex - span;
  }
  if (xMin < 0) {
    xMax -= xMin;
    xMin = 0;
  }
  if (xMax > maxIndex) {
    xMin -= xMax - maxIndex;
    xMax = maxIndex;
  }
  xMin = clamp(xMin, 0, maxIndex - span);
  xMax = xMin + span;

  return {
    xMin: round(xMin, 2),
    xMax: round(xMax, 2),
    yZoom: round(clamp(Number(viewport.yZoom) || 1, 0.6, 12), 2),
    yOffset: round(clamp(Number(viewport.yOffset) || 0, -10, 10), 2),
  };
}

export function panChartViewport({ viewport, deltaPixels, plotWidth, pointCount }) {
  const span = Math.max(1, viewport.xMax - viewport.xMin);
  const dataDelta = (Number(deltaPixels) / Math.max(1, Number(plotWidth))) * span;
  return clampChartViewport(
    {
      ...viewport,
      xMin: viewport.xMin - dataDelta,
      xMax: viewport.xMax - dataDelta,
    },
    pointCount,
  );
}

export function zoomChartViewport({
  viewport,
  scaleX,
  scaleY = 1,
  anchorXRatio = 0.5,
  pointCount,
}) {
  const ratio = clamp(Number(anchorXRatio) || 0.5, 0, 1);
  const span = Math.max(1, viewport.xMax - viewport.xMin);
  const nextSpan = clamp(span / Math.max(0.1, Number(scaleX) || 1), 1, Math.max(1, pointCount - 1));
  const anchor = viewport.xMin + span * ratio;
  const xMin = anchor - nextSpan * ratio;
  const xMax = xMin + nextSpan;

  return clampChartViewport(
    {
      ...viewport,
      xMin,
      xMax,
      yZoom: (Number(viewport.yZoom) || 1) * Math.max(0.1, Number(scaleY) || 1),
    },
    pointCount,
  );
}

export function shiftChartY({ viewport, deltaPixels, plotHeight }) {
  return {
    ...viewport,
    yOffset: round(
      clamp((Number(viewport.yOffset) || 0) + Number(deltaPixels) / Math.max(1, Number(plotHeight)), -10, 10),
      2,
    ),
  };
}

export function classifyChartDragIntent({ deltaX, deltaY, threshold = 10 }) {
  const absX = Math.abs(Number(deltaX) || 0);
  const absY = Math.abs(Number(deltaY) || 0);
  if (Math.max(absX, absY) < threshold) return 'pending';
  return absX >= absY * 1.2 ? 'chart-pan' : 'page-scroll';
}

export function computeChartYDomain(values, viewport = { yZoom: 1, yOffset: 0 }) {
  const finiteValues = values.filter(Number.isFinite);
  if (finiteValues.length === 0) return { min: 0, max: 1, ticks: [0, 0.25, 0.5, 0.75, 1] };
  const minValue = Math.min(...finiteValues);
  const maxValue = Math.max(...finiteValues);
  const baseRange = Math.max(1, maxValue - minValue);
  const paddedRange = baseRange * 1.6;
  const zoom = clamp(Number(viewport.yZoom) || 1, 0.6, 12);
  const range = paddedRange / zoom;
  const baseCenter = (minValue + maxValue) / 2;
  const center = baseCenter + range * (Number(viewport.yOffset) || 0);
  const min = round(center - range / 2, 2);
  const max = round(center + range / 2, 2);
  const step = (max - min) / 4;
  const ticks = Array.from({ length: 5 }, (_, index) => round(max - step * index, 2));
  return { min, max, ticks };
}

export function formatChartTickLabel(isoDate, range = 'daily', visibleCount = 0) {
  const parts = String(isoDate).split('-');
  const month = parts[1] ?? '';
  const day = parts[2] ?? '';
  if (range === 'daily') {
    return Number(visibleCount) <= 14 && day ? day : `${month}/${day}`.replace(/\/$/, '');
  }
  if (range === 'weekly') {
    return `${month}/${day}`.replace(/\/$/, '');
  }
  if (range === 'monthly' && parts.length >= 2) {
    const monthIndex = Math.max(0, Math.min(11, Number(month) - 1));
    const names = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return `${names[monthIndex]} ${String(parts[0]).slice(2)}`;
  }
  return String(isoDate).slice(2);
}

export function buildChartSeries({ settings, calorieDays, weights }) {
  const calorieRows = computeDailyCalorieRows({
    startWeight: settings.startWeight,
    maintenanceCalories: settings.maintenanceCalories,
    calorieDays,
  });
  const trendRows = computeTrendSeries(weights);
  const byDate = new Map();

  for (const row of calorieRows) {
    byDate.set(row.date, {
      date: row.date,
      theoreticalWeight: row.theoreticalWeight,
    });
  }

  for (const row of trendRows) {
    byDate.set(row.date, {
      ...(byDate.get(row.date) ?? { date: row.date }),
      scaleWeight: row.weight,
      trendWeight: row.trendWeight,
      scaleTrendDifference: row.scaleTrendDifference,
    });
  }

  return [...byDate.values()].sort(byDateAscending);
}

export function filterSeriesByRange(series, range) {
  if (range === 'all' || series.length === 0) return series;
  const days = range === 'monthly' ? 30 : range === 'weekly' ? 7 : 14;
  const lastDate = series.at(-1).date;
  return series.filter((point) => daysBetween(point.date, lastDate) <= days);
}

export const constants = {
  CALORIES_PER_POUND,
  DEFAULT_TREND_ALPHA,
};

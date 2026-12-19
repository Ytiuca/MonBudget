import {
  uid,
  deepClone,
  roundCents,
  todayISO,
  splitISO,
  addDays,
  addMonths,
  addYears,
  daysBetween,
  startOfWeekISO,
  endOfWeekISO,
  startOfMonthISO,
  endOfMonthISO,
  startOfYearISO,
  endOfYearISO,
  getISOWeekNumber,
  formatDateLong,
  formatDateMedium,
  formatDateShort,
  formatDayMonth,
  formatMonthYear,
  WEEKDAY_NAMES_SHORT,
  MONTH_NAMES_SHORT,
  MONTH_NAMES_LONG
} from './utils.js';

/**
 * Génère les dates canoniques d'échéance d'une règle récurrente dans [windowStart, windowEnd].
 */
export function generateRuleOccurrenceDates(rule, windowStart, windowEnd) {
  if (!rule || !rule.startDate || windowEnd < rule.startDate) return [];
  if (rule.endDate && windowStart > rule.endDate) return [];

  const effectiveEnd = rule.endDate && rule.endDate < windowEnd ? rule.endDate : windowEnd;
  if (effectiveEnd < rule.startDate) return [];

  const interval = Math.max(1, Math.floor(Number(rule.interval) || 1));
  const freq = rule.frequency || 'monthly';
  const dates = [];
  const MAX_ITER = 20000;

  if (freq === 'daily' || freq === 'weekly') {
    const stepDays = freq === 'weekly' ? 7 * interval : interval;
    let startK = 0;
    if (windowStart > rule.startDate) {
      const diff = daysBetween(rule.startDate, windowStart);
      startK = Math.max(0, Math.floor(diff / stepDays) - 1);
    }
    for (let i = 0; i < MAX_ITER; i++) {
      const k = startK + i;
      const d = addDays(rule.startDate, k * stepDays);
      if (d > effectiveEnd) break;
      if (d >= rule.startDate && d >= windowStart) {
        dates.push(d);
      }
    }
  } else if (freq === 'monthly') {
    const startParts = splitISO(rule.startDate);
    const winParts = splitISO(windowStart);
    const preferredDay = rule.dayOfMonth !== undefined && rule.dayOfMonth !== null
      ? Number(rule.dayOfMonth)
      : startParts.day;

    let startK = 0;
    if (windowStart > rule.startDate) {
      const monthsDiff = (winParts.year - startParts.year) * 12 + (winParts.month - startParts.month);
      startK = Math.max(0, Math.floor(monthsDiff / interval) - 1);
    }

    for (let i = 0; i < MAX_ITER; i++) {
      const k = startK + i;
      const d = addMonths(rule.startDate, k * interval, preferredDay);
      if (d > effectiveEnd) break;
      if (d >= rule.startDate && d >= windowStart) {
        dates.push(d);
      }
    }
  } else if (freq === 'yearly') {
    const startParts = splitISO(rule.startDate);
    const winParts = splitISO(windowStart);
    let startK = 0;
    if (windowStart > rule.startDate) {
      const yearsDiff = winParts.year - startParts.year;
      startK = Math.max(0, Math.floor(yearsDiff / interval) - 1);
    }

    for (let i = 0; i < MAX_ITER; i++) {
      const k = startK + i;
      const d = addYears(rule.startDate, k * interval, startParts.month, startParts.day);
      if (d > effectiveEnd) break;
      if (d >= rule.startDate && d >= windowStart) {
        dates.push(d);
      }
    }
  }

  return dates;
}

/**
 * Prochaine échéance d'une règle à partir d'une date de référence (ex: aujourd'hui).
 */
export function getNextOccurrenceForRule(rule, state, fromISO = todayISO()) {
  const horizonEnd = addYears(fromISO, 2);
  const occs = expandRuleWithOverrides(rule, state.overrides, fromISO, horizonEnd, { includeSkipped: false });
  return occs.length > 0 ? occs[0] : null;
}

/**
 * Déploie une règle récurrente sur [rangeStart, rangeEnd] en fusionnant ses exceptions (overrides),
 * y compris celles dont la date effective a été déplacée vers/hors de la fenêtre.
 */
export function expandRuleWithOverrides(rule, overridesMap, rangeStart, rangeEnd, { includeSkipped = false } = {}) {
  const paddedStart = addDays(rangeStart, -45);
  const paddedEnd = addDays(rangeEnd, 45);
  const candidateOriginalDates = new Set(generateRuleOccurrenceDates(rule, paddedStart, paddedEnd));

  // Inclure également toute exception de cette règle dont la date modifiée tombe dans [rangeStart, rangeEnd]
  if (overridesMap) {
    for (const ov of Object.values(overridesMap)) {
      if (ov.ruleId === rule.id && ov.date >= rangeStart && ov.date <= rangeEnd) {
        if (ov.originalDate >= rule.startDate && (!rule.endDate || ov.originalDate <= rule.endDate)) {
          candidateOriginalDates.add(ov.originalDate);
        }
      }
    }
  }

  const results = [];
  for (const origDate of candidateOriginalDates) {
    const overrideKey = `${rule.id}:${origDate}`;
    const ov = overridesMap ? overridesMap[overrideKey] : null;
    const isSkipped = Boolean(ov?.skipped);
    if (isSkipped && !includeSkipped) continue;

    const effectiveDate = ov?.date || origDate;
    if (effectiveDate < rangeStart || effectiveDate > rangeEnd) continue;

    const effectiveAmount = ov && ov.amount !== null && ov.amount !== undefined
      ? roundCents(ov.amount)
      : roundCents(rule.baseAmount);

    results.push({
      uid: `occ:${overrideKey}`,
      kind: 'recurring',
      type: rule.type,
      title: (ov && ov.title !== null && ov.title !== undefined && ov.title !== '') ? ov.title : rule.title,
      baseTitle: rule.title,
      amount: effectiveAmount,
      baseAmount: roundCents(rule.baseAmount),
      date: effectiveDate,
      originalDate: origDate,
      categoryId: (ov && ov.categoryId) ? ov.categoryId : rule.categoryId,
      notes: (ov && ov.notes !== null && ov.notes !== undefined) ? ov.notes : (rule.notes || ''),
      ruleId: rule.id,
      overrideKey,
      isOverridden: Boolean(ov),
      isSkipped
    });
  }

  results.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  return results;
}

/**
 * Flux unifié des opérations ponctuelles + occurrences récurrentes sur [rangeStart, rangeEnd].
 */
export function getUnifiedTransactions(state, rangeStart, rangeEnd, { includeSkipped = false, sortDir = 'desc' } = {}) {
  const items = [];

  for (const tx of state.transactions) {
    if (tx.date >= rangeStart && tx.date <= rangeEnd) {
      items.push({
        uid: `tx:${tx.id}`,
        id: tx.id,
        kind: 'oneoff',
        type: tx.type,
        title: tx.title,
        baseTitle: tx.title,
        amount: roundCents(tx.amount),
        baseAmount: roundCents(tx.amount),
        date: tx.date,
        originalDate: tx.date,
        categoryId: tx.categoryId,
        notes: tx.notes || '',
        ruleId: null,
        overrideKey: null,
        isOverridden: false,
        isSkipped: false
      });
    }
  }

  for (const rule of state.recurringRules) {
    const occs = expandRuleWithOverrides(rule, state.overrides, rangeStart, rangeEnd, { includeSkipped });
    items.push(...occs);
  }

  items.sort((a, b) => {
    const cmp = a.date.localeCompare(b.date);
    if (cmp !== 0) return sortDir === 'asc' ? cmp : -cmp;
    // À date égale : revenus d'abord ou ordre alphabétique stable
    if (a.type !== b.type) return a.type === 'income' ? -1 : 1;
    return a.title.localeCompare(b.title);
  });

  return items;
}

/**
 * Trouve la toute première date enregistrée dans l'historique (pour le calcul du solde cumulé).
 */
export function getEarliestHistoryDate(state, fallbackISO = todayISO()) {
  let earliest = fallbackISO;
  for (const tx of state.transactions) {
    if (tx.date < earliest) earliest = tx.date;
  }
  for (const rule of state.recurringRules) {
    if (rule.startDate < earliest) earliest = rule.startDate;
  }
  for (const ov of Object.values(state.overrides || {})) {
    if (ov.date && ov.date < earliest) earliest = ov.date;
  }
  return earliest;
}

export function getLatestRecordedDate(state, fallbackISO = todayISO()) {
  let latest = endOfMonthISO(fallbackISO);
  for (const tx of state.transactions) {
    if (tx.date > latest) latest = tx.date;
  }
  for (const ov of Object.values(state.overrides || {})) {
    if (ov.date && ov.date > latest) latest = ov.date;
  }
  return latest;
}

/**
 * Calcule le solde cumulé du compte juste avant `beforeISO` (solde initial + tout l'historique antérieur).
 */
export function computeBalanceBefore(state, beforeISO) {
  const initial = roundCents(state.settings?.initialBalance ?? 0);
  const earliest = getEarliestHistoryDate(state, beforeISO);
  if (earliest >= beforeISO) return initial;

  const prevDay = addDays(beforeISO, -1);
  const pastItems = getUnifiedTransactions(state, earliest, prevDay, { includeSkipped: false, sortDir: 'asc' });
  let balance = initial;
  for (const item of pastItems) {
    balance += item.type === 'income' ? item.amount : -item.amount;
  }
  return roundCents(balance);
}

/**
 * Calcule les bornes temporelles d'une vue (day | week | month | year | all).
 */
export function getPeriodBounds(granularity, cursorISO, state) {
  const today = todayISO();

  if (granularity === 'day') {
    const prev = addDays(cursorISO, -1);
    return {
      granularity,
      start: cursorISO,
      end: cursorISO,
      prevStart: prev,
      prevEnd: prev,
      prevLabel: 'vs veille',
      label: formatDateLong(cursorISO),
      shortLabel: formatDateMedium(cursorISO),
      isCurrent: cursorISO === today
    };
  }

  if (granularity === 'week') {
    const start = startOfWeekISO(cursorISO);
    const end = endOfWeekISO(cursorISO);
    const prevStart = addDays(start, -7);
    const prevEnd = addDays(end, -7);
    const wk = getISOWeekNumber(cursorISO);
    return {
      granularity,
      start,
      end,
      prevStart,
      prevEnd,
      prevLabel: 'vs sem. précédente',
      label: `Semaine ${wk} · ${formatDayMonth(start)} – ${formatDateMedium(end)}`,
      shortLabel: `Sem. ${wk}`,
      isCurrent: today >= start && today <= end
    };
  }

  if (granularity === 'month') {
    const start = startOfMonthISO(cursorISO);
    const end = endOfMonthISO(cursorISO);
    const prevMonth = addMonths(start, -1, 1);
    const prevStart = startOfMonthISO(prevMonth);
    const prevEnd = endOfMonthISO(prevMonth);
    return {
      granularity,
      start,
      end,
      prevStart,
      prevEnd,
      prevLabel: 'vs mois précédent',
      label: formatMonthYear(cursorISO),
      shortLabel: formatMonthYear(cursorISO),
      isCurrent: today >= start && today <= end
    };
  }

  if (granularity === 'year') {
    const start = startOfYearISO(cursorISO);
    const end = endOfYearISO(cursorISO);
    const prevYear = addYears(start, -1);
    const prevStart = startOfYearISO(prevYear);
    const prevEnd = endOfYearISO(prevYear);
    const { year } = splitISO(cursorISO);
    return {
      granularity,
      start,
      end,
      prevStart,
      prevEnd,
      prevLabel: 'vs année précédente',
      label: `Année ${year}`,
      shortLabel: `${year}`,
      isCurrent: today >= start && today <= end
    };
  }

  // Vue 'all' (Historique complet)
  const start = startOfMonthISO(getEarliestHistoryDate(state, today));
  const end = getLatestRecordedDate(state, today);
  return {
    granularity: 'all',
    start,
    end,
    prevStart: null,
    prevEnd: null,
    prevLabel: '',
    label: `Historique (${formatDateShort(start)} → ${formatDateShort(end)})`,
    shortLabel: 'Tout l’historique',
    isCurrent: true
  };
}

export function stepCursorDate(granularity, cursorISO, direction) {
  const dir = direction >= 0 ? 1 : -1;
  switch (granularity) {
    case 'day':
      return addDays(cursorISO, dir);
    case 'week':
      return addDays(cursorISO, dir * 7);
    case 'month':
      return addMonths(cursorISO, dir);
    case 'year':
      return addYears(cursorISO, dir);
    default:
      return cursorISO;
  }
}

function summarizeItems(items, today = todayISO()) {
  let income = 0;
  let expense = 0;
  let recurringIncome = 0;
  let oneoffIncome = 0;
  let recurringExpense = 0;
  let oneoffExpense = 0;
  let realizedIncome = 0;
  let realizedExpense = 0;
  let upcomingIncome = 0;
  let upcomingExpense = 0;
  let overriddenCount = 0;

  for (const it of items) {
    if (it.isSkipped) continue;
    if (it.isOverridden) overriddenCount++;

    const isFuture = it.date > today;
    if (it.type === 'income') {
      income += it.amount;
      if (it.kind === 'recurring') recurringIncome += it.amount;
      else oneoffIncome += it.amount;
      if (isFuture) upcomingIncome += it.amount;
      else realizedIncome += it.amount;
    } else {
      expense += it.amount;
      if (it.kind === 'recurring') recurringExpense += it.amount;
      else oneoffExpense += it.amount;
      if (isFuture) upcomingExpense += it.amount;
      else realizedExpense += it.amount;
    }
  }

  income = roundCents(income);
  expense = roundCents(expense);
  const net = roundCents(income - expense);
  const savingsRate = income > 0 ? Math.round(((net / income) * 100) * 10) / 10 : 0;

  return {
    income,
    expense,
    net,
    savingsRate,
    recurringIncome: roundCents(recurringIncome),
    oneoffIncome: roundCents(oneoffIncome),
    recurringExpense: roundCents(recurringExpense),
    oneoffExpense: roundCents(oneoffExpense),
    realizedIncome: roundCents(realizedIncome),
    realizedExpense: roundCents(realizedExpense),
    realizedNet: roundCents(realizedIncome - realizedExpense),
    upcomingIncome: roundCents(upcomingIncome),
    upcomingExpense: roundCents(upcomingExpense),
    upcomingNet: roundCents(upcomingIncome - upcomingExpense),
    overriddenCount,
    count: items.length
  };
}

function buildCategoryBreakdown(items, categoryMap, targetType) {
  const sums = new Map();
  let total = 0;

  for (const it of items) {
    if (it.isSkipped || it.type !== targetType) continue;
    total += it.amount;
    const prev = sums.get(it.categoryId) || { amount: 0, count: 0 };
    prev.amount += it.amount;
    prev.count += 1;
    sums.set(it.categoryId, prev);
  }

  total = roundCents(total);
  const list = [];
  for (const [catId, data] of sums.entries()) {
    const cat = categoryMap.get(catId) || {
      id: catId,
      name: 'Autre',
      icon: '📌',
      color: '#64748b'
    };
    const amt = roundCents(data.amount);
    const pct = total > 0 ? Math.round((amt / total) * 1000) / 10 : 0;
    list.push({
      categoryId: catId,
      name: cat.name,
      icon: cat.icon,
      color: cat.color,
      amount: amt,
      pct,
      count: data.count
    });
  }

  list.sort((a, b) => b.amount - a.amount);
  return { total, items: list };
}

function buildChartSeries(granularity, bounds, itemsAsc, openingBalance, state) {
  const today = todayISO();

  if (granularity === 'day') {
    // Pour la vue Journée : comparaison avec la moyenne quotidienne du mois en cours + évolution intra-journalière
    const monthStart = startOfMonthISO(bounds.start);
    const monthEnd = endOfMonthISO(bounds.start);
    const monthItems = getUnifiedTransactions(state, monthStart, monthEnd, { sortDir: 'asc' });
    const monthTot = summarizeItems(monthItems, today);
    const totalDaysInMonth = daysBetween(monthStart, monthEnd) + 1;
    const avgDailyExpense = roundCents(monthTot.expense / totalDaysInMonth);
    const avgDailyIncome = roundCents(monthTot.income / totalDaysInMonth);

    let running = openingBalance;
    const steps = [
      {
        key: 'open',
        label: 'Ouverture',
        sublabel: formatDateShort(bounds.start),
        income: 0,
        expense: 0,
        net: 0,
        cumBalance: running,
        isFuture: bounds.start > today,
        isToday: bounds.start === today
      }
    ];

    itemsAsc.forEach((it, idx) => {
      const inc = it.type === 'income' ? it.amount : 0;
      const exp = it.type === 'expense' ? it.amount : 0;
      running = roundCents(running + inc - exp);
      steps.push({
        key: it.uid || `step_${idx}`,
        label: it.title.length > 14 ? `${it.title.slice(0, 13)}…` : it.title,
        sublabel: it.title,
        date: bounds.start,
        income: inc,
        expense: exp,
        net: roundCents(inc - exp),
        cumBalance: running,
        isFuture: bounds.start > today,
        isToday: bounds.start === today
      });
    });

    return {
      mode: 'day',
      avgDailyExpense,
      avgDailyIncome,
      buckets: steps
    };
  }

  if (granularity === 'week' || granularity === 'month') {
    const byDate = new Map();
    for (const it of itemsAsc) {
      if (it.isSkipped) continue;
      const b = byDate.get(it.date) || { income: 0, expense: 0, count: 0 };
      if (it.type === 'income') b.income += it.amount;
      else b.expense += it.amount;
      b.count += 1;
      byDate.set(it.date, b);
    }

    const numDays = daysBetween(bounds.start, bounds.end) + 1;
    const buckets = [];
    let running = openingBalance;

    for (let i = 0; i < numDays; i++) {
      const d = addDays(bounds.start, i);
      const { day } = splitISO(d);
      const entry = byDate.get(d) || { income: 0, expense: 0, count: 0 };
      const inc = roundCents(entry.income);
      const exp = roundCents(entry.expense);
      const net = roundCents(inc - exp);
      running = roundCents(running + net);

      const label = granularity === 'week'
        ? `${WEEKDAY_NAMES_SHORT[i]} ${day}`
        : String(day);

      buckets.push({
        key: d,
        date: d,
        drillGranularity: 'day',
        drillDate: d,
        label,
        sublabel: formatDateLong(d),
        income: inc,
        expense: exp,
        net,
        cumBalance: running,
        count: entry.count,
        isFuture: d > today,
        isToday: d === today
      });
    }

    return { mode: granularity, buckets };
  }

  // Vue 'year' ou 'all' : agrégation mensuelle
  const byMonth = new Map();
  for (const it of itemsAsc) {
    if (it.isSkipped) continue;
    const ym = it.date.slice(0, 7);
    const b = byMonth.get(ym) || { income: 0, expense: 0, count: 0 };
    if (it.type === 'income') b.income += it.amount;
    else b.expense += it.amount;
    b.count += 1;
    byMonth.set(ym, b);
  }

  const startParts = splitISO(bounds.start);
  const endParts = splitISO(bounds.end);
  const monthCount = (endParts.year - startParts.year) * 12 + (endParts.month - startParts.month) + 1;
  const currentYM = today.slice(0, 7);

  const buckets = [];
  let running = openingBalance;

  for (let i = 0; i < monthCount; i++) {
    const mStart = addMonths(`${startParts.year}-${String(startParts.month).padStart(2, '0')}-01`, i, 1);
    const ym = mStart.slice(0, 7);
    const mp = splitISO(mStart);
    const entry = byMonth.get(ym) || { income: 0, expense: 0, count: 0 };
    const inc = roundCents(entry.income);
    const exp = roundCents(entry.expense);
    const net = roundCents(inc - exp);
    running = roundCents(running + net);

    const shortM = MONTH_NAMES_SHORT[mp.month - 1];
    const label = granularity === 'year'
      ? shortM
      : `${shortM} ${String(mp.year).slice(-2)}`;

    buckets.push({
      key: ym,
      date: mStart,
      drillGranularity: 'month',
      drillDate: mStart,
      label,
      sublabel: `${MONTH_NAMES_LONG[mp.month - 1]} ${mp.year}`,
      income: inc,
      expense: exp,
      net,
      cumBalance: running,
      count: entry.count,
      isFuture: ym > currentYM,
      isToday: ym === currentYM
    });
  }

  return { mode: granularity, buckets };
}

/**
 * Calcule l'intégralité des KPI, comparaisons, répartitions et séries graphiques pour la période active.
 */
export function computePeriodSummary(state, granularity, cursorISO) {
  const today = todayISO();
  const categoryMap = new Map(state.categories.map((c) => [c.id, c]));
  const bounds = getPeriodBounds(granularity, cursorISO, state);
  const itemsDesc = getUnifiedTransactions(state, bounds.start, bounds.end, { includeSkipped: false, sortDir: 'desc' });
  const itemsAsc = [...itemsDesc].reverse();

  const totals = summarizeItems(itemsDesc, today);
  const openingBalance = computeBalanceBefore(state, bounds.start);
  const closingBalance = roundCents(openingBalance + totals.net);
  const currentRealizedBalance = roundCents(openingBalance + totals.realizedNet);

  let comparison = null;
  if (bounds.prevStart && bounds.prevEnd) {
    const prevItems = getUnifiedTransactions(state, bounds.prevStart, bounds.prevEnd, { includeSkipped: false });
    const prevTotals = summarizeItems(prevItems, today);
    const incDeltaPct = prevTotals.income > 0
      ? Math.round(((totals.income - prevTotals.income) / prevTotals.income) * 1000) / 10
      : null;
    const expDeltaPct = prevTotals.expense > 0
      ? Math.round(((totals.expense - prevTotals.expense) / prevTotals.expense) * 1000) / 10
      : null;

    comparison = {
      label: bounds.prevLabel,
      prevIncome: prevTotals.income,
      prevExpense: prevTotals.expense,
      prevNet: prevTotals.net,
      incomeDelta: roundCents(totals.income - prevTotals.income),
      expenseDelta: roundCents(totals.expense - prevTotals.expense),
      incomeDeltaPct: incDeltaPct,
      expenseDeltaPct: expDeltaPct
    };
  }

  const categoryBreakdown = {
    expense: buildCategoryBreakdown(itemsDesc, categoryMap, 'expense'),
    income: buildCategoryBreakdown(itemsDesc, categoryMap, 'income')
  };

  const chartSeries = buildChartSeries(granularity, bounds, itemsAsc, openingBalance, state);

  return {
    bounds,
    categoryMap,
    items: itemsDesc,
    itemsAsc,
    totals,
    comparison,
    balance: {
      opening: openingBalance,
      realized: currentRealizedBalance,
      closing: closingBalance
    },
    categoryBreakdown,
    chartSeries
  };
}

/**
 * Journal d'historique des modifications.
 */
export function recordAuditLog(state, action, details) {
  if (!Array.isArray(state.auditLog)) state.auditLog = [];
  state.auditLog.unshift({
    id: uid('log'),
    timestamp: new Date().toISOString(),
    action,
    details
  });
  if (state.auditLog.length > 300) {
    state.auditLog.length = 300;
  }
}

/**
 * Modifie UNIQUEMENT une échéance précise d'une règle récurrente (exception ponctuelle).
 * Le montant récurrent de base reste 100 % intact pour tous les autres mois/jours/semaines.
 */
export function upsertOccurrenceOverride(state, ruleId, originalDate, patch) {
  const rule = state.recurringRules.find((r) => r.id === ruleId);
  if (!rule) throw new Error('Règle récurrente introuvable.');

  const key = `${ruleId}:${originalDate}`;
  const existing = state.overrides[key] || {
    ruleId,
    originalDate,
    amount: rule.baseAmount,
    date: originalDate,
    title: rule.title,
    categoryId: rule.categoryId,
    notes: rule.notes || '',
    skipped: false
  };

  const updated = {
    ...existing,
    ...patch,
    ruleId,
    originalDate,
    amount: patch.amount !== undefined ? roundCents(patch.amount) : existing.amount,
    updatedAt: new Date().toISOString()
  };

  state.overrides[key] = updated;
  return updated;
}

/**
 * Rétablit la valeur récurrente de base sur une échéance précédemment modifiée.
 */
export function removeOccurrenceOverride(state, ruleId, originalDate) {
  const key = `${ruleId}:${originalDate}`;
  const existed = Boolean(state.overrides[key]);
  delete state.overrides[key];
  return existed;
}

/**
 * Scinde une règle récurrente à partir d'une échéance donnée ("Cette échéance et les suivantes") :
 * - L'historique antérieur est intégralement préservé avec l'ancien montant
 * - Une nouvelle série prend le relais à partir de `fromOriginalDate`
 */
export function splitRecurringRuleFromDate(state, ruleId, fromOriginalDate, newFields) {
  const ruleIdx = state.recurringRules.findIndex((r) => r.id === ruleId);
  if (ruleIdx === -1) throw new Error('Règle récurrente introuvable.');

  const oldRule = state.recurringRules[ruleIdx];

  // Si on scinde dès la toute première date de début, cela revient à modifier toute la règle
  if (fromOriginalDate <= oldRule.startDate) {
    Object.assign(oldRule, {
      title: newFields.title ?? oldRule.title,
      baseAmount: newFields.baseAmount !== undefined ? roundCents(newFields.baseAmount) : oldRule.baseAmount,
      categoryId: newFields.categoryId ?? oldRule.categoryId,
      notes: newFields.notes ?? oldRule.notes,
      startDate: newFields.effectiveDate || oldRule.startDate,
      dayOfMonth: oldRule.frequency === 'monthly'
        ? (newFields.dayOfMonth ?? splitISO(newFields.effectiveDate || oldRule.startDate).day)
        : oldRule.dayOfMonth
    });
    // Nettoyer l'éventuel override à la date exacte si redondant
    delete state.overrides[`${oldRule.id}:${fromOriginalDate}`];
    return oldRule;
  }

  const oldEndDate = oldRule.endDate;
  // Clôturer l'ancienne série la veille de `fromOriginalDate`
  oldRule.endDate = addDays(fromOriginalDate, -1);

  // Supprimer les anciens overrides de l'ancienne règle postérieurs à la coupure
  for (const [k, ov] of Object.entries(state.overrides)) {
    if (ov.ruleId === oldRule.id && ov.originalDate >= fromOriginalDate) {
      delete state.overrides[k];
    }
  }

  const newStart = newFields.effectiveDate || fromOriginalDate;
  const newRule = {
    ...deepClone(oldRule),
    id: uid('rec'),
    title: newFields.title ?? oldRule.title,
    baseAmount: newFields.baseAmount !== undefined ? roundCents(newFields.baseAmount) : oldRule.baseAmount,
    categoryId: newFields.categoryId ?? oldRule.categoryId,
    notes: newFields.notes ?? oldRule.notes,
    startDate: newStart,
    endDate: oldEndDate && oldEndDate >= newStart ? oldEndDate : null,
    dayOfMonth: oldRule.frequency === 'monthly'
      ? (newFields.dayOfMonth !== undefined ? newFields.dayOfMonth : splitISO(newStart).day)
      : oldRule.dayOfMonth,
    createdAt: new Date().toISOString()
  };

  state.recurringRules.push(newRule);
  return newRule;
}

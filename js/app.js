import {
  uid,
  roundCents,
  escapeHTML,
  formatCurrency,
  todayISO,
  splitISO,
  isValidISO,
  addDays,
  startOfWeekISO,
  endOfWeekISO,
  startOfMonthISO,
  endOfMonthISO,
  formatDateLong,
  formatDateMedium,
  formatDateShort,
  formatMonthYear,
  describeFrequency,
  monthlyEquivalent,
  WEEKDAY_NAMES_SHORT
} from './utils.js';

import { buildDemoState, createEmptyState } from './demo.js';
import {
  loadState,
  saveState,
  validateAndNormalizeState,
  exportJSONBackup,
  exportTransactionsCSV
} from './db.js';

import {
  computePeriodSummary,
  getUnifiedTransactions,
  getEarliestHistoryDate,
  getLatestRecordedDate,
  getNextOccurrenceForRule,
  generateRuleOccurrenceDates,
  stepCursorDate,
  upsertOccurrenceOverride,
  removeOccurrenceOverride,
  splitRecurringRuleFromDate,
  recordAuditLog
} from './engine.js';

import {
  renderMainFinancialChart,
  renderCategoryDonutChart,
  renderStructureBreakdown
} from './charts.js';

// État applicatif et préférences d'affichage en mémoire
let state = null;

const ui = {
  activeView: 'dashboard', // 'dashboard' | 'calendar' | 'history' | 'recurring' | 'settings'
  granularity: 'month',    // 'day' | 'week' | 'month' | 'year' | 'all'
  cursorDate: todayISO(),
  selectedCalendarDay: todayISO(),
  mainChartMode: 'flow',   // 'flow' | 'balance'
  donutType: 'expense',    // 'expense' | 'income'
  historyFilters: {
    search: '',
    type: 'all',           // 'all' | 'income' | 'expense'
    nature: 'all',         // 'all' | 'oneoff' | 'recurring' | 'overridden' | 'skipped'
    categoryId: 'all',
    scope: 'all_history',  // 'all_history' | 'active_period' | 'custom'
    customFrom: '',
    customTo: '',
    sort: 'date_desc'      // 'date_desc' | 'date_asc' | 'amount_desc' | 'amount_asc'
  }
};

// Références DOM principales
const dom = {};

function cacheDOM() {
  dom.sidebarNav = document.getElementById('sidebarNav');
  dom.badgeHistoryCount = document.getElementById('badgeHistoryCount');
  dom.badgeRecurringCount = document.getElementById('badgeRecurringCount');
  dom.demoBanner = document.getElementById('demoBanner');
  dom.btnClearDemo = document.getElementById('btnClearDemo');
  dom.btnKeepDemo = document.getElementById('btnKeepDemo');
  dom.granularitySeg = document.getElementById('granularitySeg');
  dom.btnPrevPeriod = document.getElementById('btnPrevPeriod');
  dom.btnNextPeriod = document.getElementById('btnNextPeriod');
  dom.btnPeriodLabel = document.getElementById('btnPeriodLabel');
  dom.quickDateInput = document.getElementById('quickDateInput');
  dom.btnToday = document.getElementById('btnToday');
  dom.btnTopAddExpense = document.getElementById('btnTopAddExpense');
  dom.btnTopAddIncome = document.getElementById('btnTopAddIncome');
  dom.btnSideAddExpense = document.getElementById('btnSideAddExpense');
  dom.btnSideAddIncome = document.getElementById('btnSideAddIncome');
  dom.btnThemeToggle = document.getElementById('btnThemeToggle');
  dom.themeToggleLabel = document.getElementById('themeToggleLabel');
  dom.mainViewContainer = document.getElementById('mainViewContainer');
  dom.modalOverlay = document.getElementById('modalOverlay');
  dom.modalBox = document.getElementById('modalBox');
  dom.jsonImportInput = document.getElementById('jsonImportInput');
  dom.toastStack = document.getElementById('toastStack');
}

function showToast(message) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  dom.toastStack.appendChild(el);
  setTimeout(() => {
    el.remove();
  }, 3400);
}

function applyTheme(theme) {
  const t = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', t);
  if (dom.themeToggleLabel) {
    dom.themeToggleLabel.textContent = t === 'dark' ? '☀️ Mode clair' : '🌙 Mode sombre';
  }
}

async function persistAndRender(toastMsg = null) {
  await saveState(state);
  renderChrome();
  renderActiveView();
  if (toastMsg) showToast(toastMsg);
}

function getCategoryMap() {
  return new Map(state.categories.map((c) => [c.id, c]));
}

function getCategoryOrDefault(catId, type = 'expense') {
  const found = state.categories.find((c) => c.id === catId);
  if (found) return found;
  return {
    id: catId || 'unknown',
    name: type === 'income' ? 'Autre revenu' : 'Autre dépense',
    type,
    icon: type === 'income' ? '✨' : '📦',
    color: '#64748b'
  };
}

/**
 * Mise à jour des éléments fixes (barre latérale, compteurs, bandeau démo, barre temporelle).
 */
function renderChrome() {
  // Bandeau démo
  dom.demoBanner.hidden = !state.isDemo;

  // Navigation active
  dom.sidebarNav.querySelectorAll('.nav-btn').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.view === ui.activeView);
  });

  // Badges compteurs
  const earliest = getEarliestHistoryDate(state, todayISO());
  const latest = getLatestRecordedDate(state, todayISO());
  const allHistItems = getUnifiedTransactions(state, earliest, latest, { includeSkipped: false });
  dom.badgeHistoryCount.textContent = String(allHistItems.length);
  dom.badgeRecurringCount.textContent = String(state.recurringRules.length);

  // Sélecteur Jour / Semaine / Mois / Année / Tout
  dom.granularitySeg.querySelectorAll('.seg-btn').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.gran === ui.granularity);
  });

  // Libellé de période (sur la vue Calendrier, on affiche toujours le mois pointé)
  const effectiveGran = ui.activeView === 'calendar' ? 'month' : ui.granularity;
  const summary = computePeriodSummary(state, effectiveGran, ui.cursorDate);
  dom.btnPeriodLabel.textContent = summary.bounds.label;
  dom.quickDateInput.value = ui.cursorDate;

  const disableStepping = effectiveGran === 'all';
  dom.btnPrevPeriod.disabled = disableStepping;
  dom.btnNextPeriod.disabled = disableStepping;
}

function setActiveView(viewName) {
  const valid = ['dashboard', 'calendar', 'history', 'recurring', 'settings'];
  ui.activeView = valid.includes(viewName) ? viewName : 'dashboard';
  const targetHash = `#${ui.activeView}`;
  if (window.location.hash !== targetHash) {
    history.replaceState(null, '', targetHash);
  }
  renderChrome();
  renderActiveView();
}

function renderActiveView() {
  switch (ui.activeView) {
    case 'dashboard':
      renderDashboardView();
      break;
    case 'calendar':
      renderCalendarView();
      break;
    case 'history':
      renderHistoryView();
      break;
    case 'recurring':
      renderRecurringView();
      break;
    case 'settings':
      renderSettingsView();
      break;
    default:
      renderDashboardView();
  }
}

/* ============================================================================
   RENDU DES LIGNES D'OPÉRATIONS (Partagé par Dashboard, Calendrier, Historique)
   ============================================================================ */

function buildTransactionRowsGroupedHTML(items, categoryMap, { emptyText = 'Aucune opération sur cette période.' } = {}) {
  if (!items || items.length === 0) {
    return `<div class="chart-empty">${escapeHTML(emptyText)}</div>`;
  }

  const today = todayISO();
  const groups = [];
  let currentGroup = null;

  for (const it of items) {
    if (!currentGroup || currentGroup.date !== it.date) {
      currentGroup = { date: it.date, items: [], net: 0 };
      groups.push(currentGroup);
    }
    currentGroup.items.push(it);
    if (!it.isSkipped) {
      currentGroup.net += it.type === 'income' ? it.amount : -it.amount;
    }
  }

  return `
    <div class="tx-list">
      ${groups.map((grp) => `
        <div class="tx-day-group">
          <div class="tx-day-header">
            <span>${escapeHTML(formatDateLong(grp.date))}${grp.date === today ? ' · Aujourd’hui' : ''}</span>
            <span class="tabular ${grp.net >= 0 ? 'txt-income' : 'txt-expense'}">
              ${escapeHTML(formatCurrency(grp.net, { showSign: true }))}
            </span>
          </div>
          ${grp.items.map((it) => buildSingleTxRowHTML(it, categoryMap, today)).join('')}
        </div>
      `).join('')}
    </div>
  `;
}

function buildSingleTxRowHTML(it, categoryMap, today = todayISO()) {
  const cat = categoryMap.get(it.categoryId) || getCategoryOrDefault(it.categoryId, it.type);
  const isFuture = it.date > today;
  const amountSign = it.type === 'income' ? '+' : '-';
  const amountClass = it.type === 'income' ? 'txt-income' : 'txt-expense';

  let badgesHTML = '';
  if (it.kind === 'recurring') {
    badgesHTML += `<span class="badge badge-recurring" title="Opération issue d’une règle récurrente">↻ Récurrent</span>`;
  }
  if (it.isOverridden && !it.isSkipped) {
    badgesHTML += `<span class="badge badge-override" title="Échéance modifiée exceptionnellement sans altérer la base récurrente">✎ Exception (base ${escapeHTML(formatCurrency(it.baseAmount))})</span>`;
  }
  if (it.isSkipped) {
    badgesHTML += `<span class="badge badge-skipped">⊘ Échéance ignorée</span>`;
  } else if (isFuture) {
    badgesHTML += `<span class="badge badge-future">À venir</span>`;
  }

  const baseDiffers = it.kind === 'recurring' && it.isOverridden && !it.isSkipped && roundCents(it.amount) !== roundCents(it.baseAmount);

  const actionAttrs = it.kind === 'recurring'
    ? `data-kind="recurring" data-rule-id="${escapeHTML(it.ruleId)}" data-orig-date="${escapeHTML(it.originalDate)}"`
    : `data-kind="oneoff" data-tx-id="${escapeHTML(it.id)}"`;

  return `
    <div class="tx-row ${it.isSkipped ? 'is-skipped' : ''}">
      <div class="tx-left">
        <div class="tx-cat-avatar" style="background:${escapeHTML(cat.color)}20;color:${escapeHTML(cat.color)}">
          ${escapeHTML(cat.icon)}
        </div>
        <div class="tx-info">
          <div class="tx-title-line">
            <span class="tx-title">${escapeHTML(it.title)}</span>
            ${badgesHTML}
          </div>
          <div class="tx-sub-line">
            <span>${escapeHTML(cat.name)}</span>
            ${it.notes ? `<span>· ${escapeHTML(it.notes)}</span>` : ''}
            ${it.isOverridden && it.date !== it.originalDate ? `<span>· Échéance initiale : ${escapeHTML(formatDateShort(it.originalDate))}</span>` : ''}
          </div>
        </div>
      </div>
      <div class="tx-right">
        <div class="tx-amount-col tabular">
          <span class="tx-amount ${amountClass}">
            ${it.isSkipped ? '0,00 €' : `${amountSign}${escapeHTML(formatCurrency(it.amount))}`}
          </span>
          ${baseDiffers ? `<span class="tx-base-strike">au lieu de ${escapeHTML(formatCurrency(it.baseAmount))}</span>` : ''}
        </div>
        <div class="tx-actions">
          <button type="button" class="btn btn-sm js-edit-entry" ${actionAttrs} title="Modifier">
            ✎ Modifier
          </button>
          <button type="button" class="icon-btn js-delete-entry" ${actionAttrs} title="${it.kind === 'recurring' ? 'Ignorer ou supprimer' : 'Supprimer'}" aria-label="Supprimer">
            🗑️
          </button>
        </div>
      </div>
    </div>
  `;
}

/* ============================================================================
   1. VUE TABLEAU DE BORD
   ============================================================================ */

function renderDashboardView() {
  const summary = computePeriodSummary(state, ui.granularity, ui.cursorDate);
  const { totals, comparison, balance, bounds } = summary;

  // Badges d'évolution vs période précédente
  let incDeltaHTML = '';
  let expDeltaHTML = '';
  if (comparison) {
    if (comparison.incomeDeltaPct !== null) {
      const sign = comparison.incomeDeltaPct >= 0 ? '+' : '';
      const cls = comparison.incomeDeltaPct >= 0 ? 'is-good' : 'is-bad';
      incDeltaHTML = `<span class="kpi-delta ${cls} tabular" title="${escapeHTML(comparison.label)}">${sign}${comparison.incomeDeltaPct.toFixed(1).replace('.', ',')} %</span>`;
    }
    if (comparison.expenseDeltaPct !== null) {
      const sign = comparison.expenseDeltaPct >= 0 ? '+' : '';
      // Pour les dépenses, une baisse est positive (is-good)
      const cls = comparison.expenseDeltaPct <= 0 ? 'is-good' : 'is-bad';
      expDeltaHTML = `<span class="kpi-delta ${cls} tabular" title="${escapeHTML(comparison.label)}">${sign}${comparison.expenseDeltaPct.toFixed(1).replace('.', ',')} %</span>`;
    }
  }

  const hasUpcoming = totals.upcomingIncome > 0 || totals.upcomingExpense > 0;

  dom.mainViewContainer.innerHTML = `
    <div class="view-header">
      <div>
        <h1 class="view-title">Tableau de bord · ${escapeHTML(bounds.label)}</h1>
        <p class="view-subtitle">
          Vue ${ui.granularity === 'day' ? 'journalière' : ui.granularity === 'week' ? 'hebdomadaire' : ui.granularity === 'month' ? 'mensuelle' : ui.granularity === 'year' ? 'annuelle' : 'globale'}
          — cliquez sur n’importe quelle opération (même récurrente) pour la modifier.
        </p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" class="btn btn-sm" id="btnDashToCalendar">📅 Voir le calendrier</button>
        <button type="button" class="btn btn-sm" id="btnDashToRecurring">↻ Gérer les récurrences (${state.recurringRules.length})</button>
      </div>
    </div>

    <!-- 4 Cartes KPI -->
    <section class="kpi-grid" aria-label="Indicateurs clés">
      <div class="kpi-card kpi-income">
        <div class="kpi-top">
          <span class="kpi-label">Revenus</span>
          ${incDeltaHTML}
        </div>
        <div class="kpi-value tabular txt-income">${escapeHTML(formatCurrency(totals.income, { showSign: totals.income > 0 }))}</div>
        <div class="kpi-meta tabular">
          <span>Fixe : <strong>${escapeHTML(formatCurrency(totals.recurringIncome))}</strong></span>
          <span>· Ponctuel : <strong>${escapeHTML(formatCurrency(totals.oneoffIncome))}</strong></span>
        </div>
      </div>

      <div class="kpi-card kpi-expense">
        <div class="kpi-top">
          <span class="kpi-label">Dépenses</span>
          ${expDeltaHTML}
        </div>
        <div class="kpi-value tabular txt-expense">${escapeHTML(totals.expense > 0 ? `-${formatCurrency(totals.expense)}` : formatCurrency(0))}</div>
        <div class="kpi-meta tabular">
          <span>Fixe : <strong>${escapeHTML(formatCurrency(totals.recurringExpense))}</strong></span>
          <span>· Quotidien : <strong>${escapeHTML(formatCurrency(totals.oneoffExpense))}</strong></span>
        </div>
      </div>

      <div class="kpi-card ${totals.net >= 0 ? 'kpi-net-pos' : 'kpi-net-neg'}">
        <div class="kpi-top">
          <span class="kpi-label">Bilan de la période</span>
          <span class="kpi-delta ${totals.net >= 0 ? 'is-good' : 'is-bad'} tabular">
            ${totals.income > 0 ? `Épargne ${totals.savingsRate.toFixed(1).replace('.', ',')} %` : 'Solde net'}
          </span>
        </div>
        <div class="kpi-value tabular ${totals.net >= 0 ? 'txt-income' : 'txt-expense'}">
          ${escapeHTML(formatCurrency(totals.net, { showSign: true }))}
        </div>
        <div class="kpi-meta tabular">
          ${hasUpcoming
            ? `<span>Réalisé à ce jour : <strong>${escapeHTML(formatCurrency(totals.realizedNet, { showSign: true }))}</strong></span>`
            : `<span>${totals.count} opération${totals.count > 1 ? 's' : ''} sur la période</span>`}
        </div>
      </div>

      <div class="kpi-card">
        <div class="kpi-top">
          <span class="kpi-label">Trésorerie cumulée</span>
          <button type="button" class="btn btn-sm" id="btnQuickInitialBalance" style="height:22px;padding:0 7px;font-size:11px;">
            Solde initial
          </button>
        </div>
        <div class="kpi-value tabular">${escapeHTML(formatCurrency(balance.closing))}</div>
        <div class="kpi-meta tabular">
          <span>Début période : <strong>${escapeHTML(formatCurrency(balance.opening))}</strong></span>
          ${hasUpcoming ? `<span>· Aujourd’hui : <strong>${escapeHTML(formatCurrency(balance.realized))}</strong></span>` : ''}
        </div>
      </div>
    </section>

    <!-- Graphique principal large -->
    <section class="card charts-main-card">
      <div class="card-header">
        <div>
          <h2 class="card-title">
            ${ui.mainChartMode === 'flow' ? 'Évolution Revenus vs Dépenses' : 'Courbe de Trésorerie cumulée'}
          </h2>
          <p class="card-subtitle">
            ${ui.granularity === 'year' || ui.granularity === 'all'
              ? 'Survolez une barre pour le détail mensuel, ou cliquez dessus pour ouvrir ce mois.'
              : ui.granularity === 'month' || ui.granularity === 'week'
                ? 'Survolez un jour pour le détail, ou cliquez dessus pour ouvrir la vue Journée.'
                : 'Détail pas-à-pas des mouvements de la journée.'}
          </p>
        </div>
        <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
          ${ui.mainChartMode === 'flow' ? `
            <div class="chart-legend-inline">
              <span><i class="legend-swatch" style="background:var(--income-bright)"></i>Revenus</span>
              <span><i class="legend-swatch" style="background:var(--expense-bright)"></i>Dépenses</span>
            </div>
          ` : `
            <div class="chart-legend-inline">
              <span><i class="legend-swatch" style="background:var(--brand)"></i>Solde réalisé / projeté</span>
            </div>
          `}
          <div class="segmented" id="mainChartModeSeg">
            <button type="button" class="seg-btn ${ui.mainChartMode === 'flow' ? 'is-active' : ''}" data-mode="flow">Flux Revenus / Dépenses</button>
            <button type="button" class="seg-btn ${ui.mainChartMode === 'balance' ? 'is-active' : ''}" data-mode="balance">Trésorerie cumulée</button>
          </div>
        </div>
      </div>
      <div id="mainChartMount"></div>
    </section>

    <!-- Grille secondaire : Donut Catégories + Structure Fixe vs Quotidien -->
    <section class="charts-secondary-grid">
      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Répartition par catégorie</h2>
            <p class="card-subtitle">Survolez ou cliquez sur une catégorie pour filtrer son historique.</p>
          </div>
          <div class="segmented" id="donutTypeSeg">
            <button type="button" class="seg-btn ${ui.donutType === 'expense' ? 'is-active' : ''}" data-dtype="expense">Dépenses</button>
            <button type="button" class="seg-btn ${ui.donutType === 'income' ? 'is-active' : ''}" data-dtype="income">Revenus</button>
          </div>
        </div>
        <div id="donutChartMount"></div>
      </div>

      <div class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Équilibre Fixe vs Vie quotidienne</h2>
            <p class="card-subtitle">Comparaison entre engagements récurrents et dépenses courantes.</p>
          </div>
        </div>
        <div id="structureMount"></div>
      </div>
    </section>

    <!-- Liste des opérations de la période sélectionnée -->
    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">
            Opérations de la période (${summary.items.length})
            ${totals.overriddenCount > 0 ? `<span class="badge badge-override" style="margin-left:8px;">${totals.overriddenCount} exception${totals.overriddenCount > 1 ? 's' : ''} personnalisée${totals.overriddenCount > 1 ? 's' : ''}</span>` : ''}
          </h2>
          <p class="card-subtitle">
            Inclut vos dépenses quotidiennes, vos revenus ponctuels et les échéances récurrentes de la période.
          </p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-sm" id="btnDashExportCSV">📥 Exporter CSV</button>
          <button type="button" class="btn btn-sm btn-primary" id="btnDashAddOnPeriod">+ Nouvelle opération</button>
        </div>
      </div>
      ${buildTransactionRowsGroupedHTML(summary.items, summary.categoryMap, {
        emptyText: 'Aucune opération enregistrée sur cette période. Cliquez sur « + Ajouter une dépense » ou « + Ajouter un revenu ».'
      })}
    </section>
  `;

  // Montage des graphiques SVG interactifs
  renderMainFinancialChart(
    document.getElementById('mainChartMount'),
    summary.chartSeries,
    {
      viewMode: ui.mainChartMode,
      onDrillDown: (targetGran, targetDate) => {
        ui.granularity = targetGran;
        ui.cursorDate = targetDate;
        renderChrome();
        renderDashboardView();
      }
    }
  );

  renderCategoryDonutChart(
    document.getElementById('donutChartMount'),
    summary.categoryBreakdown[ui.donutType],
    {
      typeLabel: ui.donutType === 'income' ? 'Revenus' : 'Dépenses',
      onCategoryClick: (catId) => {
        ui.historyFilters.categoryId = catId;
        ui.historyFilters.scope = 'active_period';
        setActiveView('history');
      }
    }
  );

  renderStructureBreakdown(document.getElementById('structureMount'), summary.totals);

  // Événements locaux du Dashboard
  document.getElementById('mainChartModeSeg')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-mode]');
    if (!btn) return;
    ui.mainChartMode = btn.dataset.mode;
    renderDashboardView();
  });

  document.getElementById('donutTypeSeg')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-dtype]');
    if (!btn) return;
    ui.donutType = btn.dataset.dtype;
    renderDashboardView();
  });

  document.getElementById('btnDashToCalendar')?.addEventListener('click', () => setActiveView('calendar'));
  document.getElementById('btnDashToRecurring')?.addEventListener('click', () => setActiveView('recurring'));
  document.getElementById('btnQuickInitialBalance')?.addEventListener('click', () => setActiveView('settings'));
  document.getElementById('btnDashExportCSV')?.addEventListener('click', () => {
    exportTransactionsCSV(summary.items, summary.categoryMap);
    showToast('Export CSV généré.');
  });
  document.getElementById('btnDashAddOnPeriod')?.addEventListener('click', () => {
    const defaultDate = ui.granularity === 'day' ? ui.cursorDate : todayISO();
    openCreateOrEditModal({ type: 'expense', date: defaultDate });
  });
}

/* ============================================================================
   2. VUE CALENDRIER FINANCIER
   ============================================================================ */

function renderCalendarView() {
  const monthStart = startOfMonthISO(ui.cursorDate);
  const monthEnd = endOfMonthISO(ui.cursorDate);
  const gridStart = startOfWeekISO(monthStart);
  const gridEnd = endOfWeekISO(monthEnd);
  const today = todayISO();

  if (ui.selectedCalendarDay < gridStart || ui.selectedCalendarDay > gridEnd) {
    ui.selectedCalendarDay = (today >= monthStart && today <= monthEnd) ? today : monthStart;
  }

  const categoryMap = getCategoryMap();
  const gridItems = getUnifiedTransactions(state, gridStart, gridEnd, { includeSkipped: false, sortDir: 'asc' });
  const monthSummary = computePeriodSummary(state, 'month', ui.cursorDate);

  const byDay = new Map();
  for (const it of gridItems) {
    if (!byDay.has(it.date)) byDay.set(it.date, []);
    byDay.get(it.date).push(it);
  }

  const cells = [];
  let cur = gridStart;
  while (cur <= gridEnd) {
    const dayItems = byDay.get(cur) || [];
    let dayInc = 0;
    let dayExp = 0;
    for (const it of dayItems) {
      if (it.type === 'income') dayInc += it.amount;
      else dayExp += it.amount;
    }
    const { day } = splitISO(cur);
    const isOutside = cur < monthStart || cur > monthEnd;
    const isToday = cur === today;
    const isSelected = cur === ui.selectedCalendarDay;

    cells.push({
      date: cur,
      day,
      isOutside,
      isToday,
      isSelected,
      dayInc: roundCents(dayInc),
      dayExp: roundCents(dayExp),
      items: dayItems
    });
    cur = addDays(cur, 1);
  }

  const selectedDayItems = (byDay.get(ui.selectedCalendarDay) || []).slice().reverse();

  dom.mainViewContainer.innerHTML = `
    <div class="view-header">
      <div>
        <h1 class="view-title">Calendrier financier · ${escapeHTML(formatMonthYear(ui.cursorDate))}</h1>
        <p class="view-subtitle">Visualisez d’un coup d’œil vos échéances récurrentes et dépenses quotidiennes jour par jour.</p>
      </div>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;" class="tabular">
        <span class="badge" style="background:var(--income-soft);color:var(--income);font-size:12.5px;padding:5px 10px;">
          Revenus : ${escapeHTML(formatCurrency(monthSummary.totals.income, { showSign: true }))}
        </span>
        <span class="badge" style="background:var(--expense-soft);color:var(--expense);font-size:12.5px;padding:5px 10px;">
          Dépenses : -${escapeHTML(formatCurrency(monthSummary.totals.expense))}
        </span>
        <span class="badge" style="background:var(--brand-soft);color:var(--brand);font-size:12.5px;padding:5px 10px;">
          Net : ${escapeHTML(formatCurrency(monthSummary.totals.net, { showSign: true }))}
        </span>
      </div>
    </div>

    <section class="card" style="margin-bottom:18px;">
      <div class="calendar-weekdays">
        ${WEEKDAY_NAMES_SHORT.map((w) => `<div class="cal-weekday">${w}</div>`).join('')}
      </div>
      <div class="calendar-grid" id="calendarGrid">
        ${cells.map((cell) => {
          const preview = cell.items.slice(0, 3);
          const extra = cell.items.length - preview.length;
          return `
            <div class="cal-cell ${cell.isOutside ? 'is-outside' : ''} ${cell.isToday ? 'is-today' : ''}"
                 data-cal-date="${cell.date}"
                 style="${cell.isSelected ? 'outline:2px solid var(--brand);background:var(--bg-hover);' : ''}">
              <div class="cal-cell-top">
                <span class="cal-day-num tabular">${cell.day}</span>
                <div class="cal-day-totals tabular">
                  ${cell.dayInc > 0 ? `<span class="txt-income">+${escapeHTML(formatCurrency(cell.dayInc, { noDecimalsIfWhole: true }))}</span>` : ''}
                  ${cell.dayExp > 0 ? `<span class="txt-expense">-${escapeHTML(formatCurrency(cell.dayExp, { noDecimalsIfWhole: true }))}</span>` : ''}
                </div>
              </div>
              <div class="cal-pills">
                ${preview.map((it) => {
                  const cat = categoryMap.get(it.categoryId) || getCategoryOrDefault(it.categoryId, it.type);
                  return `
                    <div class="cal-pill ${it.type === 'income' ? 'is-inc' : 'is-exp'}" title="${escapeHTML(it.title)} (${escapeHTML(formatCurrency(it.amount))})">
                      ${it.isOverridden ? '✎ ' : (it.kind === 'recurring' ? '↻ ' : '')}${escapeHTML(cat.icon)} ${escapeHTML(it.title)}
                    </div>
                  `;
                }).join('')}
                ${extra > 0 ? `<div class="cal-more">+${extra} autre${extra > 1 ? 's' : ''}</div>` : ''}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    </section>

    <section class="card" id="calendarDayDetailCard">
      <div class="card-header">
        <div>
          <h2 class="card-title">Détail du ${escapeHTML(formatDateLong(ui.selectedCalendarDay))}</h2>
          <p class="card-subtitle">${selectedDayItems.length} opération${selectedDayItems.length > 1 ? 's' : ''} ce jour.</p>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-sm" id="btnCalOpenDayView">🔎 Ouvrir en Vue Journée</button>
          <button type="button" class="btn btn-sm btn-expense" id="btnCalAddExp">+ Dépense ce jour</button>
          <button type="button" class="btn btn-sm btn-income" id="btnCalAddInc">+ Revenu ce jour</button>
        </div>
      </div>
      ${buildTransactionRowsGroupedHTML(selectedDayItems, categoryMap, {
        emptyText: 'Aucune opération enregistrée sur cette journée.'
      })}
    </section>
  `;

  document.getElementById('calendarGrid')?.addEventListener('click', (e) => {
    const cell = e.target.closest('[data-cal-date]');
    if (!cell) return;
    ui.selectedCalendarDay = cell.dataset.calDate;
    renderCalendarView();
  });

  document.getElementById('btnCalOpenDayView')?.addEventListener('click', () => {
    ui.granularity = 'day';
    ui.cursorDate = ui.selectedCalendarDay;
    setActiveView('dashboard');
  });

  document.getElementById('btnCalAddExp')?.addEventListener('click', () => {
    openCreateOrEditModal({ type: 'expense', date: ui.selectedCalendarDay });
  });

  document.getElementById('btnCalAddInc')?.addEventListener('click', () => {
    openCreateOrEditModal({ type: 'income', date: ui.selectedCalendarDay });
  });
}

/* ============================================================================
   3. VUE HISTORIQUE COMPLET & RECHERCHE
   ============================================================================ */

function getFilteredHistoryItems() {
  const f = ui.historyFilters;
  let rangeStart;
  let rangeEnd;

  if (f.scope === 'active_period') {
    const summary = computePeriodSummary(state, ui.granularity, ui.cursorDate);
    rangeStart = summary.bounds.start;
    rangeEnd = summary.bounds.end;
  } else if (f.scope === 'custom' && isValidISO(f.customFrom) && isValidISO(f.customTo) && f.customFrom <= f.customTo) {
    rangeStart = f.customFrom;
    rangeEnd = f.customTo;
  } else {
    rangeStart = getEarliestHistoryDate(state, todayISO());
    rangeEnd = getLatestRecordedDate(state, todayISO());
  }

  const includeSkipped = f.nature === 'skipped' || f.nature === 'overridden';
  let items = getUnifiedTransactions(state, rangeStart, rangeEnd, { includeSkipped, sortDir: 'desc' });
  const catMap = getCategoryMap();
  const q = f.search.trim().toLowerCase();

  items = items.filter((it) => {
    if (f.nature === 'skipped') {
      if (!it.isSkipped) return false;
    } else if (it.isSkipped) {
      return false;
    }

    if (f.type !== 'all' && it.type !== f.type) return false;
    if (f.nature === 'oneoff' && it.kind !== 'oneoff') return false;
    if (f.nature === 'recurring' && it.kind !== 'recurring') return false;
    if (f.nature === 'overridden' && !it.isOverridden) return false;
    if (f.categoryId !== 'all' && it.categoryId !== f.categoryId) return false;

    if (q) {
      const cat = catMap.get(it.categoryId);
      const hay = `${it.title} ${it.notes || ''} ${cat ? cat.name : ''} ${it.amount} ${it.date}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  if (f.sort === 'date_asc') {
    items.sort((a, b) => a.date.localeCompare(b.date));
  } else if (f.sort === 'amount_desc') {
    items.sort((a, b) => b.amount - a.amount || b.date.localeCompare(a.date));
  } else if (f.sort === 'amount_asc') {
    items.sort((a, b) => a.amount - b.amount || b.date.localeCompare(a.date));
  } else {
    items.sort((a, b) => b.date.localeCompare(a.date));
  }

  return { items, rangeStart, rangeEnd, catMap };
}

function renderHistoryResultsOnly() {
  const mount = document.getElementById('historyResultsMount');
  if (!mount) return;

  const { items, rangeStart, rangeEnd, catMap } = getFilteredHistoryItems();
  let sumInc = 0;
  let sumExp = 0;
  for (const it of items) {
    if (it.isSkipped) continue;
    if (it.type === 'income') sumInc += it.amount;
    else sumExp += it.amount;
  }
  sumInc = roundCents(sumInc);
  sumExp = roundCents(sumExp);
  const net = roundCents(sumInc - sumExp);

  mount.innerHTML = `
    <div class="filter-summary-strip tabular">
      <div>
        <strong>${items.length}</strong> opération${items.length > 1 ? 's' : ''} affichée${items.length > 1 ? 's' : ''}
        <span style="color:var(--text-muted);font-size:12px;">(${escapeHTML(formatDateShort(rangeStart))} → ${escapeHTML(formatDateShort(rangeEnd))})</span>
      </div>
      <div style="display:flex;gap:16px;flex-wrap:wrap;">
        <span>Revenus : <strong class="txt-income">+${escapeHTML(formatCurrency(sumInc))}</strong></span>
        <span>Dépenses : <strong class="txt-expense">-${escapeHTML(formatCurrency(sumExp))}</strong></span>
        <span>Bilan : <strong class="${net >= 0 ? 'txt-income' : 'txt-expense'}">${escapeHTML(formatCurrency(net, { showSign: true }))}</strong></span>
      </div>
    </div>
    ${buildTransactionRowsGroupedHTML(items, catMap, {
      emptyText: 'Aucune opération ne correspond à vos critères de recherche.'
    })}
  `;
}

function renderHistoryView() {
  const f = ui.historyFilters;
  const catOptions = state.categories.map((c) => `
    <option value="${escapeHTML(c.id)}" ${f.categoryId === c.id ? 'selected' : ''}>
      ${escapeHTML(c.icon)} ${escapeHTML(c.name)} (${c.type === 'income' ? 'Revenu' : 'Dépense'})
    </option>
  `).join('');

  const auditHTML = (state.auditLog && state.auditLog.length > 0)
    ? `
      <section class="card" style="margin-top:18px;">
        <div class="card-header">
          <div>
            <h2 class="card-title">Trace des dernières modifications (${state.auditLog.length})</h2>
            <p class="card-subtitle">Journal automatique des créations, modifications et exceptions enregistrées.</p>
          </div>
        </div>
        <div style="display:flex;flex-direction:column;gap:6px;max-height:220px;overflow-y:auto;">
          ${state.auditLog.slice(0, 40).map((log) => {
            const dt = new Date(log.timestamp);
            const dtStr = Number.isNaN(dt.getTime()) ? '' : dt.toLocaleString('fr-FR');
            return `
              <div style="font-size:12.5px;padding:7px 10px;border-radius:6px;background:var(--bg-subtle);display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;">
                <span><strong>${escapeHTML(log.action)}</strong> — ${escapeHTML(log.details)}</span>
                <span class="tabular" style="color:var(--text-muted);font-size:11.5px;">${escapeHTML(dtStr)}</span>
              </div>
            `;
          }).join('')}
        </div>
      </section>
    `
    : '';

  dom.mainViewContainer.innerHTML = `
    <div class="view-header">
      <div>
        <h1 class="view-title">Historique &amp; Journal complet</h1>
        <p class="view-subtitle">Retrouvez, filtrez, exportez et modifiez l’intégralité de votre historique enregistré.</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" class="btn btn-sm" id="btnHistResetFilters">Réinitialiser les filtres</button>
        <button type="button" class="btn btn-sm btn-primary" id="btnHistExportCSV">📥 Exporter la sélection (.csv)</button>
      </div>
    </div>

    <section class="card">
      <div class="filters-bar">
        <input type="search" class="input" id="histSearchInput" placeholder="Rechercher un titre, note, montant, catégorie…" value="${escapeHTML(f.search)}" />

        <select class="select" id="histTypeSelect" aria-label="Filtrer par type">
          <option value="all" ${f.type === 'all' ? 'selected' : ''}>Tous types (Revenus &amp; Dépenses)</option>
          <option value="expense" ${f.type === 'expense' ? 'selected' : ''}>Dépenses uniquement</option>
          <option value="income" ${f.type === 'income' ? 'selected' : ''}>Revenus uniquement</option>
        </select>

        <select class="select" id="histNatureSelect" aria-label="Filtrer par nature">
          <option value="all" ${f.nature === 'all' ? 'selected' : ''}>Toutes natures</option>
          <option value="oneoff" ${f.nature === 'oneoff' ? 'selected' : ''}>Vie quotidienne (ponctuel)</option>
          <option value="recurring" ${f.nature === 'recurring' ? 'selected' : ''}>Échéances récurrentes</option>
          <option value="overridden" ${f.nature === 'overridden' ? 'selected' : ''}>✎ Exceptions modifiées</option>
          <option value="skipped" ${f.nature === 'skipped' ? 'selected' : ''}>⊘ Échéances ignorées</option>
        </select>

        <select class="select" id="histCatSelect" aria-label="Filtrer par catégorie">
          <option value="all" ${f.categoryId === 'all' ? 'selected' : ''}>Toutes catégories</option>
          ${catOptions}
        </select>

        <select class="select" id="histScopeSelect" aria-label="Étendue temporelle">
          <option value="all_history" ${f.scope === 'all_history' ? 'selected' : ''}>Tout l’historique enregistré</option>
          <option value="active_period" ${f.scope === 'active_period' ? 'selected' : ''}>Période sélectionnée en haut</option>
          <option value="custom" ${f.scope === 'custom' ? 'selected' : ''}>Plage de dates personnalisée</option>
        </select>
      </div>

      <div id="histCustomRangeRow" style="display:${f.scope === 'custom' ? 'flex' : 'none'};gap:10px;align-items:center;margin-bottom:14px;flex-wrap:wrap;">
        <label style="font-size:12.5px;font-weight:600;">Du :</label>
        <input type="date" class="input" id="histFromInput" style="width:auto;" value="${escapeHTML(f.customFrom || startOfMonthISO(todayISO()))}" />
        <label style="font-size:12.5px;font-weight:600;">Au :</label>
        <input type="date" class="input" id="histToInput" style="width:auto;" value="${escapeHTML(f.customTo || todayISO())}" />
        <select class="select" id="histSortSelect" style="width:auto;margin-left:auto;">
          <option value="date_desc" ${f.sort === 'date_desc' ? 'selected' : ''}>Tri : Plus récent d’abord</option>
          <option value="date_asc" ${f.sort === 'date_asc' ? 'selected' : ''}>Tri : Plus ancien d’abord</option>
          <option value="amount_desc" ${f.sort === 'amount_desc' ? 'selected' : ''}>Tri : Montant décroissant</option>
          <option value="amount_asc" ${f.sort === 'amount_asc' ? 'selected' : ''}>Tri : Montant croissant</option>
        </select>
      </div>

      <div id="historyResultsMount"></div>
    </section>

    ${auditHTML}
  `;

  renderHistoryResultsOnly();

  document.getElementById('histSearchInput')?.addEventListener('input', (e) => {
    ui.historyFilters.search = e.target.value;
    renderHistoryResultsOnly();
  });

  document.getElementById('histTypeSelect')?.addEventListener('change', (e) => {
    ui.historyFilters.type = e.target.value;
    renderHistoryResultsOnly();
  });

  document.getElementById('histNatureSelect')?.addEventListener('change', (e) => {
    ui.historyFilters.nature = e.target.value;
    renderHistoryResultsOnly();
  });

  document.getElementById('histCatSelect')?.addEventListener('change', (e) => {
    ui.historyFilters.categoryId = e.target.value;
    renderHistoryResultsOnly();
  });

  document.getElementById('histScopeSelect')?.addEventListener('change', (e) => {
    ui.historyFilters.scope = e.target.value;
    if (ui.historyFilters.scope === 'custom') {
      if (!ui.historyFilters.customFrom) ui.historyFilters.customFrom = startOfMonthISO(todayISO());
      if (!ui.historyFilters.customTo) ui.historyFilters.customTo = todayISO();
    }
    renderHistoryView();
  });

  document.getElementById('histFromInput')?.addEventListener('change', (e) => {
    ui.historyFilters.customFrom = e.target.value;
    renderHistoryResultsOnly();
  });

  document.getElementById('histToInput')?.addEventListener('change', (e) => {
    ui.historyFilters.customTo = e.target.value;
    renderHistoryResultsOnly();
  });

  document.getElementById('histSortSelect')?.addEventListener('change', (e) => {
    ui.historyFilters.sort = e.target.value;
    renderHistoryResultsOnly();
  });

  document.getElementById('btnHistResetFilters')?.addEventListener('click', () => {
    ui.historyFilters = {
      search: '',
      type: 'all',
      nature: 'all',
      categoryId: 'all',
      scope: 'all_history',
      customFrom: '',
      customTo: '',
      sort: 'date_desc'
    };
    renderHistoryView();
  });

  document.getElementById('btnHistExportCSV')?.addEventListener('click', () => {
    const { items, catMap } = getFilteredHistoryItems();
    exportTransactionsCSV(items, catMap);
    showToast(`${items.length} opération(s) exportée(s) en CSV.`);
  });
}

/* ============================================================================
   4. VUE RÉCURRENCES (LOYERS, ABONNEMENTS, SALAIRES & EXCEPTIONS)
   ============================================================================ */

function renderRecurringView() {
  const catMap = getCategoryMap();
  const today = todayISO();

  const incomeRules = state.recurringRules.filter((r) => r.type === 'income');
  const expenseRules = state.recurringRules.filter((r) => r.type === 'expense');

  const activeRules = state.recurringRules.filter((r) => !r.endDate || r.endDate >= today);
  let monthlyFixedInc = 0;
  let monthlyFixedExp = 0;
  for (const r of activeRules) {
    const eq = monthlyEquivalent(r);
    if (r.type === 'income') monthlyFixedInc += eq;
    else monthlyFixedExp += eq;
  }
  monthlyFixedInc = roundCents(monthlyFixedInc);
  monthlyFixedExp = roundCents(monthlyFixedExp);
  const monthlyResteFixe = roundCents(monthlyFixedInc - monthlyFixedExp);

  const overridesList = Object.values(state.overrides || {}).sort((a, b) => b.originalDate.localeCompare(a.originalDate));

  function renderRuleCard(rule) {
    const cat = catMap.get(rule.categoryId) || getCategoryOrDefault(rule.categoryId, rule.type);
    const nextOcc = getNextOccurrenceForRule(rule, state, today);
    const ruleOverrides = overridesList.filter((ov) => ov.ruleId === rule.id);
    const isEnded = rule.endDate && rule.endDate < today;
    const eqMonth = monthlyEquivalent(rule);

    return `
      <div class="rec-rule-card" style="${isEnded ? 'opacity:0.68;' : ''}">
        <div class="rec-rule-top">
          <div style="display:flex;gap:11px;align-items:center;">
            <div class="tx-cat-avatar" style="background:${escapeHTML(cat.color)}20;color:${escapeHTML(cat.color)}">
              ${escapeHTML(cat.icon)}
            </div>
            <div>
              <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap;">
                <strong style="font-size:14.5px;">${escapeHTML(rule.title)}</strong>
                ${isEnded ? `<span class="badge badge-future">Terminée le ${escapeHTML(formatDateShort(rule.endDate))}</span>` : ''}
                ${ruleOverrides.length > 0 ? `<span class="badge badge-override">${ruleOverrides.length} exception${ruleOverrides.length > 1 ? 's' : ''}</span>` : ''}
              </div>
              <div style="font-size:12.5px;color:var(--text-muted);margin-top:2px;">
                ${escapeHTML(cat.name)} · <strong>${escapeHTML(describeFrequency(rule))}</strong>
                ${rule.notes ? ` · ${escapeHTML(rule.notes)}` : ''}
              </div>
            </div>
          </div>

          <div style="text-align:right;" class="tabular">
            <div style="font-size:15.5px;font-weight:700;" class="${rule.type === 'income' ? 'txt-income' : 'txt-expense'}">
              ${rule.type === 'income' ? '+' : '-'}${escapeHTML(formatCurrency(rule.baseAmount))}
            </div>
            ${rule.frequency !== 'monthly' || (rule.interval && rule.interval > 1)
              ? `<div style="font-size:11px;color:var(--text-muted);">≈ ${escapeHTML(formatCurrency(eqMonth))} / mois</div>`
              : `<div style="font-size:11px;color:var(--text-muted);">Montant de base</div>`}
          </div>
        </div>

        <div class="rec-rule-meta">
          <span>
            Depuis le ${escapeHTML(formatDateShort(rule.startDate))}
            ${nextOcc ? ` · Prochaine : <strong>${escapeHTML(formatDateShort(nextOcc.date))}</strong>` : ''}
          </span>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn btn-sm js-create-rule-exception" data-rule-id="${escapeHTML(rule.id)}" title="Modifier exceptionnellement un mois ou une échéance précise sans changer la base">
              ⚡ Exception sur un mois…
            </button>
            <button type="button" class="btn btn-sm js-edit-rule" data-rule-id="${escapeHTML(rule.id)}">
              ✎ Modifier la règle
            </button>
            <button type="button" class="icon-btn js-delete-rule" data-rule-id="${escapeHTML(rule.id)}" title="Supprimer la récurrence" aria-label="Supprimer">
              🗑️
            </button>
          </div>
        </div>
      </div>
    `;
  }

  const overridesTableHTML = overridesList.length === 0
    ? `<div class="chart-empty">Aucune exception ponctuelle enregistrée. Cliquez sur « Modifier » sur n’importe quelle échéance récurrente pour adapter un mois particulier (ex : prime sur un salaire) sans toucher au montant récurrent de base.</div>`
    : `
      <div class="tx-list">
        <div class="tx-day-group">
          ${overridesList.map((ov) => {
            const rule = state.recurringRules.find((r) => r.id === ov.ruleId);
            if (!rule) return '';
            const cat = catMap.get(ov.categoryId || rule.categoryId) || getCategoryOrDefault(rule.categoryId, rule.type);
            const effAmt = ov.amount !== null && ov.amount !== undefined ? ov.amount : rule.baseAmount;
            return `
              <div class="tx-row">
                <div class="tx-left">
                  <div class="tx-cat-avatar" style="background:${escapeHTML(cat.color)}20;color:${escapeHTML(cat.color)}">${escapeHTML(cat.icon)}</div>
                  <div class="tx-info">
                    <div class="tx-title-line">
                      <span class="tx-title">${escapeHTML(ov.title || rule.title)}</span>
                      <span class="badge ${ov.skipped ? 'badge-skipped' : 'badge-override'}">
                        ${ov.skipped ? '⊘ Échéance ignorée' : `Exception du ${escapeHTML(formatDateShort(ov.date || ov.originalDate))}`}
                      </span>
                    </div>
                    <div class="tx-sub-line">
                      <span>Base récurrente conservée : <strong>${escapeHTML(formatCurrency(rule.baseAmount))}</strong></span>
                      ${ov.notes ? `<span>· ${escapeHTML(ov.notes)}</span>` : ''}
                    </div>
                  </div>
                </div>
                <div class="tx-right">
                  <div class="tx-amount-col tabular">
                    <span class="tx-amount ${rule.type === 'income' ? 'txt-income' : 'txt-expense'}">
                      ${ov.skipped ? '0,00 € (ignorée)' : `${rule.type === 'income' ? '+' : '-'}${escapeHTML(formatCurrency(effAmt))}`}
                    </span>
                  </div>
                  <div class="tx-actions">
                    <button type="button" class="btn btn-sm js-edit-entry" data-kind="recurring" data-rule-id="${escapeHTML(rule.id)}" data-orig-date="${escapeHTML(ov.originalDate)}">
                      ✎ Modifier
                    </button>
                    <button type="button" class="btn btn-sm js-revert-override" data-rule-id="${escapeHTML(rule.id)}" data-orig-date="${escapeHTML(ov.originalDate)}" title="Rétablir la valeur récurrente de base">
                      ↺ Rétablir base
                    </button>
                  </div>
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;

  dom.mainViewContainer.innerHTML = `
    <div class="view-header">
      <div>
        <h1 class="view-title">Sources récurrentes, Loyers &amp; Abonnements</h1>
        <p class="view-subtitle">Gérez vos revenus fixes et charges récurrentes, ainsi que toutes leurs exceptions ponctuelles mois par mois.</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button type="button" class="btn btn-expense" id="btnNewRecExpense">+ Dépense récurrente (loyer, abo…)</button>
        <button type="button" class="btn btn-income" id="btnNewRecIncome">+ Revenu récurrent (salaire…)</button>
      </div>
    </div>

    <section class="kpi-grid">
      <div class="kpi-card kpi-income">
        <span class="kpi-label">Revenus fixes (équiv. / mois)</span>
        <div class="kpi-value tabular txt-income">+${escapeHTML(formatCurrency(monthlyFixedInc))}</div>
        <div class="kpi-meta">${incomeRules.length} source${incomeRules.length > 1 ? 's' : ''} récurrente${incomeRules.length > 1 ? 's' : ''}</div>
      </div>
      <div class="kpi-card kpi-expense">
        <span class="kpi-label">Charges fixes (équiv. / mois)</span>
        <div class="kpi-value tabular txt-expense">-${escapeHTML(formatCurrency(monthlyFixedExp))}</div>
        <div class="kpi-meta">${expenseRules.length} abonnement${expenseRules.length > 1 ? 's' : ''} / charge${expenseRules.length > 1 ? 's' : ''}</div>
      </div>
      <div class="kpi-card ${monthlyResteFixe >= 0 ? 'kpi-net-pos' : 'kpi-net-neg'}">
        <span class="kpi-label">Reste à vivre fixe mensuel</span>
        <div class="kpi-value tabular ${monthlyResteFixe >= 0 ? 'txt-income' : 'txt-expense'}">${escapeHTML(formatCurrency(monthlyResteFixe, { showSign: true }))}</div>
        <div class="kpi-meta">Revenus récurrents − Charges fixes</div>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Exceptions enregistrées</span>
        <div class="kpi-value tabular">${overridesList.length}</div>
        <div class="kpi-meta">Échéances personnalisées sans altérer la base</div>
      </div>
    </section>

    <div class="rec-columns">
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Sources de revenus récurrentes (${incomeRules.length})</h2>
            <p class="card-subtitle">Salaires, aides, loyers perçus, pensions…</p>
          </div>
        </div>
        <div class="rec-card-list">
          ${incomeRules.length > 0 ? incomeRules.map(renderRuleCard).join('') : `<div class="chart-empty">Aucun revenu récurrent configuré.</div>`}
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Dépenses récurrentes &amp; Abonnements (${expenseRules.length})</h2>
            <p class="card-subtitle">Loyer, énergie, internet, streaming, assurances, sport…</p>
          </div>
        </div>
        <div class="rec-card-list">
          ${expenseRules.length > 0 ? expenseRules.map(renderRuleCard).join('') : `<div class="chart-empty">Aucune dépense récurrente configurée.</div>`}
        </div>
      </section>
    </div>

    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Exceptions ponctuelles sur vos récurrences (${overridesList.length})</h2>
          <p class="card-subtitle">Exemple : salaire passé exceptionnellement de 1 000 € à 1 200 € un mois donné sans modifier la règle de base.</p>
        </div>
      </div>
      ${overridesTableHTML}
    </section>
  `;

  document.getElementById('btnNewRecExpense')?.addEventListener('click', () => {
    openCreateOrEditModal({ type: 'expense', nature: 'recurring', date: todayISO() });
  });
  document.getElementById('btnNewRecIncome')?.addEventListener('click', () => {
    openCreateOrEditModal({ type: 'income', nature: 'recurring', date: todayISO() });
  });
}

/* ============================================================================
   5. VUE CATÉGORIES & SAUVEGARDE (PARAMÈTRES)
   ============================================================================ */

function renderSettingsView() {
  const incomeCats = state.categories.filter((c) => c.type === 'income');
  const expenseCats = state.categories.filter((c) => c.type === 'expense');

  function renderCatItem(cat) {
    return `
      <div class="cat-manage-item">
        <div style="display:flex;align-items:center;gap:9px;min-width:0;">
          <span class="tx-cat-avatar" style="width:32px;height:32px;font-size:16px;background:${escapeHTML(cat.color)}22;color:${escapeHTML(cat.color)}">
            ${escapeHTML(cat.icon)}
          </span>
          <span style="font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${escapeHTML(cat.name)}</span>
        </div>
        <div style="display:flex;gap:4px;">
          <button type="button" class="icon-btn js-edit-cat" data-cat-id="${escapeHTML(cat.id)}" style="width:28px;height:28px;font-size:13px;" title="Modifier">✎</button>
          <button type="button" class="icon-btn js-delete-cat" data-cat-id="${escapeHTML(cat.id)}" style="width:28px;height:28px;font-size:13px;" title="Supprimer">🗑️</button>
        </div>
      </div>
    `;
  }

  dom.mainViewContainer.innerHTML = `
    <div class="view-header">
      <div>
        <h1 class="view-title">Catégories, Trésorerie &amp; Sauvegardes</h1>
        <p class="view-subtitle">Personnalisez vos catégories et exportez/importez votre base complète (100 % compatible GitHub Pages).</p>
      </div>
    </div>

    <div class="settings-grid" style="margin-bottom:18px;">
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Solde initial du compte</h2>
            <p class="card-subtitle">Point de départ utilisé pour calculer votre courbe de trésorerie cumulée.</p>
          </div>
        </div>
        <form id="initialBalanceForm" style="display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap;">
          <div class="form-field" style="flex:1;min-width:180px;">
            <label class="form-label" for="inputInitialBalance">Solde initial (€)</label>
            <input type="number" step="0.01" class="input tabular" id="inputInitialBalance" value="${state.settings.initialBalance}" />
          </div>
          <button type="submit" class="btn btn-primary" style="height:37px;">Enregistrer le solde</button>
        </form>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Sauvegarde &amp; Portabilité des données</h2>
            <p class="card-subtitle">Vos données sont enregistrées automatiquement dans votre navigateur (IndexedDB + LocalStorage).</p>
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
          <button type="button" class="btn btn-primary" id="btnExportJSON">💾 Sauvegarder tout (.json)</button>
          <button type="button" class="btn" id="btnTriggerImportJSON">📂 Importer une sauvegarde (.json)</button>
          <button type="button" class="btn" id="btnExportAllCSV">📊 Exporter l’historique (.csv)</button>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;padding-top:10px;border-top:1px dashed var(--border-color);">
          <button type="button" class="btn btn-sm" id="btnReloadDemo">✨ Charger les données d’exemple</button>
          <button type="button" class="btn btn-sm btn-danger-soft" id="btnWipeAllData">🗑️ Tout effacer (repartir à vide)</button>
        </div>
      </section>
    </div>

    <section class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">Catégories personnalisables (${state.categories.length})</h2>
          <p class="card-subtitle">Modifiez librement le nom, l’icône ou la couleur de chaque catégorie.</p>
        </div>
        <button type="button" class="btn btn-primary btn-sm" id="btnAddCategory">+ Nouvelle catégorie</button>
      </div>

      <h3 style="font-size:13.5px;color:var(--text-muted);margin:0 0 10px;">Catégories de Dépenses (${expenseCats.length})</h3>
      <div class="cat-manage-grid" style="margin-bottom:18px;">
        ${expenseCats.map(renderCatItem).join('')}
      </div>

      <h3 style="font-size:13.5px;color:var(--text-muted);margin:0 0 10px;">Catégories de Revenus (${incomeCats.length})</h3>
      <div class="cat-manage-grid">
        ${incomeCats.map(renderCatItem).join('')}
      </div>
    </section>
  `;

  document.getElementById('initialBalanceForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const val = roundCents(document.getElementById('inputInitialBalance').value);
    state.settings.initialBalance = val;
    recordAuditLog(state, 'Solde initial mis à jour', `Nouveau solde initial : ${formatCurrency(val)}`);
    await persistAndRender('Solde initial enregistré.');
  });

  document.getElementById('btnExportJSON')?.addEventListener('click', () => {
    exportJSONBackup(state);
    showToast('Sauvegarde JSON téléchargée.');
  });

  document.getElementById('btnTriggerImportJSON')?.addEventListener('click', () => {
    dom.jsonImportInput.value = '';
    dom.jsonImportInput.click();
  });

  document.getElementById('btnExportAllCSV')?.addEventListener('click', () => {
    const earliest = getEarliestHistoryDate(state, todayISO());
    const latest = getLatestRecordedDate(state, todayISO());
    const allItems = getUnifiedTransactions(state, earliest, latest, { includeSkipped: true });
    exportTransactionsCSV(allItems, getCategoryMap());
    showToast('Historique complet exporté en CSV.');
  });

  document.getElementById('btnReloadDemo')?.addEventListener('click', () => {
    openConfirmModal({
      title: 'Charger les données d’exemple ?',
      message: 'Cela remplacera les opérations actuelles par le jeu de démonstration (pensez à exporter une sauvegarde JSON si vous avez saisi des données personnelles).',
      confirmLabel: 'Charger la démo',
      onConfirm: async () => {
        const currentTheme = state.settings.theme;
        state = buildDemoState(todayISO());
        state.settings.theme = currentTheme;
        await persistAndRender('Données de démonstration chargées.');
      }
    });
  });

  document.getElementById('btnWipeAllData')?.addEventListener('click', () => {
    openConfirmModal({
      title: 'Tout effacer et repartir à zéro ?',
      message: 'Toutes les opérations, règles récurrentes et exceptions seront supprimées. Les catégories par défaut seront conservées.',
      confirmLabel: 'Oui, tout vider',
      danger: true,
      onConfirm: async () => {
        const currentTheme = state.settings.theme;
        state = createEmptyState();
        state.settings.theme = currentTheme;
        await persistAndRender('Base réinitialisée à vide.');
      }
    });
  });

  document.getElementById('btnAddCategory')?.addEventListener('click', () => {
    openCategoryModal(null);
  });
}

/* ============================================================================
   MODALES : CRÉATION / ÉDITION D'OPÉRATIONS, RÉCURRENCES & EXCEPTIONS
   ============================================================================ */

function closeModal() {
  dom.modalOverlay.hidden = true;
  dom.modalBox.innerHTML = '';
}

function buildCategoryOptionsHTML(type, selectedId) {
  const filtered = state.categories.filter((c) => c.type === type);
  return filtered.map((c) => `
    <option value="${escapeHTML(c.id)}" ${c.id === selectedId ? 'selected' : ''}>
      ${escapeHTML(c.icon)} ${escapeHTML(c.name)}
    </option>
  `).join('');
}

/**
 * Modale A : Ajouter / Modifier une opération ponctuelle OU une règle récurrente entière.
 */
function openCreateOrEditModal({
  mode = 'create',       // 'create' | 'edit_oneoff' | 'edit_rule'
  type = 'expense',      // 'expense' | 'income'
  nature = 'oneoff',     // 'oneoff' | 'recurring'
  date = todayISO(),
  existingTx = null,
  existingRule = null
} = {}) {
  let curType = existingTx ? existingTx.type : (existingRule ? existingRule.type : type);
  let curNature = mode === 'edit_oneoff' ? 'oneoff' : (mode === 'edit_rule' ? 'recurring' : nature);

  const initialTitle = existingTx ? existingTx.title : (existingRule ? existingRule.title : '');
  const initialAmount = existingTx ? existingTx.amount : (existingRule ? existingRule.baseAmount : '');
  const initialDate = existingTx ? existingTx.date : (existingRule ? existingRule.startDate : date);
  const initialCat = existingTx ? existingTx.categoryId : (existingRule ? existingRule.categoryId : '');
  const initialNotes = existingTx ? existingTx.notes : (existingRule ? existingRule.notes : '');
  const initialFreq = existingRule ? existingRule.frequency : 'monthly';
  const initialInterval = existingRule ? existingRule.interval : 1;
  const initialEndDate = existingRule?.endDate || '';
  const initialLastDay = existingRule && existingRule.dayOfMonth === 0;

  const modalHeading = mode === 'edit_oneoff'
    ? 'Modifier l’opération ponctuelle'
    : mode === 'edit_rule'
      ? 'Modifier la règle récurrente (toute la série)'
      : 'Nouvelle opération';

  function renderFormContents(snapshot = {}) {
    const tVal = snapshot.title ?? initialTitle;
    const aVal = snapshot.amount ?? initialAmount;
    const dVal = snapshot.date ?? initialDate;
    const cVal = snapshot.categoryId ?? initialCat;
    const nVal = snapshot.notes ?? initialNotes;
    const freqVal = snapshot.frequency ?? initialFreq;
    const intVal = snapshot.interval ?? initialInterval;
    const endVal = snapshot.endDate ?? initialEndDate;
    const lastDayChecked = snapshot.lastDay !== undefined ? snapshot.lastDay : initialLastDay;

    dom.modalBox.innerHTML = `
      <div class="modal-header">
        <h2 class="modal-title" id="modalTitle">${escapeHTML(modalHeading)}</h2>
        <button type="button" class="icon-btn" id="btnModalClose" aria-label="Fermer">✕</button>
      </div>

      <form id="entryForm">
        <div class="modal-body">
          <!-- Type : Dépense vs Revenu -->
          <div class="form-field">
            <span class="form-label">Type de flux</span>
            <div class="type-switch-grid">
              <button type="button" class="type-pill-btn ${curType === 'expense' ? 'active-expense' : ''}" data-pick-type="expense">
                − Dépense
              </button>
              <button type="button" class="type-pill-btn ${curType === 'income' ? 'active-income' : ''}" data-pick-type="income">
                + Source de revenu
              </button>
            </div>
          </div>

          <!-- Nature : Ponctuel vs Récurrent (affiché en création) -->
          ${mode === 'create' ? `
            <div class="form-field">
              <span class="form-label">Fréquence</span>
              <div class="type-switch-grid">
                <button type="button" class="type-pill-btn ${curNature === 'oneoff' ? 'active-brand' : ''}" data-pick-nature="oneoff">
                  Ponctuel (vie de tous les jours)
                </button>
                <button type="button" class="type-pill-btn ${curNature === 'recurring' ? 'active-brand' : ''}" data-pick-nature="recurring">
                  ↻ Récurrent (loyer, abo, salaire…)
                </button>
              </div>
            </div>
          ` : ''}

          <div class="form-grid-2">
            <div class="form-field">
              <label class="form-label" for="fTitle">Libellé / Titre *</label>
              <input type="text" id="fTitle" class="input" required placeholder="${curType === 'income' ? 'Ex : Salaire, Prime, Vente…' : (curNature === 'recurring' ? 'Ex : Loyer, Netflix, Électricité…' : 'Ex : Courses, Restaurant, Essence…')}" value="${escapeHTML(tVal)}" />
            </div>

            <div class="form-field">
              <label class="form-label" for="fAmount">${curNature === 'recurring' ? 'Montant de base (€) *' : 'Montant (€) *'}</label>
              <input type="number" id="fAmount" class="input tabular" step="0.01" min="0" required placeholder="0.00" value="${escapeHTML(aVal)}" />
            </div>
          </div>

          <div class="form-grid-2">
            <div class="form-field">
              <label class="form-label" for="fCategory">Catégorie</label>
              <select id="fCategory" class="select">
                ${buildCategoryOptionsHTML(curType, cVal)}
              </select>
            </div>

            <div class="form-field">
              <label class="form-label" for="fDate">${curNature === 'recurring' ? 'Date de 1re échéance *' : 'Date *'}</label>
              <input type="date" id="fDate" class="input tabular" required value="${escapeHTML(dVal)}" />
            </div>
          </div>

          ${curNature === 'recurring' ? `
            <div style="padding:12px;border-radius:var(--radius-sm);background:var(--bg-subtle);border:1px solid var(--border-color);display:flex;flex-direction:column;gap:11px;">
              <div class="form-grid-2">
                <div class="form-field">
                  <label class="form-label" for="fFreq">Périodicité</label>
                  <select id="fFreq" class="select">
                    <option value="monthly" ${freqVal === 'monthly' ? 'selected' : ''}>Mensuelle (chaque mois)</option>
                    <option value="weekly" ${freqVal === 'weekly' ? 'selected' : ''}>Hebdomadaire (chaque semaine)</option>
                    <option value="daily" ${freqVal === 'daily' ? 'selected' : ''}>Quotidienne (chaque jour)</option>
                    <option value="yearly" ${freqVal === 'yearly' ? 'selected' : ''}>Annuelle (chaque année)</option>
                  </select>
                </div>

                <div class="form-field">
                  <label class="form-label" for="fInterval">Intervalle (tous les N…)</label>
                  <input type="number" id="fInterval" class="input tabular" min="1" max="60" value="${escapeHTML(intVal)}" />
                </div>
              </div>

              <div class="form-grid-2">
                <div class="form-field">
                  <label class="form-label" for="fEndDate">Date de fin (optionnel)</label>
                  <input type="date" id="fEndDate" class="input tabular" value="${escapeHTML(endVal)}" />
                  <span class="form-hint">Laissez vide si toujours actif.</span>
                </div>

                <div class="form-field" style="justify-content:center;">
                  <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;cursor:pointer;margin-top:16px;">
                    <input type="checkbox" id="fLastDayOfMonth" ${lastDayChecked ? 'checked' : ''} />
                    <span>Toujours le dernier jour du mois (28/29/30/31)</span>
                  </label>
                </div>
              </div>
            </div>
          ` : ''}

          <div class="form-field">
            <label class="form-label" for="fNotes">Notes / Détails (optionnel)</label>
            <input type="text" id="fNotes" class="input" placeholder="Commentaire libre…" value="${escapeHTML(nVal)}" />
          </div>
        </div>

        <div class="modal-footer">
          <div>
            ${mode === 'edit_oneoff' ? `
              <button type="button" class="btn btn-danger-soft btn-sm" id="btnDeleteInsideModal">🗑️ Supprimer</button>
            ` : ''}
          </div>
          <div style="display:flex;gap:8px;">
            <button type="button" class="btn" id="btnModalCancel">Annuler</button>
            <button type="submit" class="btn btn-primary">Enregistrer</button>
          </div>
        </div>
      </form>
    `;

    const captureSnapshot = () => ({
      title: document.getElementById('fTitle')?.value ?? '',
      amount: document.getElementById('fAmount')?.value ?? '',
      date: document.getElementById('fDate')?.value ?? todayISO(),
      categoryId: document.getElementById('fCategory')?.value ?? '',
      notes: document.getElementById('fNotes')?.value ?? '',
      frequency: document.getElementById('fFreq')?.value ?? 'monthly',
      interval: document.getElementById('fInterval')?.value ?? 1,
      endDate: document.getElementById('fEndDate')?.value ?? '',
      lastDay: document.getElementById('fLastDayOfMonth')?.checked ?? false
    });

    dom.modalBox.querySelectorAll('[data-pick-type]').forEach((btn) => {
      btn.addEventListener('click', () => {
        curType = btn.dataset.pickType;
        const snap = captureSnapshot();
        snap.categoryId = '';
        renderFormContents(snap);
      });
    });

    dom.modalBox.querySelectorAll('[data-pick-nature]').forEach((btn) => {
      btn.addEventListener('click', () => {
        curNature = btn.dataset.pickNature;
        renderFormContents(captureSnapshot());
      });
    });

    document.getElementById('btnModalClose')?.addEventListener('click', closeModal);
    document.getElementById('btnModalCancel')?.addEventListener('click', closeModal);

    document.getElementById('btnDeleteInsideModal')?.addEventListener('click', async () => {
      if (!existingTx) return;
      state.transactions = state.transactions.filter((t) => t.id !== existingTx.id);
      state.isDemo = false;
      recordAuditLog(state, 'Opération supprimée', `${existingTx.title} (${formatCurrency(existingTx.amount)}) du ${existingTx.date}`);
      closeModal();
      await persistAndRender('Opération supprimée.');
    });

    document.getElementById('entryForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const snap = captureSnapshot();
      const title = snap.title.trim();
      const amount = roundCents(snap.amount);
      if (!title || !Number.isFinite(amount) || amount < 0 || !isValidISO(snap.date)) {
        showToast('Veuillez renseigner un titre, un montant et une date valides.');
        return;
      }

      state.isDemo = false;

      if (curNature === 'oneoff') {
        if (mode === 'edit_oneoff' && existingTx) {
          Object.assign(existingTx, {
            type: curType,
            title,
            amount,
            date: snap.date,
            categoryId: snap.categoryId,
            notes: snap.notes.trim()
          });
          recordAuditLog(state, 'Opération modifiée', `${title} → ${formatCurrency(amount)} (${snap.date})`);
          closeModal();
          await persistAndRender('Opération mise à jour.');
        } else {
          state.transactions.push({
            id: uid('tx'),
            type: curType,
            title,
            amount,
            date: snap.date,
            categoryId: snap.categoryId,
            notes: snap.notes.trim(),
            createdAt: new Date().toISOString()
          });
          recordAuditLog(state, 'Opération ajoutée', `${title} (${curType === 'income' ? '+' : '-'}${formatCurrency(amount)}) le ${snap.date}`);
          closeModal();
          await persistAndRender('Opération enregistrée.');
        }
      } else {
        // Règle récurrente
        const endDate = snap.endDate && isValidISO(snap.endDate) ? snap.endDate : null;
        if (endDate && endDate < snap.date) {
          showToast('La date de fin ne peut pas être antérieure à la date de début.');
          return;
        }
        const dayOfMonth = snap.frequency === 'monthly'
          ? (snap.lastDay ? 0 : splitISO(snap.date).day)
          : null;

        if (mode === 'edit_rule' && existingRule) {
          Object.assign(existingRule, {
            type: curType,
            title,
            baseAmount: amount,
            categoryId: snap.categoryId,
            frequency: snap.frequency,
            interval: Math.max(1, Math.floor(Number(snap.interval) || 1)),
            dayOfMonth,
            startDate: snap.date,
            endDate,
            notes: snap.notes.trim()
          });
          recordAuditLog(state, 'Règle récurrente modifiée', `${title} → base ${formatCurrency(amount)}`);
          closeModal();
          await persistAndRender('Règle récurrente mise à jour.');
        } else {
          state.recurringRules.push({
            id: uid('rec'),
            type: curType,
            title,
            baseAmount: amount,
            categoryId: snap.categoryId,
            frequency: snap.frequency,
            interval: Math.max(1, Math.floor(Number(snap.interval) || 1)),
            dayOfMonth,
            startDate: snap.date,
            endDate,
            notes: snap.notes.trim(),
            createdAt: new Date().toISOString()
          });
          recordAuditLog(state, 'Récurrence créée', `${title} (${formatCurrency(amount)} · ${snap.frequency}) dès le ${snap.date}`);
          closeModal();
          await persistAndRender('Nouvelle récurrence enregistrée.');
        }
      }
    });
  }

  renderFormContents();
  dom.modalOverlay.hidden = false;
  document.getElementById('fTitle')?.focus();
}

/**
 * Modale B : Éditeur intelligent d'une échéance récurrente !
 * Permet au choix :
 *  1) "Uniquement cette échéance" (exception ponctuelle ex : salaire 1200 € ce mois-ci au lieu de 1000 €)
 *  2) "Cette échéance et les suivantes" (scinde la série pour préserver tout l'historique passé)
 *  3) "Toute la série récurrente" (met à jour la base sur toutes les dates)
 */
function openRecurringOccurrenceModal(ruleId, originalDate) {
  const rule = state.recurringRules.find((r) => r.id === ruleId);
  if (!rule) return;

  const key = `${rule.id}:${originalDate}`;
  const ov = state.overrides[key] || null;

  const effAmount = ov && ov.amount !== null && ov.amount !== undefined ? ov.amount : rule.baseAmount;
  const effDate = ov?.date || originalDate;
  const effTitle = (ov && ov.title !== null && ov.title !== undefined && ov.title !== '') ? ov.title : rule.title;
  const effCat = ov?.categoryId || rule.categoryId;
  const effNotes = (ov && ov.notes !== null && ov.notes !== undefined) ? ov.notes : (rule.notes || '');
  const isSkipped = Boolean(ov?.skipped);

  dom.modalBox.innerHTML = `
    <div class="modal-header">
      <div>
        <h2 class="modal-title" id="modalTitle">Modifier une échéance récurrente</h2>
        <div style="font-size:12px;color:var(--text-muted);margin-top:2px;">
          Série : <strong>${escapeHTML(rule.title)}</strong> · Base récurrente : <strong>${escapeHTML(formatCurrency(rule.baseAmount))}</strong> (${escapeHTML(describeFrequency(rule))})
        </div>
      </div>
      <button type="button" class="icon-btn" id="btnModalClose" aria-label="Fermer">✕</button>
    </div>

    <form id="occEditForm">
      <div class="modal-body">
        <!-- Portée de la modification -->
        <div class="form-field">
          <span class="form-label">Portée de votre modification</span>
          <div class="scope-cards">
            <label class="scope-card">
              <input type="radio" name="editScope" value="single" checked />
              <div>
                <span class="scope-card-title">Uniquement cette échéance (${escapeHTML(formatDateMedium(originalDate))})</span>
                <span class="scope-card-desc">
                  Crée une exception pour cette date uniquement. Le montant récurrent de base (${escapeHTML(formatCurrency(rule.baseAmount))}) reste inchangé pour les autres échéances.
                </span>
              </div>
            </label>

            <label class="scope-card">
              <input type="radio" name="editScope" value="future" />
              <div>
                <span class="scope-card-title">Cette échéance et toutes les suivantes</span>
                <span class="scope-card-desc">
                  Conserve tout l’historique antérieur à ${escapeHTML(formatCurrency(rule.baseAmount))} et applique le nouveau montant à partir du ${escapeHTML(formatDateShort(originalDate))}.
                </span>
              </div>
            </label>

            <label class="scope-card">
              <input type="radio" name="editScope" value="all" />
              <div>
                <span class="scope-card-title">Toute la série récurrente (passé et futur)</span>
                <span class="scope-card-desc">
                  Remplace la valeur de base sur l’ensemble de la série (hors autres exceptions déjà personnalisées).
                </span>
              </div>
            </label>
          </div>
        </div>

        <div class="form-grid-2">
          <div class="form-field">
            <label class="form-label" for="occAmount">Montant (€) *</label>
            <input type="number" step="0.01" min="0" id="occAmount" class="input tabular" required value="${escapeHTML(effAmount)}" />
          </div>

          <div class="form-field">
            <label class="form-label" for="occDate">Date de cette échéance *</label>
            <input type="date" id="occDate" class="input tabular" required value="${escapeHTML(effDate)}" />
          </div>
        </div>

        <div class="form-grid-2">
          <div class="form-field">
            <label class="form-label" for="occTitle">Libellé</label>
            <input type="text" id="occTitle" class="input" required value="${escapeHTML(effTitle)}" />
          </div>

          <div class="form-field">
            <label class="form-label" for="occCategory">Catégorie</label>
            <select id="occCategory" class="select">
              ${buildCategoryOptionsHTML(rule.type, effCat)}
            </select>
          </div>
        </div>

        <div class="form-field">
          <label class="form-label" for="occNotes">Note / Motif (ex : Prime exceptionnelle, régularisation…)</label>
          <input type="text" id="occNotes" class="input" placeholder="Ex : Prime ce mois-ci…" value="${escapeHTML(effNotes)}" />
        </div>
      </div>

      <div class="modal-footer">
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          ${ov ? `
            <button type="button" class="btn btn-sm btn-warning-soft" id="btnRevertOccBase">
              ↺ Rétablir la base (${escapeHTML(formatCurrency(rule.baseAmount))})
            </button>
          ` : ''}
          <button type="button" class="btn btn-sm btn-danger-soft" id="btnToggleSkipOcc">
            ${isSkipped ? '✓ Réactiver cette échéance' : '⊘ Ignorer cette échéance'}
          </button>
        </div>

        <div style="display:flex;gap:8px;">
          <button type="button" class="btn" id="btnModalCancel">Annuler</button>
          <button type="submit" class="btn btn-primary">Enregistrer</button>
        </div>
      </div>
    </form>
  `;

  dom.modalOverlay.hidden = false;
  document.getElementById('occAmount')?.focus();
  document.getElementById('occAmount')?.select();

  document.getElementById('btnModalClose')?.addEventListener('click', closeModal);
  document.getElementById('btnModalCancel')?.addEventListener('click', closeModal);

  document.getElementById('btnRevertOccBase')?.addEventListener('click', async () => {
    removeOccurrenceOverride(state, rule.id, originalDate);
    state.isDemo = false;
    recordAuditLog(state, 'Exception annulée', `${rule.title} du ${originalDate} rétabli à ${formatCurrency(rule.baseAmount)}`);
    closeModal();
    await persistAndRender(`Échéance rétablie à ${formatCurrency(rule.baseAmount)}.`);
  });

  document.getElementById('btnToggleSkipOcc')?.addEventListener('click', async () => {
    state.isDemo = false;
    if (isSkipped) {
      if (ov) {
        ov.skipped = false;
        // Si tous les champs sont identiques à la base, supprimer carrément l'override
        if (ov.amount === rule.baseAmount && ov.date === originalDate && ov.title === rule.title) {
          removeOccurrenceOverride(state, rule.id, originalDate);
        }
      }
      recordAuditLog(state, 'Échéance réactivée', `${rule.title} du ${originalDate}`);
      closeModal();
      await persistAndRender('Échéance réactivée.');
    } else {
      upsertOccurrenceOverride(state, rule.id, originalDate, { skipped: true });
      recordAuditLog(state, 'Échéance ignorée', `${rule.title} ignoré uniquement pour le ${originalDate} (récurrence conservée)`);
      closeModal();
      await persistAndRender('Échéance ignorée pour cette date uniquement.');
    }
  });

  document.getElementById('occEditForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const scope = dom.modalBox.querySelector('input[name="editScope"]:checked')?.value || 'single';
    const newAmt = roundCents(document.getElementById('occAmount').value);
    const newDate = document.getElementById('occDate').value;
    const newTitle = document.getElementById('occTitle').value.trim();
    const newCat = document.getElementById('occCategory').value;
    const newNotes = document.getElementById('occNotes').value.trim();

    if (!newTitle || !Number.isFinite(newAmt) || newAmt < 0 || !isValidISO(newDate)) {
      showToast('Veuillez vérifier le montant, le titre et la date.');
      return;
    }

    state.isDemo = false;

    if (scope === 'single') {
      upsertOccurrenceOverride(state, rule.id, originalDate, {
        amount: newAmt,
        date: newDate,
        title: newTitle,
        categoryId: newCat,
        notes: newNotes,
        skipped: false
      });
      recordAuditLog(
        state,
        'Exception ponctuelle enregistrée',
        `${newTitle} (${originalDate}) → ${formatCurrency(newAmt)} (base récurrente conservée à ${formatCurrency(rule.baseAmount)})`
      );
      closeModal();
      await persistAndRender(`Exception enregistrée (${formatCurrency(newAmt)}) — la base reste à ${formatCurrency(rule.baseAmount)}.`);
    } else if (scope === 'future') {
      splitRecurringRuleFromDate(state, rule.id, originalDate, {
        title: newTitle,
        baseAmount: newAmt,
        categoryId: newCat,
        notes: newNotes,
        effectiveDate: newDate
      });
      recordAuditLog(
        state,
        'Récurrence évoluée pour le futur',
        `${newTitle} passe à ${formatCurrency(newAmt)} à compter du ${newDate} (historique antérieur préservé)`
      );
      closeModal();
      await persistAndRender(`Nouveau montant appliqué à partir du ${formatDateShort(newDate)} (passé intact).`);
    } else {
      // Toute la série
      const oldBase = rule.baseAmount;
      rule.title = newTitle;
      rule.baseAmount = newAmt;
      rule.categoryId = newCat;
      rule.notes = newNotes;
      if (newDate !== originalDate && rule.frequency === 'monthly' && rule.dayOfMonth !== 0) {
        rule.dayOfMonth = splitISO(newDate).day;
      }
      // Si l'occurrence courante avait un override avec l'ancienne valeur, on l'aligne ou le nettoie
      if (state.overrides[key]) {
        delete state.overrides[key];
      }
      recordAuditLog(
        state,
        'Série récurrente modifiée',
        `${newTitle} : base passée de ${formatCurrency(oldBase)} à ${formatCurrency(newAmt)}`
      );
      closeModal();
      await persistAndRender('Toute la série récurrente a été mise à jour.');
    }
  });
}

/**
 * Sélecteur rapide d'une date d'échéance depuis la page Récurrences ("⚡ Exception sur un mois…")
 */
function openPickOccurrenceForExceptionModal(ruleId) {
  const rule = state.recurringRules.find((r) => r.id === ruleId);
  if (!rule) return;

  const winStart = rule.startDate;
  const winEnd = addDays(todayISO(), 370);
  const dates = generateRuleOccurrenceDates(rule, winStart, winEnd).reverse();

  if (dates.length === 0) {
    showToast('Aucune échéance disponible sur cette règle.');
    return;
  }

  const today = todayISO();
  // Pré-sélectionner l'échéance la plus proche d'aujourd'hui
  let defaultOcc = dates[0];
  let bestDist = Infinity;
  for (const d of dates) {
    const dist = Math.abs(new Date(d).getTime() - new Date(today).getTime());
    if (dist < bestDist) {
      bestDist = dist;
      defaultOcc = d;
    }
  }

  dom.modalBox.innerHTML = `
    <div class="modal-header">
      <h2 class="modal-title" id="modalTitle">Choisir l’échéance à personnaliser</h2>
      <button type="button" class="icon-btn" id="btnModalClose" aria-label="Fermer">✕</button>
    </div>
    <form id="pickOccForm">
      <div class="modal-body">
        <p style="margin:0;font-size:13.5px;color:var(--text-secondary);">
          Sélectionnez l’échéance de <strong>${escapeHTML(rule.title)}</strong> (base : <strong>${escapeHTML(formatCurrency(rule.baseAmount))}</strong>) pour laquelle vous souhaitez indiquer un montant exceptionnel :
        </p>
        <div class="form-field">
          <label class="form-label" for="pickOccSelect">Échéance</label>
          <select id="pickOccSelect" class="select tabular">
            ${dates.map((d) => {
              const ov = state.overrides[`${rule.id}:${d}`];
              const suffix = ov
                ? (ov.skipped ? ' — [Ignorée]' : ` — [Exception actuelle : ${formatCurrency(ov.amount ?? rule.baseAmount)}]`)
                : ` — ${formatCurrency(rule.baseAmount)}`;
              return `<option value="${d}" ${d === defaultOcc ? 'selected' : ''}>${escapeHTML(formatDateLong(d))}${escapeHTML(suffix)}</option>`;
            }).join('')}
          </select>
        </div>
      </div>
      <div class="modal-footer">
        <span></span>
        <div style="display:flex;gap:8px;">
          <button type="button" class="btn" id="btnModalCancel">Annuler</button>
          <button type="submit" class="btn btn-primary">Continuer →</button>
        </div>
      </div>
    </form>
  `;

  dom.modalOverlay.hidden = false;
  document.getElementById('btnModalClose')?.addEventListener('click', closeModal);
  document.getElementById('btnModalCancel')?.addEventListener('click', closeModal);
  document.getElementById('pickOccForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    const chosen = document.getElementById('pickOccSelect').value;
    openRecurringOccurrenceModal(rule.id, chosen);
  });
}

/**
 * Modale C : Créer / Modifier une catégorie
 */
function openCategoryModal(existingCat = null) {
  const presetIcons = ['🛒', '🏠', '📱', '⚡', '🍽️', '🚆', '🎬', '💊', '🛍️', '🛡️', '💼', '💻', '🏛️', '🤝', '📈', '🎓', '🐾', '✈️', '🎁', '✨'];
  const presetColors = ['#4f46e5', '#10b981', '#ef4444', '#f59e0b', '#8b5cf6', '#06b6d4', '#ec4899', '#f97316', '#14b8a6', '#64748b'];

  const curType = existingCat ? existingCat.type : 'expense';
  const curName = existingCat ? existingCat.name : '';
  const curIcon = existingCat ? existingCat.icon : '📌';
  const curColor = existingCat ? existingCat.color : '#6366f1';

  dom.modalBox.innerHTML = `
    <div class="modal-header">
      <h2 class="modal-title" id="modalTitle">${existingCat ? 'Modifier la catégorie' : 'Nouvelle catégorie'}</h2>
      <button type="button" class="icon-btn" id="btnModalClose" aria-label="Fermer">✕</button>
    </div>
    <form id="catForm">
      <div class="modal-body">
        <div class="form-grid-2">
          <div class="form-field">
            <label class="form-label" for="cName">Nom de la catégorie *</label>
            <input type="text" id="cName" class="input" required placeholder="Ex : Animaux, Vacances, Prime…" value="${escapeHTML(curName)}" />
          </div>
          <div class="form-field">
            <label class="form-label" for="cType">Type</label>
            <select id="cType" class="select" ${existingCat ? 'disabled' : ''}>
              <option value="expense" ${curType === 'expense' ? 'selected' : ''}>Dépense</option>
              <option value="income" ${curType === 'income' ? 'selected' : ''}>Revenu</option>
            </select>
          </div>
        </div>

        <div class="form-grid-2">
          <div class="form-field">
            <label class="form-label" for="cIcon">Icône / Emoji</label>
            <input type="text" id="cIcon" class="input" maxlength="4" value="${escapeHTML(curIcon)}" />
            <div style="display:flex;flex-wrap:wrap;gap:4px;margin-top:4px;">
              ${presetIcons.map((ic) => `<button type="button" class="icon-btn js-pick-emoji" style="width:28px;height:28px;font-size:14px;" data-emoji="${ic}">${ic}</button>`).join('')}
            </div>
          </div>

          <div class="form-field">
            <label class="form-label" for="cColor">Couleur</label>
            <input type="color" id="cColor" class="input" style="height:38px;padding:3px;" value="${escapeHTML(curColor)}" />
            <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:4px;">
              ${presetColors.map((col) => `<button type="button" class="js-pick-color" data-col="${col}" style="width:22px;height:22px;border-radius:50%;border:2px solid var(--border-color);background:${col};" aria-label="${col}"></button>`).join('')}
            </div>
          </div>
        </div>
      </div>
      <div class="modal-footer">
        <span></span>
        <div style="display:flex;gap:8px;">
          <button type="button" class="btn" id="btnModalCancel">Annuler</button>
          <button type="submit" class="btn btn-primary">Enregistrer</button>
        </div>
      </div>
    </form>
  `;

  dom.modalOverlay.hidden = false;
  document.getElementById('btnModalClose')?.addEventListener('click', closeModal);
  document.getElementById('btnModalCancel')?.addEventListener('click', closeModal);

  dom.modalBox.querySelectorAll('.js-pick-emoji').forEach((b) => {
    b.addEventListener('click', () => {
      document.getElementById('cIcon').value = b.dataset.emoji;
    });
  });

  dom.modalBox.querySelectorAll('.js-pick-color').forEach((b) => {
    b.addEventListener('click', () => {
      document.getElementById('cColor').value = b.dataset.col;
    });
  });

  document.getElementById('catForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = document.getElementById('cName').value.trim();
    const icon = document.getElementById('cIcon').value.trim() || '📌';
    const color = document.getElementById('cColor').value || '#6366f1';
    const type = document.getElementById('cType').value === 'income' ? 'income' : 'expense';
    if (!name) return;

    if (existingCat) {
      existingCat.name = name;
      existingCat.icon = icon;
      existingCat.color = color;
    } else {
      state.categories.push({
        id: uid('cat'),
        name,
        type,
        icon,
        color
      });
    }

    closeModal();
    await persistAndRender(existingCat ? 'Catégorie modifiée.' : 'Catégorie ajoutée.');
  });
}

/**
 * Modale D : Confirmation générique sans window.confirm() bloquant
 */
function openConfirmModal({ title, message, confirmLabel = 'Confirmer', danger = false, onConfirm }) {
  dom.modalBox.innerHTML = `
    <div class="modal-header">
      <h2 class="modal-title" id="modalTitle">${escapeHTML(title)}</h2>
      <button type="button" class="icon-btn" id="btnModalClose" aria-label="Fermer">✕</button>
    </div>
    <div class="modal-body">
      <p style="margin:0;color:var(--text-secondary);line-height:1.55;">${escapeHTML(message)}</p>
    </div>
    <div class="modal-footer">
      <span></span>
      <div style="display:flex;gap:8px;">
        <button type="button" class="btn" id="btnModalCancel">Annuler</button>
        <button type="button" class="btn ${danger ? 'btn-expense' : 'btn-primary'}" id="btnModalConfirm">${escapeHTML(confirmLabel)}</button>
      </div>
    </div>
  `;

  dom.modalOverlay.hidden = false;
  document.getElementById('btnModalClose')?.addEventListener('click', closeModal);
  document.getElementById('btnModalCancel')?.addEventListener('click', closeModal);
  document.getElementById('btnModalConfirm')?.addEventListener('click', async () => {
    closeModal();
    if (onConfirm) await onConfirm();
  });
}

/* ============================================================================
   ÉVÉNEMENTS GLOBAUX & INITIALISATION
   ============================================================================ */

function bindGlobalEvents() {
  // Navigation barre latérale
  dom.sidebarNav.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-view]');
    if (!btn) return;
    setActiveView(btn.dataset.view);
  });

  // Navigation hash URL (bouton Précédent/Suivant du navigateur, compatible GitHub Pages)
  window.addEventListener('hashchange', () => {
    const h = window.location.hash.replace('#', '');
    if (['dashboard', 'calendar', 'history', 'recurring', 'settings'].includes(h) && h !== ui.activeView) {
      ui.activeView = h;
      renderChrome();
      renderActiveView();
    }
  });

  // Changement de mode Jour / Semaine / Mois / Année / Tout
  dom.granularitySeg.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-gran]');
    if (!btn) return;
    ui.granularity = btn.dataset.gran;
    // Si on était sur Récurrences ou Paramètres, basculer sur le Tableau de bord pour voir les graphiques immédiatement
    if (ui.activeView === 'recurring' || ui.activeView === 'settings' || ui.activeView === 'calendar') {
      setActiveView('dashboard');
      return;
    }
    if (ui.activeView === 'history' && ui.historyFilters.scope === 'all_history') {
      ui.historyFilters.scope = 'active_period';
    }
    renderChrome();
    renderActiveView();
  });

  // Navigation temporelle Précédent / Suivant / Aujourd'hui / Date précise
  dom.btnPrevPeriod.addEventListener('click', () => {
    const stepGran = ui.activeView === 'calendar' ? 'month' : ui.granularity;
    ui.cursorDate = stepCursorDate(stepGran, ui.cursorDate, -1);
    renderChrome();
    renderActiveView();
  });

  dom.btnNextPeriod.addEventListener('click', () => {
    const stepGran = ui.activeView === 'calendar' ? 'month' : ui.granularity;
    ui.cursorDate = stepCursorDate(stepGran, ui.cursorDate, 1);
    renderChrome();
    renderActiveView();
  });

  dom.btnToday.addEventListener('click', () => {
    ui.cursorDate = todayISO();
    ui.selectedCalendarDay = todayISO();
    renderChrome();
    renderActiveView();
  });

  dom.btnPeriodLabel.addEventListener('click', () => {
    if (typeof dom.quickDateInput.showPicker === 'function') {
      dom.quickDateInput.showPicker();
    } else {
      dom.quickDateInput.focus();
      dom.quickDateInput.click();
    }
  });

  dom.quickDateInput.addEventListener('change', (e) => {
    if (isValidISO(e.target.value)) {
      ui.cursorDate = e.target.value;
      ui.selectedCalendarDay = e.target.value;
      renderChrome();
      renderActiveView();
    }
  });

  // Boutons rapides + Dépense / + Revenu
  const openQuickExpense = () => {
    const defaultDate = ui.granularity === 'day' ? ui.cursorDate : todayISO();
    const defaultNature = ui.activeView === 'recurring' ? 'recurring' : 'oneoff';
    openCreateOrEditModal({ type: 'expense', nature: defaultNature, date: defaultDate });
  };

  const openQuickIncome = () => {
    const defaultDate = ui.granularity === 'day' ? ui.cursorDate : todayISO();
    const defaultNature = ui.activeView === 'recurring' ? 'recurring' : 'oneoff';
    openCreateOrEditModal({ type: 'income', nature: defaultNature, date: defaultDate });
  };

  dom.btnTopAddExpense.addEventListener('click', openQuickExpense);
  dom.btnSideAddExpense.addEventListener('click', openQuickExpense);
  dom.btnTopAddIncome.addEventListener('click', openQuickIncome);
  dom.btnSideAddIncome.addEventListener('click', openQuickIncome);

  // Thème clair / sombre
  dom.btnThemeToggle.addEventListener('click', async () => {
    const next = state.settings.theme === 'dark' ? 'light' : 'dark';
    state.settings.theme = next;
    applyTheme(next);
    await saveState(state);
  });

  // Bandeau Démo
  dom.btnClearDemo.addEventListener('click', () => {
    openConfirmModal({
      title: 'Partir de zéro ?',
      message: 'Les données d’exemple seront effacées afin que vous puissiez saisir vos propres revenus, abonnements et dépenses.',
      confirmLabel: 'Vider l’exemple et commencer',
      danger: true,
      onConfirm: async () => {
        const currentTheme = state.settings.theme;
        state = createEmptyState();
        state.settings.theme = currentTheme;
        await persistAndRender('Exemple effacé — prêt pour vos données !');
      }
    });
  });

  dom.btnKeepDemo.addEventListener('click', async () => {
    state.isDemo = false;
    await persistAndRender();
  });

  // Délégation des actions sur toutes les listes d'opérations, règles et catégories
  dom.mainViewContainer.addEventListener('click', async (e) => {
    const editBtn = e.target.closest('.js-edit-entry');
    if (editBtn) {
      if (editBtn.dataset.kind === 'recurring') {
        openRecurringOccurrenceModal(editBtn.dataset.ruleId, editBtn.dataset.origDate);
      } else {
        const tx = state.transactions.find((t) => t.id === editBtn.dataset.txId);
        if (tx) openCreateOrEditModal({ mode: 'edit_oneoff', existingTx: tx });
      }
      return;
    }

    const delBtn = e.target.closest('.js-delete-entry');
    if (delBtn) {
      if (delBtn.dataset.kind === 'recurring') {
        // Pour une occurrence récurrente, proposer d'ignorer uniquement cette échéance ou d'ouvrir l'éditeur complet
        const rule = state.recurringRules.find((r) => r.id === delBtn.dataset.ruleId);
        const origDate = delBtn.dataset.origDate;
        if (!rule) return;
        openConfirmModal({
          title: `Ignorer uniquement l’échéance du ${formatDateShort(origDate)} ?`,
          message: `« ${rule.title} » (${formatCurrency(rule.baseAmount)}) ne sera pas comptabilisé sur cette date précise, mais la récurrence continuera normalement les autres mois/périodes.`,
          confirmLabel: 'Ignorer cette échéance uniquement',
          danger: true,
          onConfirm: async () => {
            state.isDemo = false;
            upsertOccurrenceOverride(state, rule.id, origDate, { skipped: true });
            recordAuditLog(state, 'Échéance ignorée', `${rule.title} ignoré pour le ${origDate}`);
            await persistAndRender('Échéance ignorée sur cette date.');
          }
        });
      } else {
        const tx = state.transactions.find((t) => t.id === delBtn.dataset.txId);
        if (!tx) return;
        openConfirmModal({
          title: 'Supprimer cette opération ?',
          message: `Voulez-vous supprimer « ${tx.title} » (${formatCurrency(tx.amount)} du ${formatDateShort(tx.date)}) ?`,
          confirmLabel: 'Supprimer',
          danger: true,
          onConfirm: async () => {
            state.isDemo = false;
            state.transactions = state.transactions.filter((t) => t.id !== tx.id);
            recordAuditLog(state, 'Opération supprimée', `${tx.title} (${formatCurrency(tx.amount)})`);
            await persistAndRender('Opération supprimée.');
          }
        });
      }
      return;
    }

    const editRuleBtn = e.target.closest('.js-edit-rule');
    if (editRuleBtn) {
      const rule = state.recurringRules.find((r) => r.id === editRuleBtn.dataset.ruleId);
      if (rule) openCreateOrEditModal({ mode: 'edit_rule', existingRule: rule });
      return;
    }

    const excRuleBtn = e.target.closest('.js-create-rule-exception');
    if (excRuleBtn) {
      openPickOccurrenceForExceptionModal(excRuleBtn.dataset.ruleId);
      return;
    }

    const delRuleBtn = e.target.closest('.js-delete-rule');
    if (delRuleBtn) {
      const rule = state.recurringRules.find((r) => r.id === delRuleBtn.dataset.ruleId);
      if (!rule) return;
      openConfirmModal({
        title: 'Supprimer toute cette récurrence ?',
        message: `Attention : supprimer « ${rule.title} » retirera toute la série récurrente. Si vous voulez seulement arrêter un abonnement à partir d’aujourd’hui tout en gardant l’historique passé, cliquez plutôt sur « Modifier la règle » et renseignez une Date de fin.`,
        confirmLabel: 'Supprimer toute la série',
        danger: true,
        onConfirm: async () => {
          state.isDemo = false;
          state.recurringRules = state.recurringRules.filter((r) => r.id !== rule.id);
          for (const [k, ov] of Object.entries(state.overrides)) {
            if (ov.ruleId === rule.id) delete state.overrides[k];
          }
          recordAuditLog(state, 'Récurrence supprimée', rule.title);
          await persistAndRender('Récurrence supprimée.');
        }
      });
      return;
    }

    const revertOvBtn = e.target.closest('.js-revert-override');
    if (revertOvBtn) {
      const rId = revertOvBtn.dataset.ruleId;
      const oDate = revertOvBtn.dataset.origDate;
      removeOccurrenceOverride(state, rId, oDate);
      state.isDemo = false;
      recordAuditLog(state, 'Exception rétablie à la base', `Échéance du ${oDate}`);
      await persistAndRender('Montant récurrent de base rétabli.');
      return;
    }

    const editCatBtn = e.target.closest('.js-edit-cat');
    if (editCatBtn) {
      const cat = state.categories.find((c) => c.id === editCatBtn.dataset.catId);
      if (cat) openCategoryModal(cat);
      return;
    }

    const delCatBtn = e.target.closest('.js-delete-cat');
    if (delCatBtn) {
      const cat = state.categories.find((c) => c.id === delCatBtn.dataset.catId);
      if (!cat) return;
      const sameTypeCats = state.categories.filter((c) => c.type === cat.type);
      if (sameTypeCats.length <= 1) {
        showToast('Impossible de supprimer la dernière catégorie de ce type.');
        return;
      }
      openConfirmModal({
        title: `Supprimer la catégorie « ${cat.name} » ?`,
        message: 'Les opérations existantes associées à cette catégorie seront réaffectées à une catégorie par défaut.',
        confirmLabel: 'Supprimer la catégorie',
        danger: true,
        onConfirm: async () => {
          const fallback = state.categories.find((c) => c.type === cat.type && c.id !== cat.id);
          state.categories = state.categories.filter((c) => c.id !== cat.id);
          for (const tx of state.transactions) {
            if (tx.categoryId === cat.id) tx.categoryId = fallback.id;
          }
          for (const r of state.recurringRules) {
            if (r.categoryId === cat.id) r.categoryId = fallback.id;
          }
          await persistAndRender('Catégorie supprimée.');
        }
      });
    }
  });

  // Fermeture modale via clic fond ou touche Échap
  dom.modalOverlay.addEventListener('click', (e) => {
    if (e.target === dom.modalOverlay) closeModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !dom.modalOverlay.hidden) {
      closeModal();
    }
  });

  // Import d'un fichier JSON de sauvegarde
  dom.jsonImportInput.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const normalized = validateAndNormalizeState(parsed);
      normalized.isDemo = false;
      state = normalized;
      applyTheme(state.settings.theme);
      await persistAndRender('Sauvegarde importée avec succès !');
    } catch (err) {
      console.error(err);
      showToast('Erreur : ce fichier JSON n’est pas une sauvegarde MonBudget valide.');
    }
  });
}

async function initApp() {
  cacheDOM();
  state = await loadState();
  applyTheme(state.settings?.theme || 'light');

  const initialHash = window.location.hash.replace('#', '');
  if (['dashboard', 'calendar', 'history', 'recurring', 'settings'].includes(initialHash)) {
    ui.activeView = initialHash;
  }

  bindGlobalEvents();
  renderChrome();
  renderActiveView();

  // Enregistrement discret du Service Worker pour fonctionnement hors-ligne sur GitHub Pages
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

initApp();

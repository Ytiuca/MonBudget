import { formatCurrency, escapeHTML } from './utils.js';

/**
 * Calcule une échelle graduée propre (1, 2, 2.5, 5 * 10^n) sans jamais produire NaN ni division par zéro.
 */
function computeNiceScale(minVal, maxVal, tickCount = 5) {
  let min = Number.isFinite(minVal) ? minVal : 0;
  let max = Number.isFinite(maxVal) ? maxVal : 0;

  if (min === max) {
    if (max === 0) {
      min = 0;
      max = 100;
    } else if (max > 0) {
      min = 0;
      max = max * 1.2;
    } else {
      max = 0;
      min = min * 1.2;
    }
  }

  const rawRange = max - min;
  const roughStep = rawRange / Math.max(1, tickCount - 1);
  const mag = Math.pow(10, Math.floor(Math.log10(Math.abs(roughStep) || 1)));
  const norm = roughStep / mag;

  let stepFactor = 10;
  if (norm <= 1) stepFactor = 1;
  else if (norm <= 2) stepFactor = 2;
  else if (norm <= 2.5) stepFactor = 2.5;
  else if (norm <= 5) stepFactor = 5;

  const step = stepFactor * mag;
  const niceMin = Math.floor(min / step) * step;
  const niceMax = Math.ceil(max / step) * step;

  const ticks = [];
  for (let v = niceMin; v <= niceMax + step * 0.001; v += step) {
    ticks.push(Math.round(v * 100) / 100);
  }

  return {
    min: niceMin,
    max: niceMax === niceMin ? niceMin + step : niceMax,
    step,
    ticks
  };
}

/**
 * Graphique principal interactif SVG :
 * - viewMode === 'flow' : Barres groupées Revenus / Dépenses (+ ligne de tendance nette optionnelle)
 * - viewMode === 'balance' : Courbe d'aire de Trésorerie cumulée (pleine sur le passé, pointillée sur le prévisionnel)
 */
export function renderMainFinancialChart(container, chartSeries, { viewMode = 'flow', onDrillDown = null } = {}) {
  if (!container) return;
  const buckets = chartSeries?.buckets || [];

  if (buckets.length === 0) {
    container.innerHTML = `<div class="chart-empty">Aucune donnée sur cette période.</div>`;
    return;
  }

  const width = 820;
  const height = 290;
  const pad = { top: 20, right: 22, bottom: 42, left: 72 };
  const plotW = width - pad.left - pad.right;
  const plotH = height - pad.top - pad.bottom;

  if (viewMode === 'balance') {
    const values = buckets.map((b) => b.cumBalance);
    let minV = Math.min(...values);
    let maxV = Math.max(...values);
    if (minV > 0 && minV < maxV * 0.25) minV = 0;
    const scale = computeNiceScale(minV, maxV, 5);
    const span = scale.max - scale.min || 1;

    const xAt = (i) => buckets.length === 1
      ? pad.left + plotW / 2
      : pad.left + (i / (buckets.length - 1)) * plotW;
    const yAt = (v) => pad.top + plotH - ((v - scale.min) / span) * plotH;
    const baselineY = yAt(Math.max(scale.min, Math.min(scale.max, 0)));

    // Construction des points
    const pts = buckets.map((b, i) => ({
      x: xAt(i),
      y: yAt(b.cumBalance),
      bucket: b,
      index: i
    }));

    // Séparer partie réalisée vs partie future (projection en pointillés)
    let lastRealIdx = -1;
    for (let i = 0; i < pts.length; i++) {
      if (!pts[i].bucket.isFuture) lastRealIdx = i;
    }

    const fullLineD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    const areaD = `${fullLineD} L ${pts[pts.length - 1].x.toFixed(1)} ${baselineY.toFixed(1)} L ${pts[0].x.toFixed(1)} ${baselineY.toFixed(1)} Z`;

    let solidLineD = '';
    let dashedLineD = '';
    if (lastRealIdx < 0) {
      dashedLineD = fullLineD;
    } else if (lastRealIdx >= pts.length - 1) {
      solidLineD = fullLineD;
    } else {
      solidLineD = pts.slice(0, lastRealIdx + 1)
        .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
      dashedLineD = pts.slice(lastRealIdx)
        .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    }

    const labelStep = buckets.length > 18 ? Math.ceil(buckets.length / 11) : 1;
    const hitW = buckets.length > 1 ? plotW / buckets.length : plotW;

    const gridSVG = scale.ticks.map((t) => {
      const y = yAt(t).toFixed(1);
      const isZero = t === 0;
      return `
        <line x1="${pad.left}" y1="${y}" x2="${width - pad.right}" y2="${y}"
              class="${isZero ? 'chart-zero-line' : 'chart-grid-line'}" />
        <text x="${pad.left - 10}" y="${Number(y) + 4}" text-anchor="end" class="chart-axis-text">
          ${escapeHTML(formatCurrency(t, { compact: true, noDecimalsIfWhole: true }))}
        </text>
      `;
    }).join('');

    const xLabelsSVG = pts.map((p, i) => {
      if (i % labelStep !== 0 && i !== pts.length - 1 && !p.bucket.isToday) return '';
      return `
        <text x="${p.x.toFixed(1)}" y="${height - 14}" text-anchor="middle"
              class="chart-axis-text ${p.bucket.isToday ? 'is-today-label' : ''}">
          ${escapeHTML(p.bucket.label)}
        </text>
      `;
    }).join('');

    const dotsAndHitsSVG = pts.map((p, i) => {
      const hx = buckets.length === 1 ? pad.left : Math.max(pad.left, p.x - hitW / 2);
      const hw = buckets.length === 1 ? plotW : hitW;
      const showStaticDot = buckets.length <= 16 || p.bucket.isToday || i === 0 || i === pts.length - 1;
      return `
        <g class="chart-point-group" data-idx="${i}" style="${p.bucket.drillGranularity ? 'cursor:pointer' : ''}">
          <line x1="${p.x.toFixed(1)}" y1="${pad.top}" x2="${p.x.toFixed(1)}" y2="${pad.top + plotH}"
                class="chart-hover-guide" />
          <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${p.bucket.isToday ? 5 : (showStaticDot ? 3.5 : 0)}"
                  class="chart-balance-dot ${p.bucket.isFuture ? 'is-future' : ''} ${p.bucket.isToday ? 'is-today' : ''}" />
          <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="6" class="chart-balance-dot-active" />
          <rect x="${hx.toFixed(1)}" y="${pad.top}" width="${hw.toFixed(1)}" height="${plotH}"
                fill="transparent" class="chart-hit-rect" />
        </g>
      `;
    }).join('');

    container.innerHTML = `
      <div class="svg-chart-wrap">
        <svg viewBox="0 0 ${width} ${height}" class="financial-svg" role="img" aria-label="Évolution de la trésorerie cumulée">
          <defs>
            <linearGradient id="balanceAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stop-color="#4f46e5" stop-opacity="0.28" />
              <stop offset="100%" stop-color="#4f46e5" stop-opacity="0.01" />
            </linearGradient>
          </defs>
          ${gridSVG}
          <path d="${areaD}" fill="url(#balanceAreaGrad)" />
          ${solidLineD ? `<path d="${solidLineD}" fill="none" class="chart-balance-line" />` : ''}
          ${dashedLineD ? `<path d="${dashedLineD}" fill="none" class="chart-balance-line is-projected" />` : ''}
          ${xLabelsSVG}
          ${dotsAndHitsSVG}
        </svg>
        <div class="chart-tooltip" hidden></div>
      </div>
    `;

    attachBucketTooltipAndDrill(container, buckets, onDrillDown, 'balance');
    return;
  }

  // Mode 'flow' : Barres groupées Revenus vs Dépenses
  let maxBar = 0;
  for (const b of buckets) {
    if (b.income > maxBar) maxBar = b.income;
    if (b.expense > maxBar) maxBar = b.expense;
  }
  if (chartSeries.mode === 'day' && chartSeries.avgDailyExpense > maxBar) {
    maxBar = chartSeries.avgDailyExpense;
  }

  const scale = computeNiceScale(0, maxBar === 0 ? 100 : maxBar * 1.08, 5);
  const span = scale.max - scale.min || 1;
  const yAt = (v) => pad.top + plotH - ((v - scale.min) / span) * plotH;
  const zeroY = yAt(0);

  const slotW = plotW / buckets.length;
  const groupW = Math.min(44, Math.max(6, slotW * 0.68));
  const barGap = buckets.length > 20 ? 1.5 : 3;
  const barW = Math.max(2.5, (groupW - barGap) / 2);
  const labelStep = buckets.length > 18 ? Math.ceil(buckets.length / 11) : 1;

  const gridSVG = scale.ticks.map((t) => {
    const y = yAt(t).toFixed(1);
    return `
      <line x1="${pad.left}" y1="${y}" x2="${width - pad.right}" y2="${y}"
            class="${t === 0 ? 'chart-zero-line' : 'chart-grid-line'}" />
      <text x="${pad.left - 10}" y="${Number(y) + 4}" text-anchor="end" class="chart-axis-text">
        ${escapeHTML(formatCurrency(t, { compact: true, noDecimalsIfWhole: true }))}
      </text>
    `;
  }).join('');

  let avgLineSVG = '';
  if (chartSeries.mode === 'day' && chartSeries.avgDailyExpense > 0) {
    const ay = yAt(chartSeries.avgDailyExpense).toFixed(1);
    avgLineSVG = `
      <line x1="${pad.left}" y1="${ay}" x2="${width - pad.right}" y2="${ay}" class="chart-avg-line" />
      <text x="${width - pad.right - 4}" y="${Number(ay) - 6}" text-anchor="end" class="chart-avg-label">
        Moy. dépenses/jour (${escapeHTML(formatCurrency(chartSeries.avgDailyExpense))})
      </text>
    `;
  }

  const barsSVG = buckets.map((b, i) => {
    const slotX = pad.left + i * slotW;
    const centerX = slotX + slotW / 2;
    const groupX = centerX - groupW / 2;

    const incH = Math.max(b.income > 0 ? 2.5 : 0, zeroY - yAt(b.income));
    const expH = Math.max(b.expense > 0 ? 2.5 : 0, zeroY - yAt(b.expense));
    const incY = zeroY - incH;
    const expY = zeroY - expH;
    const rx = Math.min(4, barW / 2);

    const showLabel = (i % labelStep === 0) || i === buckets.length - 1 || b.isToday;

    return `
      <g class="chart-bar-group ${b.isFuture ? 'is-future' : ''} ${b.isToday ? 'is-today' : ''}"
         data-idx="${i}" style="${b.drillGranularity ? 'cursor:pointer' : ''}">
        <rect x="${slotX.toFixed(1)}" y="${pad.top}" width="${slotW.toFixed(1)}" height="${plotH}"
              class="chart-slot-highlight" rx="4" />
        ${b.isToday ? `<rect x="${(slotX + 1).toFixed(1)}" y="${pad.top}" width="${Math.max(2, slotW - 2).toFixed(1)}" height="${plotH}" class="chart-today-band" rx="4" />` : ''}
        ${incH > 0 ? `<rect x="${groupX.toFixed(1)}" y="${incY.toFixed(1)}" width="${barW.toFixed(1)}" height="${incH.toFixed(1)}" rx="${rx}" class="chart-bar-income" />` : ''}
        ${expH > 0 ? `<rect x="${(groupX + barW + barGap).toFixed(1)}" y="${expY.toFixed(1)}" width="${barW.toFixed(1)}" height="${expH.toFixed(1)}" rx="${rx}" class="chart-bar-expense" />` : ''}
        ${showLabel ? `
          <text x="${centerX.toFixed(1)}" y="${height - 14}" text-anchor="middle"
                class="chart-axis-text ${b.isToday ? 'is-today-label' : ''}">
            ${escapeHTML(b.label)}
          </text>
        ` : ''}
        <rect x="${slotX.toFixed(1)}" y="${pad.top}" width="${slotW.toFixed(1)}" height="${plotH + 28}"
              fill="transparent" class="chart-hit-rect" />
      </g>
    `;
  }).join('');

  container.innerHTML = `
    <div class="svg-chart-wrap">
      <svg viewBox="0 0 ${width} ${height}" class="financial-svg" role="img" aria-label="Graphique des revenus et dépenses">
        ${gridSVG}
        ${avgLineSVG}
        ${barsSVG}
      </svg>
      <div class="chart-tooltip" hidden></div>
    </div>
  `;

  attachBucketTooltipAndDrill(container, buckets, onDrillDown, 'flow');
}

function attachBucketTooltipAndDrill(container, buckets, onDrillDown, mode) {
  const wrap = container.querySelector('.svg-chart-wrap');
  const tooltip = container.querySelector('.chart-tooltip');
  const groups = container.querySelectorAll('[data-idx]');
  if (!wrap || !tooltip) return;

  groups.forEach((g) => {
    const idx = Number(g.getAttribute('data-idx'));
    const b = buckets[idx];
    if (!b) return;

    g.addEventListener('mouseenter', () => {
      g.classList.add('is-hovered');
      const futureBadge = b.isFuture ? `<span class="tt-badge">Prévu / À venir</span>` : (b.isToday ? `<span class="tt-badge is-now">En cours</span>` : '');
      const drillHint = b.drillGranularity
        ? `<div class="tt-hint">Cliquer pour ouvrir ${b.drillGranularity === 'day' ? 'cette journée' : 'ce mois'}</div>`
        : '';

      tooltip.innerHTML = `
        <div class="tt-head">
          <strong>${escapeHTML(b.sublabel || b.label)}</strong>
          ${futureBadge}
        </div>
        <div class="tt-row"><span>Revenus</span><strong class="txt-income">${escapeHTML(formatCurrency(b.income, { showSign: b.income > 0 }))}</strong></div>
        <div class="tt-row"><span>Dépenses</span><strong class="txt-expense">${escapeHTML(b.expense > 0 ? `-${formatCurrency(b.expense)}` : formatCurrency(0))}</strong></div>
        <div class="tt-row tt-divider"><span>Variation nette</span><strong class="${b.net >= 0 ? 'txt-income' : 'txt-expense'}">${escapeHTML(formatCurrency(b.net, { showSign: true }))}</strong></div>
        <div class="tt-row"><span>Trésorerie cumulée</span><strong>${escapeHTML(formatCurrency(b.cumBalance))}</strong></div>
        ${drillHint}
      `;
      tooltip.hidden = false;
    });

    g.addEventListener('mousemove', (ev) => {
      const rect = wrap.getBoundingClientRect();
      const relX = ev.clientX - rect.left;
      const relY = ev.clientY - rect.top;
      const ttW = tooltip.offsetWidth || 220;
      const ttH = tooltip.offsetHeight || 130;

      let left = relX + 14;
      if (left + ttW > rect.width - 8) {
        left = Math.max(8, relX - ttW - 14);
      }
      let top = Math.max(8, Math.min(rect.height - ttH - 8, relY - ttH / 2));

      tooltip.style.left = `${left}px`;
      tooltip.style.top = `${top}px`;
    });

    g.addEventListener('mouseleave', () => {
      g.classList.remove('is-hovered');
      tooltip.hidden = true;
    });

    if (onDrillDown && b.drillGranularity && b.drillDate) {
      g.addEventListener('click', () => {
        onDrillDown(b.drillGranularity, b.drillDate);
      });
    }
  });
}

/**
 * Graphique en anneau (Donut SVG) interactif + liste détaillée par catégorie.
 */
export function renderCategoryDonutChart(container, breakdown, { typeLabel = 'Dépenses', onCategoryClick = null } = {}) {
  if (!container) return;
  const items = breakdown?.items || [];
  const total = breakdown?.total || 0;

  if (items.length === 0 || total <= 0) {
    container.innerHTML = `
      <div class="chart-empty">
        Aucune donnée de ${escapeHTML(typeLabel.toLowerCase())} sur cette période.
      </div>
    `;
    return;
  }

  const size = 210;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 76;
  const strokeWidth = 26;
  const circumference = 2 * Math.PI * radius;
  const gapPx = items.length > 1 ? 2.5 : 0;

  let cumulativeFraction = 0;
  const slicesSVG = items.map((cat, idx) => {
    const fraction = cat.amount / total;
    const rawLen = fraction * circumference;
    const dashLen = Math.max(1, rawLen - gapPx);
    const offset = -cumulativeFraction * circumference;
    cumulativeFraction += fraction;

    return `
      <circle
        cx="${cx}"
        cy="${cy}"
        r="${radius}"
        fill="none"
        stroke="${escapeHTML(cat.color)}"
        stroke-width="${strokeWidth}"
        stroke-dasharray="${dashLen.toFixed(2)} ${(circumference - dashLen).toFixed(2)}"
        stroke-dashoffset="${offset.toFixed(2)}"
        transform="rotate(-90 ${cx} ${cy})"
        class="donut-slice"
        data-cat-idx="${idx}"
      />
    `;
  }).join('');

  const legendHTML = items.map((cat, idx) => `
    <div class="donut-legend-item" data-cat-idx="${idx}" style="${onCategoryClick ? 'cursor:pointer' : ''}">
      <div class="donut-legend-main">
        <span class="cat-dot" style="background:${escapeHTML(cat.color)}"></span>
        <span class="cat-icon">${escapeHTML(cat.icon)}</span>
        <span class="cat-name">${escapeHTML(cat.name)}</span>
        <span class="cat-count">(${cat.count})</span>
      </div>
      <div class="donut-legend-Right">
        <strong class="tabular">${escapeHTML(formatCurrency(cat.amount))}</strong>
        <span class="cat-pct tabular">${cat.pct.toFixed(1).replace('.', ',')} %</span>
      </div>
      <div class="donut-mini-bar">
        <div class="donut-mini-fill" style="width:${Math.min(100, cat.pct)}%;background:${escapeHTML(cat.color)}"></div>
      </div>
    </div>
  `).join('');

  const defaultSubLabel = `Total ${typeLabel.toLowerCase()}`;
  const defaultAmountLabel = formatCurrency(total);

  container.innerHTML = `
    <div class="donut-layout">
      <div class="donut-svg-box">
        <svg viewBox="0 0 ${size} ${size}" class="donut-svg" role="img" aria-label="Répartition par catégorie">
          <circle cx="${cx}" cy="${cy}" r="${radius}" fill="none" class="donut-track" stroke-width="${strokeWidth}" />
          ${slicesSVG}
        </svg>
        <div class="donut-center">
          <span class="donut-center-label" data-default="${escapeHTML(defaultSubLabel)}">${escapeHTML(defaultSubLabel)}</span>
          <strong class="donut-center-value tabular" data-default="${escapeHTML(defaultAmountLabel)}">${escapeHTML(defaultAmountLabel)}</strong>
          <span class="donut-center-pct"></span>
        </div>
      </div>
      <div class="donut-legend-list">
        ${legendHTML}
      </div>
    </div>
  `;

  const centerLabel = container.querySelector('.donut-center-label');
  const centerValue = container.querySelector('.donut-center-value');
  const centerPct = container.querySelector('.donut-center-pct');
  const slices = container.querySelectorAll('.donut-slice');
  const legendRows = container.querySelectorAll('.donut-legend-item');

  function highlightCategory(idx) {
    slices.forEach((s, i) => {
      s.classList.toggle('is-active', i === idx);
      s.classList.toggle('is-dimmed', idx !== null && i !== idx);
    });
    legendRows.forEach((r, i) => {
      r.classList.toggle('is-active', i === idx);
    });

    if (idx === null || !items[idx]) {
      centerLabel.textContent = defaultSubLabel;
      centerValue.textContent = defaultAmountLabel;
      centerPct.textContent = '';
    } else {
      const cat = items[idx];
      centerLabel.textContent = `${cat.icon} ${cat.name}`;
      centerValue.textContent = formatCurrency(cat.amount);
      centerPct.textContent = `${cat.pct.toFixed(1).replace('.', ',')} %`;
    }
  }

  slices.forEach((slice) => {
    const idx = Number(slice.getAttribute('data-cat-idx'));
    slice.addEventListener('mouseenter', () => highlightCategory(idx));
    slice.addEventListener('mouseleave', () => highlightCategory(null));
    if (onCategoryClick) {
      slice.style.cursor = 'pointer';
      slice.addEventListener('click', () => onCategoryClick(items[idx].categoryId));
    }
  });

  legendRows.forEach((row) => {
    const idx = Number(row.getAttribute('data-cat-idx'));
    row.addEventListener('mouseenter', () => highlightCategory(idx));
    row.addEventListener('mouseleave', () => highlightCategory(null));
    if (onCategoryClick) {
      row.addEventListener('click', () => onCategoryClick(items[idx].categoryId));
    }
  });
}

/**
 * Jauge de structure : Charges fixes récurrentes vs Dépenses de la vie quotidienne & Reste à vivre.
 */
export function renderStructureBreakdown(container, totals) {
  if (!container) return;

  const totalExp = totals.expense;
  const fixedExp = totals.recurringExpense;
  const dailyExp = totals.oneoffExpense;
  const fixedPct = totalExp > 0 ? Math.round((fixedExp / totalExp) * 1000) / 10 : 0;
  const dailyPct = totalExp > 0 ? Math.max(0, Math.round((100 - fixedPct) * 10) / 10) : 0;

  const fixedInc = totals.recurringIncome;
  const oneoffInc = totals.oneoffIncome;
  const resteAVivreFixe = fixedInc - fixedExp;
  const resteConsumedPct = resteAVivreFixe > 0
    ? Math.min(100, Math.round((dailyExp / resteAVivreFixe) * 1000) / 10)
    : (dailyExp > 0 ? 100 : 0);

  container.innerHTML = `
    <div class="structure-panel">
      <div class="structure-block">
        <div class="structure-header">
          <span>Poids des dépenses fixes vs quotidien</span>
          <strong class="tabular">${escapeHTML(formatCurrency(totalExp))}</strong>
        </div>
        <div class="stacked-bar">
          ${totalExp > 0 ? `
            <div class="stacked-seg seg-fixed" style="width:${fixedPct}%" title="Récurrent (abonnements, loyer...)"></div>
            <div class="stacked-seg seg-daily" style="width:${dailyPct}%" title="Quotidien (ponctuel)"></div>
          ` : `<div class="stacked-seg seg-empty" style="width:100%"></div>`}
        </div>
        <div class="structure-legend">
          <div class="struct-item">
            <span class="dot dot-fixed"></span>
            <div>
              <span class="struct-lbl">Récurrent (loyer, abonnements…)</span>
              <strong class="tabular">${escapeHTML(formatCurrency(fixedExp))} <small>(${fixedPct.toFixed(0)} %)</small></strong>
            </div>
          </div>
          <div class="struct-item">
            <span class="dot dot-daily"></span>
            <div>
              <span class="struct-lbl">Vie de tous les jours (ponctuel)</span>
              <strong class="tabular">${escapeHTML(formatCurrency(dailyExp))} <small>(${dailyPct.toFixed(0)} %)</small></strong>
            </div>
          </div>
        </div>
      </div>

      <div class="structure-divider"></div>

      <div class="structure-block">
        <div class="structure-header">
          <span>Sources de revenus (Récurrent vs Ponctuel)</span>
          <strong class="tabular txt-income">${escapeHTML(formatCurrency(totals.income))}</strong>
        </div>
        <div class="structure-kpis">
          <div class="mini-kpi">
            <span>Revenus récurrents</span>
            <strong class="tabular">${escapeHTML(formatCurrency(fixedInc))}</strong>
          </div>
          <div class="mini-kpi">
            <span>Revenus ponctuels</span>
            <strong class="tabular">${escapeHTML(formatCurrency(oneoffInc))}</strong>
          </div>
          <div class="mini-kpi">
            <span>Reste après charges fixes</span>
            <strong class="tabular ${resteAVivreFixe >= 0 ? 'txt-income' : 'txt-expense'}">${escapeHTML(formatCurrency(resteAVivreFixe, { showSign: true }))}</strong>
          </div>
        </div>
        ${resteAVivreFixe > 0 ? `
          <div class="rav-meter">
            <div class="rav-meter-top">
              <span>Part du reste à vivre fixe utilisée au quotidien</span>
              <strong class="tabular">${resteConsumedPct.toFixed(0)} %</strong>
            </div>
            <div class="stacked-bar is-thin">
              <div class="stacked-seg ${dailyExp <= resteAVivreFixe ? 'seg-ok' : 'seg-warn'}" style="width:${resteConsumedPct}%"></div>
            </div>
          </div>
        ` : ''}
      </div>
    </div>
  `;
}

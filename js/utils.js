/**
 * Utilitaires financiers, dates locales sans décalage UTC, et formatage français.
 */

export function uid(prefix = 'id') {
  const rand = Math.random().toString(36).slice(2, 9);
  const time = Date.now().toString(36);
  return `${prefix}_${time}_${rand}`;
}

export function deepClone(obj) {
  if (typeof structuredClone === 'function') {
    return structuredClone(obj);
  }
  return JSON.parse(JSON.stringify(obj));
}

export function roundCents(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function escapeHTML(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function capitalize(str) {
  if (!str) return '';
  return str.charAt(0).toUpperCase() + str.slice(1);
}

const eurFormatter = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});

const eurCompactFormatter = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'EUR',
  notation: 'compact',
  maximumFractionDigits: 1
});

const eurIntFormatter = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'EUR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0
});

export function formatCurrency(amount, { showSign = false, compact = false, noDecimalsIfWhole = false } = {}) {
  const val = roundCents(amount);
  const absVal = Math.abs(val);
  let formatted;
  if (compact && absVal >= 10000) {
    formatted = eurCompactFormatter.format(absVal);
  } else if (noDecimalsIfWhole && Number.isInteger(absVal)) {
    formatted = eurIntFormatter.format(absVal);
  } else {
    formatted = eurFormatter.format(absVal);
  }

  if (val < 0) return `-${formatted}`;
  if (showSign && val > 0) return `+${formatted}`;
  return formatted;
}

/**
 * Gestion stricte des dates au format YYYY-MM-DD en heure locale (midi)
 * pour éviter tout décalage lié aux fuseaux horaires ou changements d'heure.
 */
export function toISO(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function todayISO() {
  return toISO(new Date());
}

export function parseISO(iso) {
  if (!iso || typeof iso !== 'string') {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12, 0, 0, 0);
  }
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0, 0);
}

export function splitISO(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return { year: y, month: m, day: d };
}

export function isValidISO(iso) {
  if (typeof iso !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
  const { year, month, day } = splitISO(iso);
  if (month < 1 || month > 12 || day < 1) return false;
  return day <= daysInMonth(year, month);
}

export function daysInMonth(year, month1to12) {
  return new Date(year, month1to12, 0, 12, 0, 0).getDate();
}

export function addDays(iso, deltaDays) {
  const dt = parseISO(iso);
  dt.setDate(dt.getDate() + Number(deltaDays));
  return toISO(dt);
}

/**
 * Ajoute `deltaMonths` mois à une date ISO en respectant le jour d'ancrage :
 * - preferredDay === 0 => dernier jour du mois
 * - preferredDay 1..31 => plafonné au dernier jour du mois cible (ex: 31 jan -> 28 fév -> 31 mars)
 */
export function addMonths(iso, deltaMonths, preferredDay = null) {
  const { year, month, day } = splitISO(iso);
  const totalMonths = (year * 12 + (month - 1)) + Number(deltaMonths);
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = (totalMonths % 12) + 1;
  const maxDay = daysInMonth(targetYear, targetMonth);

  let targetDay;
  if (preferredDay === 0) {
    targetDay = maxDay;
  } else {
    const anchor = preferredDay !== null && preferredDay !== undefined ? Number(preferredDay) : day;
    targetDay = Math.min(Math.max(1, anchor), maxDay);
  }
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`;
}

export function addYears(iso, deltaYears, preferredMonth = null, preferredDay = null) {
  const { year, month, day } = splitISO(iso);
  const targetYear = year + Number(deltaYears);
  const targetMonth = preferredMonth || month;
  const maxDay = daysInMonth(targetYear, targetMonth);
  const anchor = preferredDay !== null && preferredDay !== undefined ? Number(preferredDay) : day;
  const targetDay = preferredDay === 0 ? maxDay : Math.min(Math.max(1, anchor), maxDay);
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`;
}

/**
 * Semaine française : Lundi (0) -> Dimanche (6)
 */
export function getWeekdayIndexMondayFirst(iso) {
  const jsDay = parseISO(iso).getDay(); // 0=Dim, 1=Lun..6=Sam
  return (jsDay + 6) % 7; // 0=Lun..6=Dim
}

export function startOfWeekISO(iso) {
  const idx = getWeekdayIndexMondayFirst(iso);
  return addDays(iso, -idx);
}

export function endOfWeekISO(iso) {
  const idx = getWeekdayIndexMondayFirst(iso);
  return addDays(iso, 6 - idx);
}

export function startOfMonthISO(iso) {
  const { year, month } = splitISO(iso);
  return `${year}-${String(month).padStart(2, '0')}-01`;
}

export function endOfMonthISO(iso) {
  const { year, month } = splitISO(iso);
  const maxDay = daysInMonth(year, month);
  return `${year}-${String(month).padStart(2, '0')}-${String(maxDay).padStart(2, '0')}`;
}

export function startOfYearISO(iso) {
  const { year } = splitISO(iso);
  return `${year}-01-01`;
}

export function endOfYearISO(iso) {
  const { year } = splitISO(iso);
  return `${year}-12-31`;
}

export function daysBetween(startISO, endISO) {
  const a = parseISO(startISO);
  const b = parseISO(endISO);
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

export function getISOWeekNumber(iso) {
  const dt = parseISO(iso);
  const target = new Date(dt.valueOf());
  const dayNr = (dt.getDay() + 6) % 7;
  target.setDate(target.getDate() - dayNr + 3);
  const firstThursday = target.valueOf();
  target.setMonth(0, 1);
  if (target.getDay() !== 4) {
    target.setMonth(0, 1 + ((4 - target.getDay()) + 7) % 7);
  }
  return 1 + Math.ceil((firstThursday - target) / 604800000);
}

const fmtLong = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric'
});

const fmtMedium = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'short',
  year: 'numeric'
});

const fmtDayMonth = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'short'
});

const fmtMonthYear = new Intl.DateTimeFormat('fr-FR', {
  month: 'long',
  year: 'numeric'
});

const fmtMonthShort = new Intl.DateTimeFormat('fr-FR', {
  month: 'short'
});

const fmtWeekdayShort = new Intl.DateTimeFormat('fr-FR', {
  weekday: 'short',
  day: 'numeric'
});

export function formatDateLong(iso) {
  return capitalize(fmtLong.format(parseISO(iso)));
}

export function formatDateMedium(iso) {
  return fmtMedium.format(parseISO(iso));
}

export function formatDayMonth(iso) {
  return fmtDayMonth.format(parseISO(iso));
}

export function formatDateShort(iso) {
  const { year, month, day } = splitISO(iso);
  return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
}

export function formatMonthYear(iso) {
  return capitalize(fmtMonthYear.format(parseISO(iso)));
}

export function formatMonthShort(iso) {
  return capitalize(fmtMonthShort.format(parseISO(iso)).replace('.', ''));
}

export function formatWeekdayDay(iso) {
  return capitalize(fmtWeekdayShort.format(parseISO(iso)).replace('.', ''));
}

export const WEEKDAY_NAMES_LONG = [
  'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'
];

export const WEEKDAY_NAMES_SHORT = [
  'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'
];

export const MONTH_NAMES_LONG = [
  'Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin',
  'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'
];

export const MONTH_NAMES_SHORT = [
  'Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin',
  'Juil', 'Août', 'Sep', 'Oct', 'Nov', 'Déc'
];

export function describeFrequency(rule) {
  const interval = Math.max(1, Number(rule.interval) || 1);
  switch (rule.frequency) {
    case 'daily':
      return interval === 1 ? 'Chaque jour' : `Tous les ${interval} jours`;
    case 'weekly': {
      const wdIdx = getWeekdayIndexMondayFirst(rule.startDate);
      const wdName = WEEKDAY_NAMES_LONG[wdIdx].toLowerCase();
      return interval === 1 ? `Chaque ${wdName}` : `Toutes les ${interval} sem. (${wdName})`;
    }
    case 'monthly': {
      const dom = rule.dayOfMonth !== undefined && rule.dayOfMonth !== null
        ? Number(rule.dayOfMonth)
        : splitISO(rule.startDate).day;
      const dayLabel = dom === 0 ? 'le dernier jour' : (dom === 1 ? 'le 1er' : `le ${dom}`);
      return interval === 1 ? `Mensuel (${dayLabel})` : `Tous les ${interval} mois (${dayLabel})`;
    }
    case 'yearly': {
      const { day, month } = splitISO(rule.startDate);
      const mName = MONTH_NAMES_LONG[month - 1].toLowerCase();
      const dLabel = day === 1 ? '1er' : String(day);
      return interval === 1 ? `Annuel (${dLabel} ${mName})` : `Tous les ${interval} ans (${dLabel} ${mName})`;
    }
    default:
      return 'Récurrent';
  }
}

/**
 * Équivalent mensuel moyen d'une règle récurrente (pour l'aperçu des charges fixes).
 */
export function monthlyEquivalent(rule) {
  const interval = Math.max(1, Number(rule.interval) || 1);
  const amt = roundCents(rule.baseAmount);
  switch (rule.frequency) {
    case 'daily':
      return roundCents((amt * 30.4375) / interval);
    case 'weekly':
      return roundCents((amt * 52.1429 / 12) / interval);
    case 'monthly':
      return roundCents(amt / interval);
    case 'yearly':
      return roundCents(amt / (12 * interval));
    default:
      return amt;
  }
}

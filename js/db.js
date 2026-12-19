import { DEFAULT_CATEGORIES, buildDemoState, createEmptyState } from './demo.js';
import { todayISO, roundCents, isValidISO, deepClone } from './utils.js';

const DB_NAME = 'MonBudgetDB';
const DB_VERSION = 1;
const STORE_NAME = 'app_state';
const STATE_KEY = 'primary';
const LS_FALLBACK_KEY = 'monbudget_state_v1';

function openIDB() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('IndexedDB non disponible'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Erreur ouverture IndexedDB'));
  });
}

async function readFromIDB() {
  const db = await openIDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(STATE_KEY);
    req.onsuccess = () => {
      db.close();
      resolve(req.result || null);
    };
    req.onerror = () => {
      db.close();
      reject(req.error);
    };
  });
}

async function writeToIDB(state) {
  const db = await openIDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    store.put(state, STATE_KEY);
    tx.oncomplete = () => {
      db.close();
      resolve(true);
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export function validateAndNormalizeState(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Fichier de données invalide.');
  }

  const base = createEmptyState();
  const categories = Array.isArray(raw.categories) && raw.categories.length > 0
    ? raw.categories.map((c) => ({
        id: String(c.id || ''),
        name: String(c.name || 'Sans nom').trim(),
        type: c.type === 'income' ? 'income' : 'expense',
        icon: String(c.icon || '📌'),
        color: String(c.color || '#64748b')
      })).filter((c) => c.id)
    : deepClone(DEFAULT_CATEGORIES);

  const recurringRules = Array.isArray(raw.recurringRules)
    ? raw.recurringRules.map((r) => ({
        id: String(r.id),
        type: r.type === 'income' ? 'income' : 'expense',
        title: String(r.title || 'Opération récurrente').trim(),
        baseAmount: Math.max(0, roundCents(r.baseAmount)),
        categoryId: String(r.categoryId || (r.type === 'income' ? 'cat_other_in' : 'cat_other_out')),
        frequency: ['daily', 'weekly', 'monthly', 'yearly'].includes(r.frequency) ? r.frequency : 'monthly',
        interval: Math.max(1, Math.floor(Number(r.interval) || 1)),
        dayOfMonth: r.dayOfMonth !== undefined && r.dayOfMonth !== null ? Number(r.dayOfMonth) : null,
        startDate: isValidISO(r.startDate) ? r.startDate : todayISO(),
        endDate: r.endDate && isValidISO(r.endDate) ? r.endDate : null,
        notes: String(r.notes || ''),
        createdAt: r.createdAt || new Date().toISOString()
      })).filter((r) => r.id)
    : [];

  const overrides = {};
  if (raw.overrides && typeof raw.overrides === 'object') {
    for (const [key, ov] of Object.entries(raw.overrides)) {
      if (!ov || typeof ov !== 'object' || !ov.ruleId || !isValidISO(ov.originalDate)) continue;
      const canonicalKey = `${ov.ruleId}:${ov.originalDate}`;
      overrides[canonicalKey] = {
        ruleId: String(ov.ruleId),
        originalDate: ov.originalDate,
        amount: ov.amount !== undefined && ov.amount !== null ? Math.max(0, roundCents(ov.amount)) : null,
        date: ov.date && isValidISO(ov.date) ? ov.date : ov.originalDate,
        title: ov.title !== undefined && ov.title !== null ? String(ov.title) : null,
        categoryId: ov.categoryId || null,
        notes: ov.notes !== undefined && ov.notes !== null ? String(ov.notes) : null,
        skipped: Boolean(ov.skipped),
        updatedAt: ov.updatedAt || new Date().toISOString()
      };
    }
  }

  const transactions = Array.isArray(raw.transactions)
    ? raw.transactions.map((t) => ({
        id: String(t.id),
        type: t.type === 'income' ? 'income' : 'expense',
        title: String(t.title || 'Opération').trim(),
        amount: Math.max(0, roundCents(t.amount)),
        date: isValidISO(t.date) ? t.date : todayISO(),
        categoryId: String(t.categoryId || (t.type === 'income' ? 'cat_other_in' : 'cat_other_out')),
        notes: String(t.notes || ''),
        createdAt: t.createdAt || new Date().toISOString()
      })).filter((t) => t.id)
    : [];

  const auditLog = Array.isArray(raw.auditLog) ? raw.auditLog.slice(0, 500) : [];

  return {
    version: 1,
    isDemo: Boolean(raw.isDemo),
    settings: {
      ...base.settings,
      ...(raw.settings || {}),
      initialBalance: roundCents(raw.settings?.initialBalance ?? 0),
      theme: raw.settings?.theme === 'dark' ? 'dark' : 'light'
    },
    categories,
    recurringRules,
    overrides,
    transactions,
    auditLog
  };
}

export async function loadState() {
  // 1. Essayer IndexedDB
  try {
    const idbData = await readFromIDB();
    if (idbData) {
      return validateAndNormalizeState(idbData);
    }
  } catch (err) {
    console.warn('Lecture IndexedDB indisponible, repli sur localStorage:', err);
  }

  // 2. Repli sur localStorage
  try {
    const rawLS = localStorage.getItem(LS_FALLBACK_KEY);
    if (rawLS) {
      const parsed = JSON.parse(rawLS);
      const normalized = validateAndNormalizeState(parsed);
      writeToIDB(normalized).catch(() => {});
      return normalized;
    }
  } catch (err) {
    console.warn('Lecture localStorage échouée:', err);
  }

  // 3. Première visite : initialiser avec le jeu de démonstration complet
  const demo = buildDemoState(todayISO());
  await saveState(demo);
  return demo;
}

export async function saveState(state) {
  try {
    localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(state));
  } catch (err) {
    console.warn('Quota ou accès localStorage limité:', err);
  }

  try {
    await writeToIDB(state);
  } catch (err) {
    console.warn('Sauvegarde IndexedDB échouée:', err);
  }
}

export function downloadBlob(content, filename, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportJSONBackup(state) {
  const payload = {
    ...state,
    exportedAt: new Date().toISOString(),
    app: 'MonBudget'
  };
  const json = JSON.stringify(payload, null, 2);
  downloadBlob(json, `monbudget-sauvegarde-${todayISO()}.json`, 'application/json;charset=utf-8');
}

function escapeCSVCell(val) {
  const str = String(val ?? '').replace(/"/g, '""');
  return `"${str}"`;
}

export function exportTransactionsCSV(items, categoryMap) {
  const headers = [
    'Date',
    'Type',
    'Nature',
    'Titre',
    'Catégorie',
    'Montant (€)',
    'Montant de base (€)',
    'Exception / Modifié',
    'Notes'
  ];

  const rows = items.map((item) => {
    const cat = categoryMap.get(item.categoryId);
    const signedAmt = item.type === 'income' ? item.amount : -item.amount;
    const amtStr = signedAmt.toFixed(2).replace('.', ',');
    const baseStr = (item.baseAmount ?? item.amount).toFixed(2).replace('.', ',');
    const natureLabel = item.kind === 'recurring' ? 'Récurrent' : 'Ponctuel (quotidien)';
    const typeLabel = item.type === 'income' ? 'Revenu' : 'Dépense';
    const excLabel = item.isSkipped
      ? 'Échéance ignorée'
      : (item.isOverridden ? 'Oui (exception)' : 'Non');

    return [
      item.date,
      typeLabel,
      natureLabel,
      item.title,
      cat ? cat.name : 'Non catégorisé',
      amtStr,
      baseStr,
      excLabel,
      item.notes || ''
    ].map(escapeCSVCell).join(';');
  });

  // BOM UTF-8 (\uFEFF) pour ouverture directe dans Excel avec accents préservés
  const csvContent = '\uFEFF' + [headers.map(escapeCSVCell).join(';'), ...rows].join('\r\n');
  downloadBlob(csvContent, `monbudget-historique-${todayISO()}.csv`, 'text/csv;charset=utf-8');
}

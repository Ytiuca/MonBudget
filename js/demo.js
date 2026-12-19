import { todayISO, splitISO, addDays, addMonths, deepClone } from './utils.js';

export const DEFAULT_CATEGORIES = [
  // Revenus
  { id: 'cat_salary', name: 'Salaire', type: 'income', icon: '💼', color: '#10b981' },
  { id: 'cat_freelance', name: 'Freelance & Missions', type: 'income', icon: '💻', color: '#06b6d4' },
  { id: 'cat_aid', name: 'Aides & Allocations', type: 'income', icon: '🏛️', color: '#3b82f6' },
  { id: 'cat_sales', name: 'Ventes & Remboursements', type: 'income', icon: '🤝', color: '#8b5cf6' },
  { id: 'cat_invest', name: 'Épargne & Dividendes', type: 'income', icon: '📈', color: '#14b8a6' },
  { id: 'cat_other_in', name: 'Autre revenu', type: 'income', icon: '✨', color: '#64748b' },

  // Dépenses
  { id: 'cat_housing', name: 'Logement & Loyer', type: 'expense', icon: '🏠', color: '#6366f1' },
  { id: 'cat_utilities', name: 'Énergie & Factures', type: 'expense', icon: '⚡', color: '#f59e0b' },
  { id: 'cat_subs', name: 'Abonnements & Télécom', type: 'expense', icon: '📱', color: '#8b5cf6' },
  { id: 'cat_groceries', name: 'Courses & Alimentation', type: 'expense', icon: '🛒', color: '#ef4444' },
  { id: 'cat_dining', name: 'Restaurants & Cafés', type: 'expense', icon: '🍽️', color: '#f97316' },
  { id: 'cat_transport', name: 'Transport & Mobilité', type: 'expense', icon: '🚆', color: '#0ea5e9' },
  { id: 'cat_leisure', name: 'Loisirs & Sorties', type: 'expense', icon: '🎬', color: '#ec4899' },
  { id: 'cat_health', name: 'Santé & Bien-être', type: 'expense', icon: '💊', color: '#14b8a6' },
  { id: 'cat_shopping', name: 'Achats & Équipement', type: 'expense', icon: '🛍️', color: '#a855f7' },
  { id: 'cat_insurance', name: 'Assurances & Impôts', type: 'expense', icon: '🛡️', color: '#475569' },
  { id: 'cat_other_out', name: 'Autre dépense', type: 'expense', icon: '📦', color: '#94a3b8' }
];

export function createEmptyState() {
  return {
    version: 1,
    isDemo: false,
    settings: {
      currency: 'EUR',
      initialBalance: 0,
      theme: 'light'
    },
    categories: deepClone(DEFAULT_CATEGORIES),
    recurringRules: [],
    overrides: {},
    transactions: [],
    auditLog: []
  };
}

export function buildDemoState(anchorISO = todayISO()) {
  const { year, month } = splitISO(anchorISO);
  const currentMonthStart = `${year}-${String(month).padStart(2, '0')}-01`;
  const startHistoryMonth = addMonths(currentMonthStart, -6, 1);
  const histSplit = splitISO(startHistoryMonth);
  const histPrefix = `${histSplit.year}-${String(histSplit.month).padStart(2, '0')}`;
  const currPrefix = `${year}-${String(month).padStart(2, '0')}`;

  const salaryOccurrenceCurrentMonth = `${currPrefix}-05`;

  const recurringRules = [
    {
      id: 'rec_demo_salary',
      type: 'income',
      title: 'Salaire de base',
      baseAmount: 1000,
      categoryId: 'cat_salary',
      frequency: 'monthly',
      interval: 1,
      dayOfMonth: 5,
      startDate: `${histPrefix}-05`,
      endDate: null,
      notes: 'Virement mensuel employeur',
      createdAt: `${histPrefix}-01T09:00:00Z`
    },
    {
      id: 'rec_demo_aid',
      type: 'income',
      title: 'Prime d’activité / APL',
      baseAmount: 180,
      categoryId: 'cat_aid',
      frequency: 'monthly',
      interval: 1,
      dayOfMonth: 6,
      startDate: `${histPrefix}-06`,
      endDate: null,
      notes: 'Versement mensuel CAF',
      createdAt: `${histPrefix}-01T09:05:00Z`
    },
    {
      id: 'rec_demo_rent',
      type: 'expense',
      title: 'Loyer & Charges',
      baseAmount: 480,
      categoryId: 'cat_housing',
      frequency: 'monthly',
      interval: 1,
      dayOfMonth: 5,
      startDate: `${histPrefix}-05`,
      endDate: null,
      notes: 'Prélèvement automatique appartement',
      createdAt: `${histPrefix}-01T09:10:00Z`
    },
    {
      id: 'rec_demo_elec',
      type: 'expense',
      title: 'Électricité & Gaz',
      baseAmount: 64,
      categoryId: 'cat_utilities',
      frequency: 'monthly',
      interval: 1,
      dayOfMonth: 10,
      startDate: `${histPrefix}-10`,
      endDate: null,
      notes: 'Mensualité énergie',
      createdAt: `${histPrefix}-01T09:12:00Z`
    },
    {
      id: 'rec_demo_telecom',
      type: 'expense',
      title: 'Fibre Internet & Forfait Mobile',
      baseAmount: 34.99,
      categoryId: 'cat_subs',
      frequency: 'monthly',
      interval: 1,
      dayOfMonth: 12,
      startDate: `${histPrefix}-12`,
      endDate: null,
      notes: 'Box + forfait 5G',
      createdAt: `${histPrefix}-01T09:15:00Z`
    },
    {
      id: 'rec_demo_streaming',
      type: 'expense',
      title: 'Netflix & Musique',
      baseAmount: 15.99,
      categoryId: 'cat_subs',
      frequency: 'monthly',
      interval: 1,
      dayOfMonth: 16,
      startDate: `${histPrefix}-16`,
      endDate: null,
      notes: 'Abonnements multimédia',
      createdAt: `${histPrefix}-01T09:18:00Z`
    },
    {
      id: 'rec_demo_gym',
      type: 'expense',
      title: 'Salle de sport',
      baseAmount: 24.90,
      categoryId: 'cat_health',
      frequency: 'monthly',
      interval: 1,
      dayOfMonth: 22,
      startDate: `${histPrefix}-22`,
      endDate: null,
      notes: 'Abonnement mensuel fitness',
      createdAt: `${histPrefix}-01T09:20:00Z`
    }
  ];

  // Exemple concret demandé : salaire récurrent de 1000 €, modifié exceptionnellement à 1200 € ce mois-ci !
  const overrides = {
    [`rec_demo_salary:${salaryOccurrenceCurrentMonth}`]: {
      ruleId: 'rec_demo_salary',
      originalDate: salaryOccurrenceCurrentMonth,
      amount: 1200,
      date: salaryOccurrenceCurrentMonth,
      title: 'Salaire de base (avec prime)',
      categoryId: 'cat_salary',
      notes: 'Mois exceptionnel à 1 200 € (+200 € de prime) sans modifier le 1 000 € récurrent',
      skipped: false,
      updatedAt: new Date().toISOString()
    }
  };

  // Dépenses du quotidien & revenus ponctuels répartis sur aujourd'hui, la semaine et les mois précédents
  const transactions = [
    {
      id: 'tx_demo_today_1',
      type: 'expense',
      title: 'Boulangerie & Café',
      amount: 6.40,
      date: anchorISO,
      categoryId: 'cat_dining',
      notes: 'Petit-déjeuner et baguette'
    },
    {
      id: 'tx_demo_today_2',
      type: 'expense',
      title: 'Courses Supermarché',
      amount: 47.80,
      date: anchorISO,
      categoryId: 'cat_groceries',
      notes: 'Courses alimentaires de la semaine'
    },
    {
      id: 'tx_demo_w1',
      type: 'expense',
      title: 'Déjeuner entre collègues',
      amount: 15.90,
      date: addDays(anchorISO, -1),
      categoryId: 'cat_dining',
      notes: 'Menu brasserie'
    },
    {
      id: 'tx_demo_w2',
      type: 'expense',
      title: 'Carburant / Transport',
      amount: 38.50,
      date: addDays(anchorISO, -2),
      categoryId: 'cat_transport',
      notes: 'Plein partiel / déplacements'
    },
    {
      id: 'tx_demo_w3',
      type: 'income',
      title: 'Vente Vinted',
      amount: 45.00,
      date: addDays(anchorISO, -3),
      categoryId: 'cat_sales',
      notes: 'Vente veste d’hiver'
    },
    {
      id: 'tx_demo_w4',
      type: 'expense',
      title: 'Pharmacie',
      amount: 12.30,
      date: addDays(anchorISO, -4),
      categoryId: 'cat_health',
      notes: 'Parapharmacie'
    },
    {
      id: 'tx_demo_m1',
      type: 'expense',
      title: 'Courses marché & primeur',
      amount: 34.20,
      date: addDays(anchorISO, -8),
      categoryId: 'cat_groceries',
      notes: 'Fruits, légumes, fromage'
    },
    {
      id: 'tx_demo_m2',
      type: 'expense',
      title: 'Cinéma & Pop-corn',
      amount: 18.50,
      date: addDays(anchorISO, -10),
      categoryId: 'cat_leisure',
      notes: 'Sortie du week-end'
    },
    {
      id: 'tx_demo_m3',
      type: 'expense',
      title: 'Courses Hypermarché',
      amount: 68.90,
      date: addDays(anchorISO, -14),
      categoryId: 'cat_groceries',
      notes: 'Courses familiales'
    }
  ];

  // Ajout d'historique réaliste sur les 5 mois précédents pour des graphiques annuels riches
  const monthlySamplePatterns = [
    { offset: -1, groceries1: 72.40, groceries2: 64.10, leisure: 32.00, dining: 28.50, extraIncome: 190.00, extraTitle: 'Mission freelance ponctuelle' },
    { offset: -2, groceries1: 68.00, groceries2: 59.80, leisure: 24.00, dining: 41.00, extraIncome: 0, extraTitle: '' },
    { offset: -3, groceries1: 75.20, groceries2: 71.30, leisure: 49.90, dining: 22.00, extraIncome: 65.00, extraTitle: 'Vente Leboncoin' },
    { offset: -4, groceries1: 63.50, groceries2: 58.40, leisure: 19.00, dining: 35.00, extraIncome: 0, extraTitle: '' },
    { offset: -5, groceries1: 70.10, groceries2: 66.20, leisure: 29.00, dining: 31.50, extraIncome: 120.00, extraTitle: 'Prime parrainage & remboursement' }
  ];

  monthlySamplePatterns.forEach((pat, idx) => {
    const baseMonth = addMonths(currentMonthStart, pat.offset, 1);
    const ms = splitISO(baseMonth);
    const mp = `${ms.year}-${String(ms.month).padStart(2, '0')}`;

    transactions.push(
      {
        id: `tx_demo_hist_g1_${idx}`,
        type: 'expense',
        title: 'Courses alimentaires',
        amount: pat.groceries1,
        date: `${mp}-08`,
        categoryId: 'cat_groceries',
        notes: 'Supermarché'
      },
      {
        id: `tx_demo_hist_g2_${idx}`,
        type: 'expense',
        title: 'Courses & Marché',
        amount: pat.groceries2,
        date: `${mp}-20`,
        categoryId: 'cat_groceries',
        notes: 'Produits frais'
      },
      {
        id: `tx_demo_hist_l_${idx}`,
        type: 'expense',
        title: 'Sortie & Loisirs',
        amount: pat.leisure,
        date: `${mp}-14`,
        categoryId: 'cat_leisure',
        notes: 'Sortie week-end'
      },
      {
        id: `tx_demo_hist_d_${idx}`,
        type: 'expense',
        title: 'Restaurant',
        amount: pat.dining,
        date: `${mp}-25`,
        categoryId: 'cat_dining',
        notes: 'Dîner extérieur'
      }
    );

    if (pat.extraIncome > 0) {
      transactions.push({
        id: `tx_demo_hist_in_${idx}`,
        type: 'income',
        title: pat.extraTitle,
        amount: pat.extraIncome,
        date: `${mp}-18`,
        categoryId: 'cat_freelance',
        notes: 'Revenu ponctuel hors salaire'
      });
    }
  });

  return {
    version: 1,
    isDemo: true,
    settings: {
      currency: 'EUR',
      initialBalance: 850,
      theme: 'light'
    },
    categories: deepClone(DEFAULT_CATEGORIES),
    recurringRules,
    overrides,
    transactions,
    auditLog: [
      {
        id: 'log_demo_1',
        timestamp: new Date().toISOString(),
        action: 'Exception mensuelle créée',
        details: `Salaire de base modifié à 1 200,00 € pour l'échéance du ${salaryOccurrenceCurrentMonth} (base conservée à 1 000,00 €).`
      }
    ]
  };
}

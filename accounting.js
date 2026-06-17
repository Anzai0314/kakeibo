// ============================================================
// 複式簿記エンジン
// ============================================================

const ACCOUNT_TYPES = {
  ASSET: "asset",
  LIABILITY: "liability",
  EQUITY: "equity",
  REVENUE: "revenue",
  EXPENSE: "expense"
};

// 増加時にdebit(借方)が増える種類かどうか
function isDebitNormal(type) {
  return type === ACCOUNT_TYPES.ASSET || type === ACCOUNT_TYPES.EXPENSE;
}

// 既定の勘定科目(初期テンプレ)。ユーザー追加分はFirestoreの accounts コレクションに追記される。
const DEFAULT_ACCOUNTS = [
  { id: "cash", name: "現金", type: ACCOUNT_TYPES.ASSET, system: true, icon: "ti-cash", isPaymentMethod: true },
  { id: "sales", name: "売上", type: ACCOUNT_TYPES.REVENUE, system: true, icon: "ti-receipt" },
  { id: "drawing", name: "事業主貸", type: ACCOUNT_TYPES.ASSET, system: true, icon: "ti-arrow-up-right" },
  { id: "owner_loan", name: "事業主借", type: ACCOUNT_TYPES.LIABILITY, system: true, icon: "ti-arrow-down-left" },
  { id: "capital", name: "元入金", type: ACCOUNT_TYPES.EQUITY, system: true, icon: "ti-building-bank" },
  { id: "travel", name: "旅費交通費", type: ACCOUNT_TYPES.EXPENSE, system: false, icon: "ti-gas-station" },
  { id: "vehicle", name: "車両費", type: ACCOUNT_TYPES.EXPENSE, system: false, icon: "ti-tool" },
  { id: "communication", name: "通信費", type: ACCOUNT_TYPES.EXPENSE, system: false, icon: "ti-phone" },
  { id: "supplies", name: "消耗品費", type: ACCOUNT_TYPES.EXPENSE, system: false, icon: "ti-box" },
  { id: "insurance", name: "保険料", type: ACCOUNT_TYPES.EXPENSE, system: false, icon: "ti-shield" },
  { id: "misc", name: "雑費", type: ACCOUNT_TYPES.EXPENSE, system: false, icon: "ti-dots" }
];

// 銀行口座・クレジットカードは accounts コレクションに type:asset/liability, isBank/isCreditCard で動的追加される

function generateId(prefix) {
  return prefix + "_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
}

// ---- 仕訳生成 ----

// 売上記録: [支払方法資産] debit / 売上 credit
function buildSalesEntry({ date, amount, paymentAccountId, memo }) {
  return {
    id: generateId("je"),
    date,
    memo: memo || "売上",
    sourceType: "sales",
    lines: [
      { accountId: paymentAccountId, side: "debit", amount },
      { accountId: "sales", side: "credit", amount }
    ],
    createdAt: Date.now()
  };
}

// 経費記録: [費用科目] debit / [支払方法] credit
function buildExpenseEntry({ date, amount, expenseAccountId, paymentAccountId, memo }) {
  return {
    id: generateId("je"),
    date,
    memo: memo || "",
    sourceType: "expense",
    lines: [
      { accountId: expenseAccountId, side: "debit", amount },
      { accountId: paymentAccountId, side: "credit", amount }
    ],
    createdAt: Date.now()
  };
}

// クレジットカード請求支払: クレジットカード未払金 debit / 銀行 credit
function buildCardPaymentEntry({ date, amount, cardAccountId, bankAccountId, memo }) {
  return {
    id: generateId("je"),
    date,
    memo: memo || "カード請求支払",
    sourceType: "card_payment",
    lines: [
      { accountId: cardAccountId, side: "debit", amount },
      { accountId: bankAccountId, side: "credit", amount }
    ],
    createdAt: Date.now()
  };
}

// 口座間振替: [To] debit / [From] credit
function buildTransferEntry({ date, amount, fromAccountId, toAccountId, memo }) {
  return {
    id: generateId("je"),
    date,
    memo: memo || "口座間振替",
    sourceType: "transfer",
    lines: [
      { accountId: toAccountId, side: "debit", amount },
      { accountId: fromAccountId, side: "credit", amount }
    ],
    createdAt: Date.now()
  };
}

// ---- 集計ロジック ----

// 科目ごとの残高を計算(全期間 or 期間指定)
function calcAccountBalances(entries, accountsById, opts = {}) {
  const balances = {};
  for (const id in accountsById) balances[id] = 0;

  for (const entry of entries) {
    if (opts.from && entry.date < opts.from) continue;
    if (opts.to && entry.date > opts.to) continue;
    for (const line of entry.lines) {
      const acc = accountsById[line.accountId];
      if (!acc) continue;
      const normal = isDebitNormal(acc.type); // true: debitで増加する科目
      const delta = line.side === "debit" ? line.amount : -line.amount;
      balances[line.accountId] = (balances[line.accountId] || 0) + (normal ? delta : -delta);
    }
  }
  return balances;
}

// 元帳: 指定科目の全取引明細+残高推移
function buildLedger(entries, accountId, accountsById) {
  const acc = accountsById[accountId];
  const normal = isDebitNormal(acc.type);
  let running = 0;
  const rows = [];
  const sorted = [...entries].filter(e => e.lines.some(l => l.accountId === accountId))
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);

  for (const entry of sorted) {
    const line = entry.lines.find(l => l.accountId === accountId);
    const counterpart = entry.lines.find(l => l.accountId !== accountId);
    const delta = line.side === "debit" ? line.amount : -line.amount;
    running += normal ? delta : -delta;
    rows.push({
      date: entry.date,
      memo: entry.memo,
      counterpartName: counterpart ? (accountsById[counterpart.accountId]?.name || "") : "",
      debit: line.side === "debit" ? line.amount : null,
      credit: line.side === "credit" ? line.amount : null,
      balance: running
    });
  }
  return rows;
}

// 損益計算書
function buildPL(entries, accountsById, opts = {}) {
  const balances = calcAccountBalances(entries, accountsById, opts);
  const revenues = [];
  const expenses = [];
  let totalRevenue = 0, totalExpense = 0;
  for (const id in accountsById) {
    const acc = accountsById[id];
    const bal = balances[id] || 0;
    if (acc.type === ACCOUNT_TYPES.REVENUE && bal !== 0) {
      revenues.push({ id, name: acc.name, amount: bal });
      totalRevenue += bal;
    }
    if (acc.type === ACCOUNT_TYPES.EXPENSE && bal !== 0) {
      expenses.push({ id, name: acc.name, amount: bal });
      totalExpense += bal;
    }
  }
  return {
    revenues, expenses, totalRevenue, totalExpense,
    netIncome: totalRevenue - totalExpense
  };
}

// 貸借対照表
function buildBS(entries, accountsById, opts = {}) {
  const balances = calcAccountBalances(entries, accountsById, opts);
  const pl = buildPL(entries, accountsById, opts);
  const assets = [];
  const liabilities = [];
  let totalAssets = 0, totalLiabilities = 0;
  for (const id in accountsById) {
    const acc = accountsById[id];
    const bal = balances[id] || 0;
    if (acc.type === ACCOUNT_TYPES.ASSET && id !== "drawing" && bal !== 0) {
      assets.push({ id, name: acc.name, amount: bal });
      totalAssets += bal;
    }
    if (acc.type === ACCOUNT_TYPES.LIABILITY && id !== "owner_loan" && bal !== 0) {
      liabilities.push({ id, name: acc.name, amount: bal });
      totalLiabilities += bal;
    }
  }
  const drawing = balances["drawing"] || 0;
  const ownerLoan = balances["owner_loan"] || 0;
  const capital = balances["capital"] || 0;
  if (drawing !== 0) assets.push({ id: "drawing", name: "事業主貸", amount: drawing });
  if (ownerLoan !== 0) liabilities.push({ id: "owner_loan", name: "事業主借", amount: ownerLoan });
  totalAssets += drawing;
  totalLiabilities += ownerLoan;

  const equity = capital + pl.netIncome - drawing + ownerLoan;
  return {
    assets, liabilities, totalAssets, totalLiabilities,
    capital, netIncome: pl.netIncome, drawing, ownerLoan,
    totalEquity: equity,
    balanced: Math.abs(totalAssets - (totalLiabilities + equity)) < 1
  };
}

// 仕訳帳全体の検算(借方合計=貸方合計)
function validateEntry(entry) {
  let d = 0, c = 0;
  for (const l of entry.lines) {
    if (l.side === "debit") d += l.amount; else c += l.amount;
  }
  return Math.abs(d - c) < 0.01;
}

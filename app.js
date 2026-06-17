// ============================================================
// アプリケーション状態管理
// ============================================================

const state = {
  ready: false,
  accounts: [],            // 勘定科目マスタ(資産口座含む)
  entries: [],             // 仕訳帳
  currentTab: "home",      // home | journal | analysis | tax
  modal: null,             // 現在表示中のモーダル名
};

function accountsById() {
  const map = {};
  for (const a of state.accounts) map[a.id] = a;
  return map;
}

function paymentAccounts() {
  // 資産(現金・銀行)+負債(クレジットカード)のうち支払方法として使えるもの
  return state.accounts.filter(a =>
    (a.type === ACCOUNT_TYPES.ASSET && a.id !== "drawing") ||
    (a.type === ACCOUNT_TYPES.LIABILITY && a.id !== "owner_loan")
  );
}

function expenseAccounts() {
  return state.accounts.filter(a => a.type === ACCOUNT_TYPES.EXPENSE);
}

function fmtYen(n) {
  const v = Math.round(n || 0);
  return (v < 0 ? "-¥" : "¥") + Math.abs(v).toLocaleString("ja-JP");
}

function fmtDate(d) {
  const dt = typeof d === "string" ? new Date(d) : d;
  return `${dt.getMonth() + 1}/${dt.getDate()}`;
}

function todayStr() {
  const d = new Date();
  const tz = d.getTimezoneOffset() * 60000;
  return new Date(d - tz).toISOString().slice(0, 10);
}

function thisMonthRange() {
  const now = new Date();
  const from = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
  const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const to = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
  return { from, to };
}

function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => el.classList.remove("show"), 1800);
}

// ============================================================
// Firestore 連携
// ============================================================

const ACCOUNTS_COL = "kakeibo_accounts";
const ENTRIES_COL = "kakeibo_entries";

async function initAccountsIfNeeded() {
  const snap = await db.collection(ACCOUNTS_COL).limit(1).get();
  if (snap.empty) {
    const batch = db.batch();
    for (const acc of DEFAULT_ACCOUNTS) {
      batch.set(db.collection(ACCOUNTS_COL).doc(acc.id), acc);
    }
    await batch.commit();
  }
}

function listenAccounts() {
  db.collection(ACCOUNTS_COL).onSnapshot(snap => {
    state.accounts = snap.docs.map(d => d.data());
    render();
  }, err => console.error("accounts listen error", err));
}

function listenEntries() {
  db.collection(ENTRIES_COL).orderBy("date", "desc").onSnapshot(snap => {
    state.entries = snap.docs.map(d => d.data());
    state.ready = true;
    render();
  }, err => {
    console.error("entries listen error", err);
    state.ready = true;
    render();
  });
}

async function saveEntry(entry) {
  if (!validateEntry(entry)) {
    showToast("仕訳の借方・貸方が一致しません");
    return false;
  }
  await db.collection(ENTRIES_COL).doc(entry.id).set(entry);
  return true;
}

async function deleteEntry(id) {
  await db.collection(ENTRIES_COL).doc(id).delete();
}

async function addAccount(acc) {
  await db.collection(ACCOUNTS_COL).doc(acc.id).set(acc);
}

// ============================================================
// 初期化
// ============================================================

async function bootstrap() {
  render(); // ローディング表示
  try {
    await initAccountsIfNeeded();
  } catch (e) {
    console.error("init accounts failed", e);
  }
  listenAccounts();
  listenEntries();
}

document.addEventListener("DOMContentLoaded", bootstrap);

// ============================================================
// メインレンダリング
// ============================================================

function render() {
  const root = document.getElementById("root");
  if (!state.ready) {
    root.innerHTML = `<div class="loading-spin"></div>`;
    return;
  }
  let screenHtml = "";
  if (state.currentTab === "home") screenHtml = renderHome();
  else if (state.currentTab === "journal") screenHtml = renderJournalTab();
  else if (state.currentTab === "analysis") screenHtml = renderAnalysisTab();
  else if (state.currentTab === "tax") screenHtml = renderTaxTab();

  root.innerHTML = `
    ${screenHtml}
    ${renderTabbar()}
    ${state.modal ? renderModal() : ""}
  `;
  afterRenderHooks();
}

function renderTabbar() {
  const tabs = [
    { id: "home", label: "ホーム", icon: "ti-home" },
    { id: "journal", label: "仕訳帳", icon: "ti-book" },
    { id: "analysis", label: "分析", icon: "ti-chart-bar" },
    { id: "tax", label: "申告書類", icon: "ti-file-text" }
  ];
  return `<div class="tabbar">
    ${tabs.map(t => `
      <button class="tab-item ${state.currentTab === t.id ? "active" : ""}" onclick="setTab('${t.id}')">
        <i class="ti ${t.icon}" aria-hidden="true"></i>${t.label}
      </button>
    `).join("")}
  </div>`;
}

function setTab(tab) {
  state.currentTab = tab;
  render();
}

function openModal(name, payload) {
  state.modal = { name, payload: payload || {} };
  render();
}

function closeModal() {
  state.modal = null;
  render();
}

// ============================================================
// ミル(キャラクター)のセリフ
// ============================================================

const MIL_LINES = [
  "今日も安全運転でいこう!",
  "売上の記録、忘れずにね",
  "コツコツ記録が一番だよ",
  "今日もお疲れさま!",
  "経費の入れ忘れない?",
  "65万円控除、目指していこう",
  "水分補給も忘れずにね"
];

function milLineForToday() {
  const idx = new Date().getDate() % MIL_LINES.length;
  return MIL_LINES[idx];
}

// ============================================================
// ホーム画面
// ============================================================

function renderHome() {
  const accMap = accountsById();
  const { from, to } = thisMonthRange();
  const pl = buildPL(state.entries, accMap, { from, to });
  const netIncome = pl.netIncome;
  const deductionTarget = 650000;
  const progress = Math.max(0, Math.min(100, Math.round((netIncome / deductionTarget) * 100)));

  const recent = state.entries.slice(0, 6);

  return `
  <div class="topbar">
    <h1>配達かけいぼ</h1>
    <button class="icon-btn" onclick="openModal('settings')" aria-label="設定"><i class="ti ti-settings" aria-hidden="true"></i></button>
  </div>
  <div class="screen">
    <div class="mil-bar">
      <div class="mil-avatar"><i class="ti ti-paw" aria-hidden="true"></i></div>
      <div class="mil-text"><b>ミル</b><span>${milLineForToday()}</span></div>
    </div>

    <div class="grid2">
      <div class="stat-card">
        <p class="stat-label">今月の純利益</p>
        <p class="stat-value">${fmtYen(netIncome)}</p>
      </div>
      <div class="stat-card">
        <p class="stat-label">青色65万控除まで</p>
        <p class="stat-value">${progress}%</p>
      </div>
    </div>

    <div class="fab-row">
      <button class="btn fab" onclick="openModal('addSales')">
        <i class="ti ti-cash-banknote" style="color:var(--income)" aria-hidden="true"></i>売上を記録
      </button>
      <button class="btn fab" onclick="openModal('addExpense')">
        <i class="ti ti-receipt-2" style="color:var(--expense)" aria-hidden="true"></i>経費を記録
      </button>
    </div>

    <p class="section-label">最近の記録</p>
    ${recent.length === 0 ? renderEmptyState("まだ記録がありません", "ti-receipt") : `
      <div class="card" style="padding:4px 16px;">
        ${recent.map(e => renderEntryListItem(e, accMap)).join("")}
      </div>
    `}
  </div>
  `;
}

function renderEmptyState(text, icon) {
  return `<div class="empty-state"><i class="ti ${icon}" aria-hidden="true"></i>${text}</div>`;
}

function renderEntryListItem(entry, accMap) {
  const isSales = entry.sourceType === "sales";
  const mainLine = entry.lines.find(l =>
    (isSales && l.accountId === "sales") || (!isSales && accMap[l.accountId] && accMap[l.accountId].type === ACCOUNT_TYPES.EXPENSE)
  ) || entry.lines[0];
  const otherLine = entry.lines.find(l => l !== mainLine) || entry.lines[1];
  const amount = mainLine.amount;
  const title = isSales ? (entry.memo || "売上") : (accMap[mainLine.accountId]?.name || entry.memo || "経費");
  const sub = `${fmtDate(entry.date)}・${accMap[otherLine.accountId]?.name || ""}`;
  const icon = isSales ? "ti-bike" : (accMap[mainLine.accountId]?.icon || "ti-receipt-2");

  return `
  <div class="list-item" onclick="openModal('entryDetail', {id:'${entry.id}'})">
    <div class="list-icon ${isSales ? "income" : "expense"}"><i class="ti ${icon}" aria-hidden="true"></i></div>
    <div class="list-main">
      <p class="list-title">${escapeHtml(title)}</p>
      <p class="list-sub">${sub}</p>
    </div>
    <span class="list-amount ${isSales ? "income" : "expense"}">${isSales ? "+" : "-"}${fmtYen(amount)}</span>
  </div>`;
}

function escapeHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"}[c]));
}

// ============================================================
// モーダル: ルーター
// ============================================================

function renderModal() {
  const name = state.modal.name;
  if (name === "addSales") return renderAddSalesModal();
  if (name === "addExpense") return renderAddExpenseModal();
  if (name === "entryDetail") return renderEntryDetailModal();
  if (name === "settings") return renderSettingsModal();
  if (name === "manageAccounts") return renderManageAccountsModal();
  if (name === "addAccount") return renderAddAccountModal();
  if (name === "cardPayment") return renderCardPaymentModal();
  if (name === "transfer") return renderTransferModal();
  if (name === "capitalSetup") return renderCapitalSetupModal();
  if (name === "ledgerDetail") return renderLedgerDetailModal();
  if (name === "docPreview") return renderDocPreviewModal();
  return "";
}

function modalWrap(innerHtml, opts = {}) {
  return `
  <div class="modal-overlay" onclick="if(event.target===this) closeModal()">
    <div class="modal-sheet ${opts.center ? "center" : ""}" onclick="event.stopPropagation()">
      <div class="modal-handle"></div>
      ${innerHtml}
    </div>
  </div>`;
}

// ============================================================
// 売上記録モーダル
// ============================================================

function renderAddSalesModal() {
  const accounts = paymentAccounts();
  const selected = window._salesPayment || "cash";

  return modalWrap(`
    <h2 style="font-size:17px; font-weight:500; margin:0 0 16px;">売上を記録</h2>
    <div class="field">
      <label>金額</label>
      <input type="number" id="sales-amount" inputmode="numeric" placeholder="0" autofocus>
    </div>
    <div class="field">
      <label>日付</label>
      <input type="date" id="sales-date" value="${todayStr()}">
    </div>
    <div class="field">
      <label>受け取り方法</label>
      <select id="sales-payment">
        ${accounts.map(a => `<option value="${a.id}" ${a.id === selected ? "selected" : ""}>${escapeHtml(a.name)}</option>`).join("")}
      </select>
    </div>
    <div class="field">
      <label>メモ(任意)</label>
      <input type="text" id="sales-memo" placeholder="例: 配達売上">
    </div>
    <button class="btn btn-primary btn-block" onclick="submitSales()">記録する</button>
  `);
}

async function submitSales() {
  const amount = Number(document.getElementById("sales-amount").value);
  const date = document.getElementById("sales-date").value;
  const paymentAccountId = document.getElementById("sales-payment").value;
  const memo = document.getElementById("sales-memo").value.trim();

  if (!amount || amount <= 0) { showToast("金額を入力してください"); return; }
  if (!date) { showToast("日付を入力してください"); return; }

  const entry = buildSalesEntry({ date, amount, paymentAccountId, memo });
  const ok = await saveEntry(entry);
  if (ok) {
    closeModal();
    showToast("売上を記録しました");
  }
}

// ============================================================
// 経費記録モーダル
// ============================================================

function renderAddExpenseModal() {
  const expAccounts = expenseAccounts();
  const payAccounts = paymentAccounts();
  const selectedCat = window._expenseCat || (expAccounts[0] && expAccounts[0].id);
  const selectedPay = window._expensePayment || "cash";

  return modalWrap(`
    <h2 style="font-size:17px; font-weight:500; margin:0 0 16px;">経費を記録</h2>
    <div class="field">
      <label>金額</label>
      <input type="number" id="expense-amount" inputmode="numeric" placeholder="0" autofocus>
    </div>
    <div class="field">
      <label>日付</label>
      <input type="date" id="expense-date" value="${todayStr()}">
    </div>
    <div class="field">
      <label>カテゴリ</label>
      <div class="cat-grid" id="expense-cat-grid">
        ${expAccounts.map(a => `
          <button type="button" class="cat-chip ${a.id === selectedCat ? "active" : ""}" data-cat="${a.id}" onclick="selectExpenseCat('${a.id}')">
            <i class="ti ${a.icon || "ti-receipt-2"}" aria-hidden="true"></i>${escapeHtml(a.name)}
          </button>
        `).join("")}
        <button type="button" class="cat-chip" onclick="openModal('addAccount', {type:'expense', returnTo:'addExpense'})">
          <i class="ti ti-plus" aria-hidden="true"></i>追加
        </button>
      </div>
    </div>
    <div class="field">
      <label>支払方法</label>
      <select id="expense-payment">
        ${payAccounts.map(a => `<option value="${a.id}" ${a.id === selectedPay ? "selected" : ""}>${escapeHtml(a.name)}</option>`).join("")}
      </select>
    </div>
    <div class="field">
      <label>メモ(任意)</label>
      <input type="text" id="expense-memo" placeholder="例: ガソリン代">
    </div>
    <button class="btn btn-primary btn-block" onclick="submitExpense()">記録する</button>
  `);
}

function selectExpenseCat(id) {
  window._expenseCat = id;
  document.querySelectorAll("#expense-cat-grid .cat-chip[data-cat]").forEach(el => {
    el.classList.toggle("active", el.dataset.cat === id);
  });
}

async function submitExpense() {
  const amount = Number(document.getElementById("expense-amount").value);
  const date = document.getElementById("expense-date").value;
  const expenseAccountId = window._expenseCat || expenseAccounts()[0]?.id;
  const paymentAccountId = document.getElementById("expense-payment").value;
  const memo = document.getElementById("expense-memo").value.trim();

  if (!amount || amount <= 0) { showToast("金額を入力してください"); return; }
  if (!date) { showToast("日付を入力してください"); return; }
  if (!expenseAccountId) { showToast("カテゴリを選択してください"); return; }

  const entry = buildExpenseEntry({ date, amount, expenseAccountId, paymentAccountId, memo });
  const ok = await saveEntry(entry);
  if (ok) {
    closeModal();
    showToast("経費を記録しました");
  }
}

// ============================================================
// 取引詳細モーダル(削除用)
// ============================================================

function renderEntryDetailModal() {
  const entry = state.entries.find(e => e.id === state.modal.payload.id);
  if (!entry) return modalWrap(`<p>取引が見つかりません</p>`);
  const accMap = accountsById();

  return modalWrap(`
    <h2 style="font-size:17px; font-weight:500; margin:0 0 4px;">${escapeHtml(entry.memo || "取引詳細")}</h2>
    <p style="font-size:13px; color:var(--text-2); margin:0 0 16px;">${entry.date}</p>
    <div class="card-flat" style="margin-bottom:16px;">
      ${entry.lines.map(l => `
        <div class="je-row ${l.side === "debit" ? "je-debit" : "je-credit"}">
          <span>${l.side === "credit" ? "　" : ""}${escapeHtml(accMap[l.accountId]?.name || l.accountId)}</span>
          <span>${fmtYen(l.amount)}</span>
        </div>
      `).join("")}
    </div>
    <button class="btn btn-block" style="color:var(--expense); border-color:var(--expense);" onclick="confirmDeleteEntry('${entry.id}')">
      <i class="ti ti-trash" aria-hidden="true"></i>この記録を削除
    </button>
  `);
}

async function confirmDeleteEntry(id) {
  await deleteEntry(id);
  closeModal();
  showToast("削除しました");
}

// ============================================================
// 設定モーダル
// ============================================================

function renderSettingsModal() {
  return modalWrap(`
    <h2 style="font-size:17px; font-weight:500; margin:0 0 16px;">設定</h2>
    <button class="btn btn-block" style="justify-content:flex-start; margin-bottom:8px;" onclick="openModal('manageAccounts')">
      <i class="ti ti-wallet" aria-hidden="true"></i>&nbsp;口座・カードの管理
    </button>
    <button class="btn btn-block" style="justify-content:flex-start; margin-bottom:8px;" onclick="openModal('cardPayment')">
      <i class="ti ti-credit-card" aria-hidden="true"></i>&nbsp;カード請求の支払いを記録
    </button>
    <button class="btn btn-block" style="justify-content:flex-start; margin-bottom:8px;" onclick="openModal('transfer')">
      <i class="ti ti-transfer" aria-hidden="true"></i>&nbsp;口座間の振替を記録
    </button>
    <button class="btn btn-block" style="justify-content:flex-start;" onclick="openModal('capitalSetup')">
      <i class="ti ti-building-bank" aria-hidden="true"></i>&nbsp;元入金・期首残高の登録
    </button>
  `);
}

function renderCapitalSetupModal() {
  const accounts = paymentAccounts();
  return modalWrap(`
    <h2 style="font-size:17px; font-weight:500; margin:0 0 8px;">元入金・期首残高の登録</h2>
    <p style="font-size:13px; color:var(--text-2); margin:0 0 16px;">事業を始めた時に用意した資金や、すでに口座にある残高を登録します。これにより貸借対照表の「資本」が正しく計算されます。</p>
    <div class="field">
      <label>口座</label>
      <select id="capital-account">${accounts.map(a => `<option value="${a.id}">${escapeHtml(a.name)}</option>`).join("")}</select>
    </div>
    <div class="field">
      <label>金額</label>
      <input type="number" id="capital-amount" inputmode="numeric" placeholder="0">
    </div>
    <div class="field">
      <label>日付</label>
      <input type="date" id="capital-date" value="${todayStr()}">
    </div>
    <button class="btn btn-primary btn-block" onclick="submitCapital()">登録する</button>
  `);
}

async function submitCapital() {
  const accountId = document.getElementById("capital-account").value;
  const amount = Number(document.getElementById("capital-amount").value);
  const date = document.getElementById("capital-date").value;
  if (!amount || amount <= 0) { showToast("金額を入力してください"); return; }

  const entry = {
    id: generateId("je"),
    date,
    memo: "元入金",
    sourceType: "capital",
    lines: [
      { accountId, side: "debit", amount },
      { accountId: "capital", side: "credit", amount }
    ],
    createdAt: Date.now()
  };
  const ok = await saveEntry(entry);
  if (ok) { closeModal(); showToast("登録しました"); }
}

// ============================================================
// 口座・カード管理モーダル
// ============================================================

function renderManageAccountsModal() {
  const banks = state.accounts.filter(a => a.isBank);
  const cards = state.accounts.filter(a => a.isCreditCard);
  const accMap = accountsById();
  const balances = calcAccountBalances(state.entries, accMap);

  return modalWrap(`
    <h2 style="font-size:17px; font-weight:500; margin:0 0 16px;">口座・カードの管理</h2>

    <p class="section-label" style="margin-top:0;">現金・銀行口座</p>
    <div class="card" style="padding:4px 16px;">
      ${renderAccountBalanceRow("cash", accMap, balances)}
      ${banks.map(a => renderAccountBalanceRow(a.id, accMap, balances)).join("")}
    </div>
    <button class="btn btn-block" style="margin:10px 0 20px;" onclick="openModal('addAccount', {type:'bank'})">
      <i class="ti ti-plus" aria-hidden="true"></i>銀行口座を追加
    </button>

    <p class="section-label" style="margin-top:0;">クレジットカード</p>
    ${cards.length === 0 ? renderEmptyState("カードが登録されていません", "ti-credit-card") : `
      <div class="card" style="padding:4px 16px;">
        ${cards.map(a => renderAccountBalanceRow(a.id, accMap, balances)).join("")}
      </div>
    `}
    <button class="btn btn-block" style="margin-top:10px;" onclick="openModal('addAccount', {type:'card'})">
      <i class="ti ti-plus" aria-hidden="true"></i>クレジットカードを追加
    </button>
  `);
}

function renderAccountBalanceRow(accountId, accMap, balances) {
  const acc = accMap[accountId];
  if (!acc) return "";
  const bal = balances[accountId] || 0;
  return `
  <div class="list-item">
    <div class="list-icon" style="background:var(--surface2); color:var(--text-2);"><i class="ti ${acc.icon || "ti-wallet"}" aria-hidden="true"></i></div>
    <div class="list-main"><p class="list-title">${escapeHtml(acc.name)}</p></div>
    <span class="list-amount">${fmtYen(bal)}</span>
  </div>`;
}

// ============================================================
// 口座/カテゴリ追加モーダル
// ============================================================

function renderAddAccountModal() {
  const type = state.modal.payload.type || "expense";
  const titleMap = { bank: "銀行口座を追加", card: "クレジットカードを追加", expense: "経費カテゴリを追加" };
  const iconMap = { bank: "ti-building-bank", card: "ti-credit-card", expense: "ti-receipt-2" };

  return modalWrap(`
    <h2 style="font-size:17px; font-weight:500; margin:0 0 16px;">${titleMap[type]}</h2>
    <div class="field">
      <label>名前</label>
      <input type="text" id="new-account-name" placeholder="${type === "bank" ? "例: ゆうちょ銀行" : type === "card" ? "例: 楽天カード" : "例: 工具費"}" autofocus>
    </div>
    <button class="btn btn-primary btn-block" onclick="submitNewAccount('${type}', '${iconMap[type]}')">追加する</button>
  `);
}

async function submitNewAccount(type, icon) {
  const name = document.getElementById("new-account-name").value.trim();
  if (!name) { showToast("名前を入力してください"); return; }

  const id = generateId(type);
  let acc;
  if (type === "bank") {
    acc = { id, name, type: ACCOUNT_TYPES.ASSET, system: false, icon, isBank: true, isPaymentMethod: true };
  } else if (type === "card") {
    acc = { id, name, type: ACCOUNT_TYPES.LIABILITY, system: false, icon, isCreditCard: true, isPaymentMethod: true };
  } else {
    acc = { id, name, type: ACCOUNT_TYPES.EXPENSE, system: false, icon };
  }
  await addAccount(acc);

  const returnTo = state.modal.payload.returnTo;
  if (returnTo === "addExpense") {
    window._expenseCat = id;
    openModal("addExpense");
  } else {
    closeModal();
  }
  showToast("追加しました");
}

// ============================================================
// カード請求支払モーダル
// ============================================================

function renderCardPaymentModal() {
  const cards = state.accounts.filter(a => a.isCreditCard);
  const banks = state.accounts.filter(a => a.id === "cash" || a.isBank);

  if (cards.length === 0) {
    return modalWrap(`${renderEmptyState("クレジットカードが登録されていません", "ti-credit-card")}
      <button class="btn btn-block" onclick="openModal('addAccount', {type:'card'})">カードを追加する</button>`);
  }

  return modalWrap(`
    <h2 style="font-size:17px; font-weight:500; margin:0 0 16px;">カード請求の支払い</h2>
    <div class="field">
      <label>カード</label>
      <select id="cardpay-card">${cards.map(a => `<option value="${a.id}">${escapeHtml(a.name)}</option>`).join("")}</select>
    </div>
    <div class="field">
      <label>支払元</label>
      <select id="cardpay-bank">${banks.map(a => `<option value="${a.id}">${escapeHtml(a.name)}</option>`).join("")}</select>
    </div>
    <div class="field">
      <label>金額</label>
      <input type="number" id="cardpay-amount" inputmode="numeric" placeholder="0">
    </div>
    <div class="field">
      <label>日付</label>
      <input type="date" id="cardpay-date" value="${todayStr()}">
    </div>
    <button class="btn btn-primary btn-block" onclick="submitCardPayment()">記録する</button>
  `);
}

async function submitCardPayment() {
  const cardAccountId = document.getElementById("cardpay-card").value;
  const bankAccountId = document.getElementById("cardpay-bank").value;
  const amount = Number(document.getElementById("cardpay-amount").value);
  const date = document.getElementById("cardpay-date").value;

  if (!amount || amount <= 0) { showToast("金額を入力してください"); return; }

  const entry = buildCardPaymentEntry({ date, amount, cardAccountId, bankAccountId });
  const ok = await saveEntry(entry);
  if (ok) { closeModal(); showToast("記録しました"); }
}

// ============================================================
// 口座間振替モーダル
// ============================================================

function renderTransferModal() {
  const accounts = paymentAccounts();
  return modalWrap(`
    <h2 style="font-size:17px; font-weight:500; margin:0 0 16px;">口座間の振替</h2>
    <div class="field">
      <label>振替元</label>
      <select id="transfer-from">${accounts.map(a => `<option value="${a.id}">${escapeHtml(a.name)}</option>`).join("")}</select>
    </div>
    <div class="field">
      <label>振替先</label>
      <select id="transfer-to">${accounts.map(a => `<option value="${a.id}">${escapeHtml(a.name)}</option>`).join("")}</select>
    </div>
    <div class="field">
      <label>金額</label>
      <input type="number" id="transfer-amount" inputmode="numeric" placeholder="0">
    </div>
    <div class="field">
      <label>日付</label>
      <input type="date" id="transfer-date" value="${todayStr()}">
    </div>
    <button class="btn btn-primary btn-block" onclick="submitTransfer()">記録する</button>
  `);
}

async function submitTransfer() {
  const fromAccountId = document.getElementById("transfer-from").value;
  const toAccountId = document.getElementById("transfer-to").value;
  const amount = Number(document.getElementById("transfer-amount").value);
  const date = document.getElementById("transfer-date").value;

  if (fromAccountId === toAccountId) { showToast("振替元と振替先が同じです"); return; }
  if (!amount || amount <= 0) { showToast("金額を入力してください"); return; }

  const entry = buildTransferEntry({ date, amount, fromAccountId, toAccountId });
  const ok = await saveEntry(entry);
  if (ok) { closeModal(); showToast("記録しました"); }
}

function afterRenderHooks() {
  if (state.currentTab === "analysis") {
    // canvas要素がDOMに反映された直後に描画
    setTimeout(drawAnalysisCharts, 0);
  }
}

// ============================================================
// 仕訳帳タブ
// ============================================================

function renderJournalTab() {
  const accMap = accountsById();
  const sorted = [...state.entries].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);

  // 日付ごとにグルーピング
  const groups = {};
  for (const e of sorted) {
    groups[e.date] = groups[e.date] || [];
    groups[e.date].push(e);
  }
  const dates = Object.keys(groups).sort((a, b) => b.localeCompare(a));

  return `
  <div class="topbar">
    <h1>仕訳帳</h1>
  </div>
  <div class="screen">
    <div class="card-flat" style="margin-bottom:14px;">
      <p style="margin:0; font-size:13px; color:var(--text-2);">元帳を見たい科目をタップ</p>
      <div class="cat-grid" style="margin-top:10px; grid-template-columns:repeat(3,1fr);">
        ${state.accounts.filter(a => a.id !== "capital").map(a => `
          <button class="cat-chip" onclick="openModal('ledgerDetail', {accountId:'${a.id}'})">
            <i class="ti ${a.icon || "ti-folder"}" aria-hidden="true"></i>${escapeHtml(a.name)}
          </button>
        `).join("")}
      </div>
    </div>

    <p class="section-label" style="margin-top:0;">全取引(${sorted.length}件)</p>
    ${sorted.length === 0 ? renderEmptyState("まだ記録がありません", "ti-book") : dates.map(date => `
      <p style="font-size:12px; color:var(--text-3); margin:14px 0 4px;">${date}</p>
      <div class="card" style="padding:4px 16px;">
        ${groups[date].map(e => renderEntryListItem(e, accMap)).join("")}
      </div>
    `).join("")}
  </div>
  `;
}

function renderLedgerDetailModal() {
  const accountId = state.modal.payload.accountId;
  const accMap = accountsById();
  const acc = accMap[accountId];
  if (!acc) return modalWrap(`<p>科目が見つかりません</p>`);

  const rows = buildLedger(state.entries, accountId, accMap);
  const lastBalance = rows.length ? rows[rows.length - 1].balance : 0;

  return modalWrap(`
    <h2 style="font-size:17px; font-weight:500; margin:0 0 4px;">${escapeHtml(acc.name)} 元帳</h2>
    <p style="font-size:13px; color:var(--text-2); margin:0 0 16px;">現在残高: ${fmtYen(lastBalance)}</p>
    ${rows.length === 0 ? renderEmptyState("取引がありません", "ti-list-details") : `
      <div style="overflow-x:auto;">
        <table class="ledger">
          <thead><tr><th>日付</th><th>相手科目</th><th>借方</th><th>貸方</th><th>残高</th></tr></thead>
          <tbody>
            ${rows.map(r => `
              <tr>
                <td>${fmtDate(r.date)}</td>
                <td>${escapeHtml(r.counterpartName)}</td>
                <td>${r.debit ? fmtYen(r.debit) : ""}</td>
                <td>${r.credit ? fmtYen(r.credit) : ""}</td>
                <td>${fmtYen(r.balance)}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    `}
  `, { center: true });
}

// ============================================================
// 分析タブ
// ============================================================

function renderAnalysisTab() {
  const accMap = accountsById();
  const { from, to } = thisMonthRange();
  const pl = buildPL(state.entries, accMap, { from, to });
  const ytdPl = buildPL(state.entries, accMap, { from: `${new Date().getFullYear()}-01-01`, to: `${new Date().getFullYear()}-12-31` });

  return `
  <div class="topbar"><h1>分析</h1></div>
  <div class="screen">
    <div class="grid2">
      <div class="stat-card">
        <p class="stat-label">今月の売上</p>
        <p class="stat-value" style="color:var(--income);">${fmtYen(pl.totalRevenue)}</p>
      </div>
      <div class="stat-card">
        <p class="stat-label">今月の経費</p>
        <p class="stat-value" style="color:var(--expense);">${fmtYen(pl.totalExpense)}</p>
      </div>
    </div>

    <p class="section-label">月別の収支(過去6ヶ月)</p>
    <div class="card">
      <canvas id="monthly-chart" height="180"></canvas>
    </div>

    <p class="section-label">今月の経費カテゴリ</p>
    ${pl.expenses.length === 0 ? renderEmptyState("経費の記録がありません", "ti-chart-pie") : `
      <div class="card">
        <canvas id="category-chart" height="200"></canvas>
      </div>
    `}

    <p class="section-label">年間累計(${new Date().getFullYear()}年)</p>
    <div class="card-flat">
      <div class="row-between" style="margin-bottom:8px;"><span style="color:var(--text-2); font-size:13px;">売上</span><span>${fmtYen(ytdPl.totalRevenue)}</span></div>
      <div class="row-between" style="margin-bottom:8px;"><span style="color:var(--text-2); font-size:13px;">経費</span><span>${fmtYen(ytdPl.totalExpense)}</span></div>
      <div class="row-between" style="font-weight:500; border-top:0.5px solid var(--border); padding-top:8px;"><span>純利益</span><span>${fmtYen(ytdPl.netIncome)}</span></div>
    </div>
  </div>
  `;
}

function drawAnalysisCharts() {
  const accMap = accountsById();

  // 月別収支(過去6ヶ月)
  const monthlyEl = document.getElementById("monthly-chart");
  if (monthlyEl) {
    const months = [];
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const y = d.getFullYear(), m = d.getMonth();
      const from = `${y}-${String(m + 1).padStart(2, "0")}-01`;
      const lastDay = new Date(y, m + 1, 0).getDate();
      const to = `${y}-${String(m + 1).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
      const pl = buildPL(state.entries, accMap, { from, to });
      months.push({ label: `${m + 1}月`, revenue: pl.totalRevenue, expense: pl.totalExpense });
    }
    if (window._monthlyChartInstance) window._monthlyChartInstance.destroy();
    window._monthlyChartInstance = new Chart(monthlyEl, {
      type: "bar",
      data: {
        labels: months.map(m => m.label),
        datasets: [
          { label: "売上", data: months.map(m => Math.round(m.revenue)), backgroundColor: "#5DCAA5" },
          { label: "経費", data: months.map(m => Math.round(m.expense)), backgroundColor: "#F0997B" }
        ]
      },
      options: {
        responsive: true,
        plugins: { legend: { position: "bottom", labels: { boxWidth: 12, font: { size: 12 } } } },
        scales: { y: { ticks: { font: { size: 11 } } }, x: { ticks: { font: { size: 11 } } } }
      }
    });
  }

  // カテゴリ別円グラフ(今月)
  const catEl = document.getElementById("category-chart");
  if (catEl) {
    const { from, to } = thisMonthRange();
    const pl = buildPL(state.entries, accMap, { from, to });
    if (window._categoryChartInstance) window._categoryChartInstance.destroy();
    const palette = ["#D85A30", "#1D9E75", "#378ADD", "#D4537E", "#BA7517", "#7F77DD", "#639922"];
    window._categoryChartInstance = new Chart(catEl, {
      type: "doughnut",
      data: {
        labels: pl.expenses.map(e => e.name),
        datasets: [{ data: pl.expenses.map(e => Math.round(e.amount)), backgroundColor: pl.expenses.map((_, i) => palette[i % palette.length]) }]
      },
      options: {
        responsive: true,
        plugins: { legend: { position: "bottom", labels: { boxWidth: 12, font: { size: 11 } } } }
      }
    });
  }
}

// ============================================================
// 申告書類タブ
// ============================================================

function renderTaxTab() {
  const now = new Date();
  const year = window._taxYear || now.getFullYear();

  return `
  <div class="topbar"><h1>申告書類</h1></div>
  <div class="screen">
    <div class="field" style="margin-bottom:16px;">
      <label>対象年度</label>
      <select id="tax-year-select" onchange="changeTaxYear(this.value)">
        ${[year, year - 1, year - 2].map(y => `<option value="${y}" ${y === year ? "selected" : ""}>${y}年</option>`).join("")}
      </select>
    </div>

    <div class="card" style="margin-bottom:10px;" onclick="openModal('docPreview', {doc:'journal', year:${year}})">
      <div class="row-between">
        <div class="row"><i class="ti ti-book" style="font-size:20px; color:var(--text-2);" aria-hidden="true"></i><span style="font-weight:500;">仕訳帳</span></div>
        <i class="ti ti-chevron-right" style="color:var(--text-3);" aria-hidden="true"></i>
      </div>
    </div>
    <div class="card" style="margin-bottom:10px;" onclick="openModal('docPreview', {doc:'ledger', year:${year}})">
      <div class="row-between">
        <div class="row"><i class="ti ti-list-details" style="font-size:20px; color:var(--text-2);" aria-hidden="true"></i><span style="font-weight:500;">総勘定元帳</span></div>
        <i class="ti ti-chevron-right" style="color:var(--text-3);" aria-hidden="true"></i>
      </div>
    </div>
    <div class="card" style="margin-bottom:10px;" onclick="openModal('docPreview', {doc:'pl', year:${year}})">
      <div class="row-between">
        <div class="row"><i class="ti ti-report-money" style="font-size:20px; color:var(--text-2);" aria-hidden="true"></i><span style="font-weight:500;">損益計算書</span></div>
        <i class="ti ti-chevron-right" style="color:var(--text-3);" aria-hidden="true"></i>
      </div>
    </div>
    <div class="card" style="margin-bottom:10px;" onclick="openModal('docPreview', {doc:'bs', year:${year}})">
      <div class="row-between">
        <div class="row"><i class="ti ti-scale" style="font-size:20px; color:var(--text-2);" aria-hidden="true"></i><span style="font-weight:500;">貸借対照表</span></div>
        <i class="ti ti-chevron-right" style="color:var(--text-3);" aria-hidden="true"></i>
      </div>
    </div>

    <p class="section-label">${year}年の概要</p>
    ${renderYearSummary(year)}
  </div>
  `;
}

function changeTaxYear(y) {
  window._taxYear = Number(y);
  render();
}

function renderYearSummary(year) {
  const accMap = accountsById();
  const pl = buildPL(state.entries, accMap, { from: `${year}-01-01`, to: `${year}-12-31` });
  return `
  <div class="card-flat">
    <div class="row-between" style="margin-bottom:8px;"><span style="color:var(--text-2); font-size:13px;">売上</span><span>${fmtYen(pl.totalRevenue)}</span></div>
    <div class="row-between" style="margin-bottom:8px;"><span style="color:var(--text-2); font-size:13px;">経費合計</span><span>${fmtYen(pl.totalExpense)}</span></div>
    <div class="row-between" style="font-weight:500; border-top:0.5px solid var(--border); padding-top:8px;"><span>差引金額</span><span>${fmtYen(pl.netIncome)}</span></div>
  </div>
  `;
}

// ============================================================
// 書類プレビュー(印刷/PDF出力)モーダル
// ============================================================

function renderDocPreviewModal() {
  const { doc, year } = state.modal.payload;
  const titleMap = { journal: "仕訳帳", ledger: "総勘定元帳", pl: "損益計算書", bs: "貸借対照表" };
  let bodyHtml = "";
  if (doc === "journal") bodyHtml = renderPrintJournal(year);
  else if (doc === "ledger") bodyHtml = renderPrintLedgerAll(year);
  else if (doc === "pl") bodyHtml = renderPrintPL(year);
  else if (doc === "bs") bodyHtml = renderPrintBS(year);

  return modalWrap(`
    <div class="row-between" style="margin-bottom:14px;">
      <h2 style="font-size:17px; font-weight:500; margin:0;">${titleMap[doc]}(${year}年)</h2>
      <button class="icon-btn" onclick="printDocument()" aria-label="印刷"><i class="ti ti-printer" aria-hidden="true"></i></button>
    </div>
    <div id="print-area">${bodyHtml}</div>
  `, { center: true });
}

function printDocument() {
  const content = document.getElementById("print-area").innerHTML;
  const win = window.open("", "_blank");
  win.document.write(`
    <html><head><title>印刷</title>
    <meta charset="UTF-8">
    <style>
      body{font-family:-apple-system,"Hiragino Sans",sans-serif; padding:24px; color:#1a1a1a;}
      table{width:100%; border-collapse:collapse; font-size:12px;}
      th,td{border-bottom:1px solid #ccc; padding:6px 4px; text-align:right;}
      th:first-child, td:first-child{text-align:left;}
      h2{font-size:16px;}
      h3{font-size:14px; margin-top:20px;}
      .total-row{font-weight:bold; border-top:2px solid #333;}
      .print-meta{font-size:12px; color:#666; margin-bottom:12px;}
    </style>
    </head><body>${content}</body></html>
  `);
  win.document.close();
  setTimeout(() => win.print(), 300);
}

function renderPrintJournal(year) {
  const accMap = accountsById();
  const entries = state.entries
    .filter(e => e.date >= `${year}-01-01` && e.date <= `${year}-12-31`)
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt);

  if (entries.length === 0) return renderEmptyState("この年度の記録がありません", "ti-book");

  let rows = "";
  let totalD = 0, totalC = 0;
  for (const e of entries) {
    for (const l of e.lines) {
      rows += `<tr>
        <td>${e.date}</td>
        <td>${escapeHtml(accMap[l.accountId]?.name || l.accountId)}</td>
        <td>${l.side === "debit" ? fmtYen(l.amount) : ""}</td>
        <td>${l.side === "credit" ? fmtYen(l.amount) : ""}</td>
        <td>${escapeHtml(e.memo || "")}</td>
      </tr>`;
      if (l.side === "debit") totalD += l.amount; else totalC += l.amount;
    }
  }
  return `
  <p class="print-meta">${year}年1月1日〜12月31日</p>
  <table>
    <thead><tr><th>日付</th><th>科目</th><th>借方</th><th>貸方</th><th>摘要</th></tr></thead>
    <tbody>${rows}</tbody>
    <tfoot><tr class="total-row"><td colspan="2">合計</td><td>${fmtYen(totalD)}</td><td>${fmtYen(totalC)}</td><td></td></tr></tfoot>
  </table>
  `;
}

function renderPrintLedgerAll(year) {
  const accMap = accountsById();
  const yearEntries = state.entries.filter(e => e.date >= `${year}-01-01` && e.date <= `${year}-12-31`);
  let html = `<p class="print-meta">${year}年1月1日〜12月31日</p>`;

  for (const acc of state.accounts) {
    if (acc.id === "capital") continue;
    const rows = buildLedger(yearEntries, acc.id, accMap);
    if (rows.length === 0) continue;
    html += `<h3>${escapeHtml(acc.name)}</h3>
    <table>
      <thead><tr><th>日付</th><th>相手科目</th><th>借方</th><th>貸方</th><th>残高</th></tr></thead>
      <tbody>
        ${rows.map(r => `<tr><td>${r.date}</td><td>${escapeHtml(r.counterpartName)}</td><td>${r.debit ? fmtYen(r.debit) : ""}</td><td>${r.credit ? fmtYen(r.credit) : ""}</td><td>${fmtYen(r.balance)}</td></tr>`).join("")}
      </tbody>
    </table>`;
  }
  return html;
}

function renderPrintPL(year) {
  const accMap = accountsById();
  const pl = buildPL(state.entries, accMap, { from: `${year}-01-01`, to: `${year}-12-31` });
  return `
  <p class="print-meta">${year}年1月1日〜12月31日(青色申告決算書 損益計算書相当)</p>
  <h3>収益の部</h3>
  <table>
    <tbody>${pl.revenues.map(r => `<tr><td>${escapeHtml(r.name)}</td><td>${fmtYen(r.amount)}</td></tr>`).join("")}</tbody>
    <tfoot><tr class="total-row"><td>売上(収入)金額</td><td>${fmtYen(pl.totalRevenue)}</td></tr></tfoot>
  </table>
  <h3>経費の部</h3>
  <table>
    <tbody>${pl.expenses.map(e => `<tr><td>${escapeHtml(e.name)}</td><td>${fmtYen(e.amount)}</td></tr>`).join("")}</tbody>
    <tfoot><tr class="total-row"><td>経費合計</td><td>${fmtYen(pl.totalExpense)}</td></tr></tfoot>
  </table>
  <h3>差引金額(所得金額)</h3>
  <table><tbody><tr class="total-row"><td>所得金額</td><td>${fmtYen(pl.netIncome)}</td></tr></tbody></table>
  `;
}

function renderPrintBS(year) {
  const accMap = accountsById();
  const bs = buildBS(state.entries, accMap, { to: `${year}-12-31` });
  return `
  <p class="print-meta">${year}年12月31日現在(青色申告決算書 貸借対照表相当)</p>
  <h3>資産の部</h3>
  <table>
    <tbody>${bs.assets.map(a => `<tr><td>${escapeHtml(a.name)}</td><td>${fmtYen(a.amount)}</td></tr>`).join("")}</tbody>
    <tfoot><tr class="total-row"><td>資産合計</td><td>${fmtYen(bs.totalAssets)}</td></tr></tfoot>
  </table>
  <h3>負債の部</h3>
  <table>
    <tbody>${bs.liabilities.length ? bs.liabilities.map(l => `<tr><td>${escapeHtml(l.name)}</td><td>${fmtYen(l.amount)}</td></tr>`).join("") : `<tr><td colspan="2">なし</td></tr>`}</tbody>
    <tfoot><tr class="total-row"><td>負債合計</td><td>${fmtYen(bs.totalLiabilities)}</td></tr></tfoot>
  </table>
  <h3>資本の部</h3>
  <table>
    <tbody>
      <tr><td>元入金</td><td>${fmtYen(bs.capital)}</td></tr>
      <tr><td>所得金額</td><td>${fmtYen(bs.netIncome)}</td></tr>
    </tbody>
    <tfoot><tr class="total-row"><td>資本合計</td><td>${fmtYen(bs.totalEquity)}</td></tr></tfoot>
  </table>
  <p class="print-meta">${bs.balanced ? "※資産合計と負債・資本合計は一致しています" : "※資産合計と負債・資本合計が一致していません。記録を確認してください"}</p>
  `;
}

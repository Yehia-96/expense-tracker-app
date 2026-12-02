// The phone app: capture and view. Screens are rebuilt from the synced rows on every change;
// the money rules live in calc.js and are the desktop's, checked against it by the tests.
import * as api from './api.js';
import * as store from './store.js';
import {
  buildModel, netPosition, groupTotals, monthlyTotals, peopleLedgers, remaining, paidSoFar, isSettled, perKg,
  Currencies, GroupKind, Direction, Period, SYMBOL, money, monthKey, salaryDue, previousSalary, salaryChange,
  RecurrenceUnit, frequencyText, advanceDue, cashFlow, CashSource,
} from './calc.js';
import {
  addExpense, addMoneyIn, addRepayment, addLoan, updateLoan, deleteLoan, settleLoan, setLoanClosed, updateRepayment, deleteRepayment,
  normalizeName, addPerson, addQuickTitle, deleteQuickTitle, addRule, updateRule, skipRule, setRuleActive, deleteRule,
  addConversion, updateConversion, correctCash, deleteCashRow, addSalaryJob, updateSalaryJob, deleteSalaryJob, addSalary, updateSalary, deleteSalary, salaryNote, monthLabel, updateExpense, deleteExpense, hashOf, LOAN_PAYMENT_GROUP,
  addShoppingItem, updateShoppingItem, deleteShoppingItem, buyShoppingItem, unbuyShoppingItem, startNextTrip,
  addProject, updateProject, deleteProject, addGroup, updateGroup, deleteGroup, bookDueRules, unbookDoubles,
} from './writes.js';

const app = document.getElementById('app');
const state = { model: null, syncing: false, syncError: null, lastSync: null, pending: 0, sheet: null };

// ?demo: the test fixture in memory instead of an account, for looking at the screens while
// developing. Nothing is stored or sent. The published site has no fixture, so it cannot run there.
const DEMO = new URLSearchParams(location.search).has('demo');
let demoRows = [];

// ---------- Small helpers ----------

const ICONS = {
  plus: 'M12 5v14M5 12h14', back: 'M15 6l-6 6 6 6', chev: 'M9 6l6 6-6 6',
  cloud: 'M7 18h10.5a4.5 4.5 0 0 0 .6-8.96A6 6 0 0 0 6.3 8.6 4.75 4.75 0 0 0 7 18z',
  receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6', loan: 'M7 7h13M16 3l4 4-4 4M17 17H4M8 13l-4 4 4 4',
  conversion: 'M4 9h13l-4-4M20 15H7l4 4',
  people: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-1a6 6 0 0 1 6-6h2a6 6 0 0 1 6 6v1M16 3.5a4 4 0 0 1 0 7.5M22 21v-1a6 6 0 0 0-4-5.6',
  clip: 'M20 11.5l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8',
  in: 'M17 7L7 17M7 9v8h8', out: 'M7 17L17 7M9 7h8v8', check: 'M5 12.5l4.5 4.5L19 7',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 1 0 0-18zM12 7v5l3 2', warn: 'M12 3l10 18H2zM12 10v4M12 17.5h.01',
  close: 'M6 6l12 12M18 6L6 18', refresh: 'M20 11a8 8 0 0 0-14.6-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.6 4.5L20 16M20 20v-4h-4',
  signout: 'M15 4h4v16h-4M10 17l5-5-5-5M15 12H3', brand: 'M7 8h10M7 12h10M7 16h6', camera: 'M4 7h3l2-2h6l2 2h3v12H4zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  money: 'M12 15V4M8 8l4-4 4 4M4 15v5h16v-5',
  pencil: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  cart: 'M3 4h2.5l2.2 10.5h10.6L20.5 7H6.6M9.5 19a1 1 0 1 0 0 .01M17 19a1 1 0 1 0 0 .01',
  scale: 'M12 4v16M5 8h14M5 8l-3 7a3 3 0 0 0 6 0zM19 8l-3 7a3 3 0 0 0 6 0zM8 20h8',
  key: 'M14 10a4 4 0 1 0-3.5 4L4 20.5V23h3v-2h2v-2h2l1.5-1.5A4 4 0 0 0 14 10zM15.5 8.5h.01',
};
const icon = (name, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24"><path d="${ICONS[name]}"/></svg>`;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const CODE = ['EUR', 'EGP'];
const CASH_NAME = ['euro', 'pound'];

/** The amount with its decimals faded, as on the desktop's large figures. */
function moneyHtml(cents, currency, cls = '') {
  const [whole, dec] = money(cents, currency).split('.');
  return `<span class="amt ${cls}">${esc(whole)}<span class="dec">.${dec}</span></span>`;
}

const dayFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const shortFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });
const monthFmt = new Intl.DateTimeFormat('en-GB', { month: 'long' });
const monthYearFmt = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric' });

function ago(iso) {
  if (!iso) return 'Not synced yet';
  const s = (Date.now() - Date.parse(iso)) / 1000;
  if (s < 60) return 'Synced just now';
  if (s < 3600) return `Synced ${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `Synced ${Math.floor(s / 3600)} h ago`;
  return `Synced ${shortFmt.format(new Date(iso))}`;
}

const PALETTE = ['#6D8FFF', '#35D0A5', '#F0B429', '#FF6B6B', '#B884FF', '#4FC3F7'];
const COLOR_NAME = ['Blue', 'Green', 'Amber', 'Coral', 'Purple', 'Sky'];

/** The desktop's GroupColors.SlotFor: which of the six colours is nearest. */
function slotIndex(hex) {
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  if (!/^#[0-9a-f]{6}$/i.test(hex || '')) return 0;
  const [r, g, b] = rgb(hex);
  let best = 0; let bestD = Infinity;
  PALETTE.forEach((p, i) => {
    const [pr, pg, pb] = rgb(p);
    const d = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2;
    if (d < bestD) { bestD = d; best = i; }
  });
  return best;
}

/** The nearest of six theme-aware colours. */
const slot = (hex) => `var(--g${slotIndex(hex) + 1})`;

/** The six colours to pick from: stored as the desktop's hex, shown in this theme's shade of it. */
function colorPicker(hex) {
  const on = slotIndex(hex);
  return `<div class="swatches" role="radiogroup" aria-label="Colour">${PALETTE.map((p, i) => `
    <label class="swatch"><input type="radio" name="color" value="${p}" ${i === on ? 'checked' : ''} aria-label="${COLOR_NAME[i]}">
      <span style="background:var(--g${i + 1})"></span></label>`).join('')}</div>`;
}

/** The colour picked. Left on the swatch it showed, a colour made on the PC keeps its own hex. */
const pickedColor = (form, had) => (had && PALETTE[slotIndex(had)] === form.color.value ? had : form.color.value);

/** One of the six that `taken` has not used yet, so something new stands apart from the rest. */
const freeColor = (taken) => PALETTE.find((p, i) => !taken.some((hex) => slotIndex(hex) === i)) ?? PALETTE[taken.length % PALETTE.length];

const initials = (name) => {
  const words = (name || '?').trim().split(/\s+/);
  return (words.length > 1 ? words[0][0] + words[words.length - 1][0] : words[0][0]).toUpperCase();
};

function parseAmount(text) {
  const n = Number(String(text || '').replace(/\s/g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}

/** A picked calendar day as a moment: today keeps the time, so it sorts after this morning. */
function dayToMs(value) {
  const [y, m, d] = value.split('-').map(Number);
  const picked = new Date(y, m - 1, d);
  const today = new Date();
  return picked.toDateString() === today.toDateString() ? Date.now() : picked.getTime();
}

const todayValue = () => {
  const t = new Date();
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
};

let toastTimer = null;
function toast(message, bad = false) {
  document.querySelector('.toast')?.remove();
  const el = document.createElement('div');
  el.className = `toast${bad ? ' bad' : ''}`;
  el.textContent = message;
  document.body.append(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), bad ? 6000 : 3000);
}

// ---------- Data ----------

async function reload() {
  const rows = DEMO ? demoRows : await store.allRows();
  state.model = Object.assign(buildModel(rows), {
    rawTags: rows.filter((r) => r.tbl === 'Tags').map((r) => r.data),
  });
  if (!DEMO) {
    state.pending = await store.pendingCount();
    state.lastSync = await store.lastSync();
  }
  render();
}

async function syncNow({ quiet = false } = {}) {
  if (DEMO) return bookRepeating(); // no server to sync with: only what has fallen due
  if (!api.isSignedIn() || state.syncing) return;
  state.syncing = true;
  renderTopbar();
  try {
    const pulled = await store.sync();
    state.syncError = null;
    await reload();
    // Only now, with what the PC booked already in, are the rules' next dates the latest.
    const booked = await bookRepeating();
    if (pulled && !quiet && !booked) toast(pulled === 1 ? '1 change came in.' : `${pulled} changes came in.`);
  } catch (e) {
    state.syncError = e.message || String(e);
    if (!quiet) toast(`Could not sync: ${state.syncError}`, true);
  } finally {
    state.syncing = false;
    state.pending = await store.pendingCount().catch(() => state.pending);
    renderTopbar();
  }
}

/** Keeps rows made here on the phone, to go out with the next sync (in the demo, in memory). */
async function keepHere(changes) {
  if (DEMO) {
    demoRows = [...demoRows.filter((r) => !changes.some((c) => c.tbl === r.tbl && c.id === r.id)), ...changes.filter((c) => c.data)];
  } else {
    await store.write(changes);
  }
}

/** Saves rows made here, shows them at once, and sends them. */
async function save(changes, message) {
  await keepHere(changes);
  closeSheet();
  await reload();
  toast(message);
  syncNow({ quiet: true });
}

/**
 * Books what the repeating expenses owe now (writes.js bookDueRules), takes back a copy the PC
 * booked as well (unbookDoubles), sends it all at once and says what it did. Runs right after
 * a sync. Returns whether it changed anything.
 */
async function bookRepeating() {
  if (!state.model) return false;
  const doubles = unbookDoubles(m());
  const booked = bookDueRules(m(), Date.now());
  if (!doubles.length && !booked.length) return false;
  const twice = doubles.map((c) => m().entryById.get(c.id)).filter(Boolean);

  await keepHere([...doubles, ...booked]);
  await reload();
  const entries = booked.filter((c) => c.tbl === 'Entries').map((c) => c.data);
  if (entries.length === 1) {
    const currency = m().groups.get(entries[0].GroupId)?.project?.currency ?? 0;
    toast(`${entries[0].Title} fell due: booked ${money(entries[0].Amount, currency)}.`);
  } else if (entries.length) {
    toast(`${entries.length} repeating expenses fell due and are booked.`);
  } else if (twice.length) {
    toast(`${twice[0].title} was booked twice: the extra copy is gone.`);
  }
  if (!DEMO && await store.sync()) await reload();
  return true;
}

const m = () => state.model;
const activeProjects = () => [...m().projects.values()].filter((p) => !p.archived).sort((a, b) => a.sortOrder - b.sortOrder);
const groupsOf = (projectId) => [...m().groups.values()].filter((g) => g.projectId === projectId && !g.archived).sort((a, b) => a.sortOrder - b.sortOrder);
const isRepaymentGroup = (g) => g.name === LOAN_PAYMENT_GROUP.name;
const attachmentsOf = (entryId) => m().attachments.filter((a) => a.entryId === entryId);
const openLoans = () => m().loans.filter((l) => !isSettled(l) && l.group?.project && !l.group.project.archived);

// ---------- Routing and frame ----------

function route() {
  const [, kind, id, sub] = (location.hash || '#/').split('/');
  return { kind: kind || 'home', id, sub };
}

function renderTopbar() {
  const bar = document.querySelector('.topbar .side.end');
  if (bar) bar.innerHTML = syncButton();
}

function syncButton() {
  const label = DEMO ? 'Demo' : state.syncing ? 'Syncing…' : state.syncError ? 'Sync failed' : state.pending ? `${state.pending} to send` : ago(state.lastSync);
  return `<button class="iconbtn" data-act="account" aria-label="Sync and account">
    <span class="syncdot ${state.syncError ? 'bad' : ''}">${esc(label)}</span>
    ${icon(state.syncError ? 'warn' : state.syncing ? 'refresh' : 'cloud', state.syncing ? 'spin' : '')}</button>`;
}

function frame(title, body, { back = null, fab = false } = {}) {
  app.innerHTML = `
    <header class="topbar">
      <div class="side">${back ? `<button class="iconbtn back" data-go="${back}">${icon('back')}Back</button>` : ''}</div>
      <h1>${esc(title)}</h1>
      <div class="side end">${syncButton()}</div>
    </header>
    <main>${body}</main>
    ${fab ? `<button class="fab" data-act="add" aria-label="Add">${icon('plus')}</button>` : ''}`;
}

function render() {
  if (!DEMO && !api.isSignedIn()) return renderSignIn();
  if (!state.model) return;
  const r = route();
  if (r.kind === 'p' && m().projects.has(r.id)) return renderProject(m().projects.get(r.id));
  if (r.kind === 'g' && m().groups.has(r.id)) return renderGroup(m().groups.get(r.id));
  if (r.kind === 'r' && m().projects.has(r.id)) return renderRepeating(m().projects.get(r.id));
  if (r.kind === 'people') return renderPeople();
  if (r.kind === 'shortcut') return renderShortcut();
  if (r.kind === 'shopping') return renderShopping();
  if (r.kind === 'salary') return renderSalary();
  if (r.kind === 'cash' && Currencies.includes(Number(r.id))) return renderCash(Number(r.id), r.sub !== 'out');
  return renderHome();
}

// ---------- Screens ----------

function renderSignIn(error = '') {
  app.innerHTML = `
    <form class="signin" data-form="signin">
      <div class="brand">${icon('brand')}</div>
      <h1>Expense Tracker</h1>
      <p>Sign in with the same account as on your PC. Your data stays in your own private space in it.</p>
      ${error ? `<div class="problem">${esc(error)}</div>` : ''}
      <div class="field"><label for="email">Email</label>
        <input class="input" id="email" name="email" type="email" autocomplete="username" required></div>
      <div class="field"><label for="password">Password</label>
        <input class="input" id="password" name="password" type="password" autocomplete="current-password" required></div>
      <button class="btn primary wide" type="submit">Sign in</button>
      <button class="btn wide" type="button" data-act="forgot" style="margin-top:10px;border:0;background:none;color:var(--accent)">Forgot your password?</button>
    </form>`;
}

function renderForgot(message = '', error = '') {
  app.innerHTML = `
    <form class="signin" data-form="forgot">
      <div class="brand">${icon('brand')}</div>
      <h1>Reset your password</h1>
      <p>We will email you a link. Open it on this iPhone and it brings you back here to choose a new password. It is the same account as Work Tracker, so the new password works there too.</p>
      ${error ? `<div class="problem">${esc(error)}</div>` : ''}
      ${message ? `<div class="problem" style="background:var(--positive-soft);color:var(--positive)">${esc(message)}</div>` : ''}
      <div class="field"><label for="email">Email</label>
        <input class="input" id="email" name="email" type="email" autocomplete="username" required></div>
      <button class="btn primary wide" type="submit">Email me a link</button>
      <button class="btn wide" type="button" data-act="tosignin" style="margin-top:10px;border:0;background:none;color:var(--accent)">Back to sign in</button>
    </form>`;
}

function renderNewPassword(error = '') {
  app.innerHTML = `
    <form class="signin" data-form="newpassword">
      <div class="brand">${icon('brand')}</div>
      <h1>Choose a new password</h1>
      <p>For ${esc(api.userEmail() ?? 'your account')}. Use it on the PC and in Work Tracker too.</p>
      ${error ? `<div class="problem">${esc(error)}</div>` : ''}
      <div class="field"><label for="password">New password</label>
        <input class="input" id="password" name="password" type="password" autocomplete="new-password" minlength="6" required></div>
      <div class="field"><label for="again">Type it again</label>
        <input class="input" id="again" name="again" type="password" autocomplete="new-password" required></div>
      <button class="btn primary wide" type="submit">Save new password</button>
    </form>`;
}

/** The last row of a list: making another of what it lists. */
const addRow = (act, data, title, sub) => `<button class="row" data-act="${act}" ${data}>
  <span class="glyph">${icon('plus')}</span>
  <span class="main"><span class="title">${esc(title)}</span><span class="sub">${esc(sub)}</span></span></button>`;

/** The line at the top of a project's or group's page: what it is, and the way to change it. */
const editLine = (text, act, id) => `<div class="section pageline"><span>${esc(text)}</span>
  <button class="linkish" data-act="${act}" data-id="${id}">${icon('pencil', 's14')} Edit</button></div>`;

function balanceCard(currency) {
  const p = netPosition(m(), currency);
  const kv = (label, cents, cls = '') => `<div class="kv"><span>${label}</span>${moneyHtml(cents, currency, cls)}</div>`;
  return `<section class="card pad balance">
    <div class="head"><span class="code">${CODE[currency]}</span>Net position</div>
    <div style="margin:6px 0 8px">${moneyHtml(p.net, currency, `big ${p.net < 0 ? 'neg' : ''}`)}</div>
    ${kv('Cash on hand', p.cashOnHand, p.cashOnHand < 0 ? 'neg' : '')}
    ${kv('Spent so far', p.spentSoFar)}
    ${p.outstandingBorrowed ? kv('You owe', p.outstandingBorrowed, 'bor') : ''}
    ${p.outstandingLent ? kv('Owed to you', p.outstandingLent, 'lent') : ''}
    <div class="cash-links">
      <button class="btn" data-go="#/cash/${currency}/in">${icon('in', 's14')}In</button>
      <button class="btn" data-go="#/cash/${currency}/out">${icon('out', 's14')}Out</button>
      <button class="btn" data-act="correct" data-currency="${currency}">${icon('pencil', 's14')}Correct</button>
    </div>
  </section>`;
}

function renderHome() {
  const projects = activeProjects();
  const people = peopleLedgers(m()).filter((l) => l.openCount > 0);
  frame('Expense Tracker', `
    <div class="balances">${Currencies.map(balanceCard).join('')}</div>
    <div class="section"><span>Projects</span><span>${projects.length}</span></div>
    <div class="card list">${projects.map((p) => {
      const n = groupsOf(p.id).length;
      return `<button class="row" data-go="#/p/${p.id}">
        <span class="avatar" style="background:${slot(p.colorHex)}">${esc(initials(p.name))}</span>
        <span class="main"><span class="title">${esc(p.name)}</span><span class="sub">${n === 1 ? '1 group' : `${n} groups`}</span></span>
        <span class="code">${CODE[p.currency]}</span>${icon('chev', 'chev s14')}
      </button>`;
    }).join('')}
      ${addRow('project-new', '', 'New project', 'Its own currency, groups and budgets')}
    </div>
    <div class="section"><span>Shopping</span></div>
    <div class="card list">
      <button class="row" data-go="#/shopping">
        <span class="glyph">${icon('cart')}</span>
        <span class="main"><span class="title">Shopping list</span>
          <span class="sub">${esc(shoppingSummary())}</span></span>
        ${icon('chev', 'chev s14')}
      </button>
    </div>
    <div class="section"><span>Income</span></div>
    <div class="card list">
      <button class="row" data-go="#/salary">
        <span class="glyph">${icon('money')}</span>
        <span class="main"><span class="title">Salary</span>
          <span class="sub">${esc(salarySummary())}</span></span>
        ${icon('chev', 'chev s14')}
      </button>
    </div>
    <div class="section"><span>Loans</span></div>
    <div class="card list">
      <button class="row" data-go="#/people">
        <span class="glyph">${icon('people')}</span>
        <span class="main"><span class="title">People</span>
          <span class="sub">${people.length ? `${people.length} with open loans` : 'Who you owe and who owes you'}</span></span>
        ${icon('chev', 'chev s14')}
      </button>
    </div>`, { fab: true });
}

function spentInProject(projectId) {
  return m().expenses
    .filter((e) => e.group?.projectId === projectId && e.loanPaymentId === null && e.group.kind !== GroupKind.Conversion)
    .reduce((s, e) => s + e.amount, 0);
}

function budgetLine(group, t, currency) {
  if (group.budget === null) return t.entryCount === 1 ? '1 entry' : `${t.entryCount} entries`;
  const when = { [Period.Week]: 'this week', [Period.Month]: 'this month', [Period.Year]: 'this year' }[group.period] ?? '';
  return `of ${money(group.budget, currency)}${when ? ` ${when}` : ''}`;
}

function bar(spent, budget) {
  if (!budget) return '';
  const pct = Math.min(100, Math.round((spent / budget) * 100));
  const cls = spent > budget ? 'over' : spent >= budget * 0.8 ? 'warn' : '';
  return `<div class="bar ${cls}"><i style="width:${pct}%"></i></div>`;
}

function renderProject(project) {
  const c = project.currency;
  const rows = groupsOf(project.id).map((g) => {
    if (g.kind === GroupKind.Loan) {
      const loans = m().loans.filter((l) => l.groupId === g.id);
      const owe = loans.filter((l) => l.direction === Direction.Borrowed && !isSettled(l)).reduce((s, l) => s + remaining(l), 0);
      const owed = loans.filter((l) => l.direction === Direction.Lent && !isSettled(l)).reduce((s, l) => s + remaining(l), 0);
      return `<button class="row" data-go="#/g/${g.id}">
        <span class="glyph">${icon('loan')}</span>
        <span class="main"><span class="title">${esc(g.name)}</span><span class="sub">${loans.length} loans${owed ? ` · owed to you ${money(owed, c)}` : ''}</span></span>
        <span class="end">${moneyHtml(owe, c, 'row-amt')}<div class="sub muted" style="font-size:12px">you still owe</div></span>
      </button>`;
    }
    const t = groupTotals(m(), g);
    const conversion = g.kind === GroupKind.Conversion;
    return `<button class="row" data-go="#/g/${g.id}" style="flex-wrap:wrap">
      ${conversion ? `<span class="glyph">${icon('conversion')}</span>` : isRepaymentGroup(g) ? `<span class="glyph">${icon('receipt')}</span>` : `<span class="dot" style="background:${slot(g.colorHex)}"></span>`}
      <span class="main"><span class="title">${esc(g.name)}</span>
        <span class="sub">${conversion ? `${t.entryCount} conversions` : isRepaymentGroup(g) ? 'Filled in from loan repayments' : esc(budgetLine(g, t, c))}</span>
        ${conversion || isRepaymentGroup(g) ? '' : bar(t.measuredSpend, g.budget)}</span>
      <span class="end">${moneyHtml(g.budget !== null ? t.measuredSpend : t.total, c, `row-amt ${g.budget !== null && t.measuredSpend > g.budget ? 'neg' : ''}`)}</span>
    </button>`;
  }).join('');

  frame(project.name, `
    ${editLine([`${CODE[c]} project`, project.description].filter(Boolean).join(' · '), 'project-edit', project.id)}
    <section class="card pad">
      <div class="sec" style="font-size:13px">Spent in this project</div>
      ${moneyHtml(spentInProject(project.id), c, 'big')}
    </section>
    <div class="section"><span>Groups</span></div>
    <div class="card list">${rows}
      ${addRow('group-new', `data-project="${project.id}"`, 'New group', rows ? 'Expenses with a budget, loans or conversions' : 'No groups yet: add the first one')}</div>
    <div class="section"><span>Repeating</span></div>
    <div class="card list">${repeatingRow(project)}</div>`, { back: '#/', fab: true });
}

const rulesOf = (projectId) => m().recurring.filter((r) => r.group?.projectId === projectId);

function repeatingRow(project) {
  const rules = rulesOf(project.id);
  const next = rules.find((r) => r.isActive);
  return `<button class="row" data-go="#/r/${project.id}">
    <span class="glyph">${icon('clock')}</span>
    <span class="main"><span class="title">Repeating expenses</span>
      <span class="sub">${rules.length ? `${rules.length === 1 ? '1 rule' : `${rules.length} rules`}${next ? ` · next ${esc(next.title)}, ${shortFmt.format(new Date(next.nextDueOn))}` : ' · all paused'}` : 'Rent, subscriptions: anything that repeats'}</span></span>
    ${icon('chev', 'chev s14')}
  </button>`;
}

function windowLabel(group, t) {
  if (!t.window) return 'All time';
  if (group.period === Period.Week) return `${shortFmt.format(new Date(t.window.start))} – ${shortFmt.format(new Date(t.window.end - 1))}`;
  if (group.period === Period.Month) return monthFmt.format(new Date(t.window.start));
  return String(new Date(t.window.start).getFullYear());
}

/**
 * A budgeted group's total for each month, newest first. Against a monthly budget each month
 * shows how it did; with a weekly, yearly or overall budget, what it came to.
 */
function monthRows(group, currency) {
  const months = monthlyTotals(m(), group);
  if (!months.length) return '';
  const monthly = group.period === Period.Month;
  const now = Date.now();
  const thisYear = new Date(now).getFullYear();
  return `<div class="section"><span>By month</span></div>
    <div class="card list">${months.map((mo) => {
      const current = mo.start <= now && now < mo.end;
      const over = monthly && mo.total > group.budget;
      const name = (new Date(mo.start).getFullYear() === thisYear ? monthFmt : monthYearFmt).format(new Date(mo.start));
      const sub = !monthly ? (mo.count === 1 ? '1 entry' : `${mo.count} entries`)
        : over ? `Over by ${money(mo.total - group.budget, currency)}`
          : `${money(group.budget - mo.total, currency)} ${current ? 'left' : 'under'}`;
      return `<div class="row" style="flex-wrap:wrap">
        <span class="main"><span class="title">${esc(name)}${current ? ' so far' : ''}</span><span class="sub">${esc(sub)}</span>
          ${monthly ? bar(mo.total, group.budget) : ''}</span>
        <span class="end">${moneyHtml(mo.total, currency, `row-amt ${over ? 'neg' : ''}`)}</span>
      </div>`;
    }).join('')}</div>`;
}

function entryRows(entries, currency) {
  const byDay = new Map();
  for (const e of [...entries].sort((a, b) => b.occurredOn - a.occurredOn)) {
    const key = new Date(e.occurredOn).toDateString();
    if (!byDay.has(key)) byDay.set(key, []);
    byDay.get(key).push(e);
  }
  return [...byDay.values()].map((day) => `
    <div class="day">${dayFmt.format(new Date(day[0].occurredOn))}</div>
    <div class="card list">${day.map((e) => {
      const files = attachmentsOf(e.id).length;
      const sub = [e.payee, e.tags.map((t) => `#${t}`).join(' ')].filter(Boolean).join(' · ');
      return `<button class="row" data-act="entry" data-id="${e.id}">
        <span class="main"><span class="title">${esc(e.title)}</span>${sub ? `<span class="sub">${esc(sub)}</span>` : ''}</span>
        ${files ? icon('clip', 's14 muted') : ''}
        <span class="end">${moneyHtml(e.amount, currency, 'row-amt')}</span>
      </button>`;
    }).join('')}</div>`).join('');
}

function renderGroup(group) {
  const c = group.project?.currency ?? 0;
  const back = `#/p/${group.projectId}`;
  const what = group.kind === GroupKind.Loan ? 'Loans'
    : group.kind === GroupKind.Conversion ? `${CODE[c]} into ${CODE[Currencies.find((x) => x !== c)]}`
    : isRepaymentGroup(group) ? 'Loan repayments' : 'Expenses';
  const line = editLine([group.project?.name, what].filter(Boolean).join(' · '), 'group-edit', group.id);

  if (group.kind === GroupKind.Loan) {
    const loans = m().loans.filter((l) => l.groupId === group.id).sort((a, b) => isSettled(a) - isSettled(b) || b.occurredOn - a.occurredOn);
    return frame(group.name, `${line}<div style="margin-bottom:12px"><button class="btn primary wide" data-act="newloan" data-group="${group.id}">${icon('plus')}New loan</button></div>
      <div class="card list">${loans.map((l) => {
      const settled = isSettled(l);
      const overdue = !settled && l.dueDate && l.dueDate < Date.now();
      const borrowed = l.direction === Direction.Borrowed;
      return `<button class="row" data-act="loan" data-id="${l.id}" style="flex-wrap:wrap">
        <span class="main">
          <span class="title">${esc(l.title)}</span>
          <span class="sub">${borrowed ? 'Borrowed from' : 'Lent to'} ${esc(l.counterparty)}${l.dueDate && !settled ? ` · due ${shortFmt.format(new Date(l.dueDate))}` : ''}</span>
          <span style="display:flex;gap:6px;margin-top:6px">
            <span class="badge ${borrowed ? 'bor' : 'lent'}">${icon(borrowed ? 'in' : 'out')}${borrowed ? 'You owe' : 'Owed to you'}</span>
            ${overdue ? `<span class="badge neg">${icon('clock')}Overdue</span>` : ''}
            ${!l.movesCash ? '<span class="badge neu">Not in cash</span>' : ''}
            ${settled ? `<span class="badge pos">${icon('check')}Settled</span>` : ''}
          </span>
          ${bar(paidSoFar(l), l.amount).replace('class="bar ', `class="bar ${settled ? 'done ' : ''}`)}
        </span>
        <span class="end">${moneyHtml(remaining(l), c, `row-amt ${settled ? 'muted' : ''}`)}<div class="sub muted amt" style="font-size:12px">of ${money(l.amount, c)}</div></span>
      </button>`;
    }).join('') || '<div class="empty">No loans in this group.</div>'}</div>`, { back, fab: true });
  }

  const entries = m().expenses.filter((e) => e.groupId === group.id);

  if (group.kind === GroupKind.Conversion) {
    const rows = [...entries].sort((a, b) => b.occurredOn - a.occurredOn).map((e) => `
      <button class="row" data-act="conversion" data-id="${e.id}">
        <span class="main"><span class="title">${esc(e.title)}</span>
          <span class="sub">${shortFmt.format(new Date(e.occurredOn))}${e.payee ? ` · with ${esc(e.payee)}` : ''}</span></span>
        <span class="end"><span class="amt row-amt">−${esc(money(e.amount, c))}</span>
          <div class="amt pos" style="font-size:13px">${e.exchangedAmount !== null ? `+${esc(money(e.exchangedAmount, e.exchangedCurrency))}` : ''}</div>
          ${e.exchangedAmount ? `<div class="sub muted" style="font-size:12px">${(e.exchangedAmount / e.amount).toFixed(2)} ${SYMBOL[e.exchangedCurrency]} per ${SYMBOL[c]}</div>` : ''}</span>
      </button>`).join('');
    return frame(group.name, `${line}<div style="margin-bottom:12px"><button class="btn primary wide" data-act="conversion-new" data-group="${group.id}">${icon('plus')}Record a conversion</button></div>
      <div class="card list">${rows || '<div class="empty">No conversions yet.</div>'}</div>`, { back, fab: true });
  }

  const t = groupTotals(m(), group);
  const repayments = isRepaymentGroup(group);
  const head = `<section class="card pad">
    <div class="sec" style="font-size:13px">${esc(group.budget !== null ? windowLabel(group, t) : 'Spent')}</div>
    <div>${moneyHtml(group.budget !== null ? t.measuredSpend : t.total, c, 'big')}
      ${group.budget !== null ? `<span class="amt muted"> of ${esc(money(group.budget, c))}</span>` : ''}</div>
    ${group.budget !== null ? bar(t.measuredSpend, group.budget) + `<div class="hint">${
      t.measuredSpend > group.budget ? `Over by ${money(t.measuredSpend - group.budget, c)}` : `${money(group.budget - t.measuredSpend, c)} left`}</div>` : ''}
  </section>`;

  const months = group.budget !== null ? monthRows(group, c) : '';
  frame(group.name, `${line}${head}
    ${repayments ? '<p class="hint" style="margin:12px 4px">Filled in from loan repayments. Record one from its loan.</p>'
      : `<div style="margin-top:12px"><button class="btn primary wide" data-act="expense" data-group="${group.id}">${icon('plus')}Add expense</button></div>`}
    ${months ? `${months}<div class="section"><span>Entries</span></div>` : ''}
    ${entryRows(entries, c) || '<div class="empty">Nothing here yet.</div>'}`, { back, fab: !repayments });
}

function renderPeople() {
  const ledgers = peopleLedgers(m()).sort((a, b) => (b.openCount > 0) - (a.openCount > 0));
  const lines = (fn, cls) => Currencies.map((c) => fn(c) ? `<div class="amt row-amt ${cls}">${esc(money(fn(c), c))}</div>` : '').join('');
  frame('People', `<div style="margin-bottom:12px"><button class="btn primary wide" data-act="add-person">${icon('plus')}Add person</button></div>
    <div class="card list">${ledgers.map((l) => `
    <button class="row" data-act="person" data-id="${l.person.id}">
      <span class="avatar round" style="background:${slot(PALETTE[[...l.person.name].reduce((s, ch) => s + ch.charCodeAt(0), 0) % 6])}">${esc(initials(l.person.name))}</span>
      <span class="main"><span class="title">${esc(l.person.name)}</span>
        <span class="sub">${!l.loans.length ? esc(l.person.note || 'No loans yet')
          : `${l.loans.length === 1 ? '1 loan' : `${l.loans.length} loans`}${l.openCount ? `, ${l.openCount} open` : ', settled'}`}</span></span>
      <span class="end">${lines(l.youOwe, 'bor')}${lines(l.owedToYou, 'lent')}</span>
    </button>`).join('') || '<div class="empty">Nobody yet. Add someone, or name them on a loan.</div>'}</div>
    <p class="hint" style="margin:12px 4px">Purple is what you owe them; teal is what they owe you.</p>`, { back: '#/' });
}

// ---------- Sheets ----------

function openSheet(html) {
  closeSheet();
  const scrim = document.createElement('div');
  scrim.className = 'scrim';
  scrim.innerHTML = `<div class="sheet" role="dialog"><div class="grip"></div>${html}</div>`;
  scrim.addEventListener('click', (e) => { if (e.target === scrim) closeSheet(); });
  document.body.append(scrim);
  state.sheet = scrim;
  return scrim;
}

function closeSheet() {
  state.sheet?.remove();
  state.sheet = null;
}

function sheetProblem(form, message) {
  form.querySelector('.problem')?.remove();
  form.insertAdjacentHTML('afterbegin', `<div class="problem">${esc(message)}</div>`);
  form.closest('.sheet').scrollTop = 0;
}

function openAdd() {
  const route_ = route();
  const group = route_.kind === 'g' ? m().groups.get(route_.id) : null;
  openSheet(`<h2>Add</h2><div class="subtitle">What happened?</div>
    <div class="choices">
      <button class="choice" data-act="expense" data-group="${group && group.kind === GroupKind.Expense && !isRepaymentGroup(group) ? group.id : ''}">
        <span class="glyph">${icon('receipt')}</span><span><b>An expense</b><span>Something paid for, with a receipt photo if you like</span></span></button>
      <button class="choice" data-act="moneyin"><span class="glyph">${icon('in')}</span><span><b>Money in</b><span>Salary, a transfer, cash you were given</span></span></button>
      <button class="choice" data-act="conversion-new" data-group="${group && group.kind === GroupKind.Conversion ? group.id : ''}">
        <span class="glyph">${icon('conversion')}</span><span><b>A conversion</b><span>Euros changed into pounds, or pounds into euros</span></span></button>
      <button class="choice" data-act="newloan" data-group="${group && group.kind === GroupKind.Loan ? group.id : ''}">
        <span class="glyph">${icon('loan')}</span><span><b>A loan</b><span>Money you borrowed, or lent to someone</span></span></button>
      <button class="choice" data-act="repay">
        <span class="glyph">${icon('check')}</span><span><b>A repayment</b><span>Paying back a loan, or being paid back</span></span></button>
    </div>`);
}

let pickedFiles = [];
let keptFiles = [];

const dateValue = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** The expense form, blank or (with `entryId`) filled in to edit that entry. */
function openExpense(groupId, entryId = null) {
  const editing = entryId ? m().entryById.get(entryId) : null;
  const expenseGroups = (pid) => groupsOf(pid).filter((g) => g.kind === GroupKind.Expense && !isRepaymentGroup(g));
  // An entry keeps its currency: its amount means nothing in the other one. A project with no
  // expense group yet has nothing to pick, so it is left out.
  const projects = activeProjects().filter((p) => (!editing || p.currency === editing.group.project.currency)
    && (expenseGroups(p.id).length || p.id === editing?.group.projectId));
  const remembered = localStorage.getItem('et.lastGroup');
  const offered = (g) => g && projects.some((p) => p.id === g.projectId) && expenseGroups(g.projectId).includes(g);
  const start = editing?.group ?? [m().groups.get(groupId), m().groups.get(remembered)].find(offered) ?? expenseGroups(projects[0]?.id)[0];
  if (!start) return toast('Make an expense group first: open a project and tap New group.', true);

  pickedFiles = [];
  keptFiles = editing ? attachmentsOf(editing.id) : [];
  const value = (v) => esc(v ?? '');
  const groupOptions = (pid, selected) => expenseGroups(pid).map((g) => `<option value="${g.id}" ${g.id === selected ? 'selected' : ''}>${esc(g.name)}</option>`).join('');

  const sheet = openSheet(`<form data-form="expense" ${editing ? `data-entry="${editing.id}"` : ''}>
    <h2>${editing ? 'Edit expense' : 'New expense'}</h2><div class="subtitle" data-role="context"></div>
    <div class="two">
      <div class="field"><label>Project</label><select class="input" name="project">${projects.map((p) =>
        `<option value="${p.id}" ${p.id === start.projectId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
      <div class="field"><label>Group</label><select class="input" name="group">${groupOptions(start.projectId, start.id)}</select></div>
    </div>
    <div class="field"><label>What was it?</label><input class="input" name="title" required autocomplete="off" placeholder="Weekly shop" value="${value(editing?.title)}"></div>
    <div class="two">
      <div class="field"><label>Amount</label><input class="input amount" name="amount" inputmode="decimal" required placeholder="0.00"
        value="${editing ? (editing.amount / 100).toFixed(2) : ''}"></div>
      <div class="field"><label>Date</label><input class="input" name="date" type="date" value="${editing ? dateValue(editing.occurredOn) : todayValue()}" required></div>
    </div>
    <div class="field"><label>Paid to <span class="opt">(optional)</span></label><input class="input" name="payee" autocomplete="off" value="${value(editing?.payee)}"></div>
    <div class="field"><label>Tags <span class="opt">(optional)</span></label><input class="input" name="tags" autocomplete="off" placeholder="food, coffee" value="${value(editing?.tags.join(', '))}"></div>
    <div class="field"><label>Note <span class="opt">(optional)</span></label><textarea class="input" name="note">${value(editing?.note)}</textarea></div>
    <div class="field"><label>Receipts <span class="opt">(optional)</span></label>
      <label class="pick">${icon('camera')}Take a photo or choose a file
        <input type="file" name="files" accept="image/*,application/pdf" multiple hidden></label>
      <div class="thumbs" data-role="thumbs"></div></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary" type="submit">${editing ? 'Save changes' : 'Add expense'}</button></div>
  </form>`);

  const form = sheet.querySelector('form');
  drawThumbs(sheet);
  const context = () => {
    const p = m().projects.get(form.project.value);
    sheet.querySelector('[data-role=context]').textContent = p ? `Comes off your ${CASH_NAME[p.currency]} cash.` : '';
  };
  context();
  form.project.addEventListener('change', () => {
    form.group.innerHTML = groupOptions(form.project.value, null);
    context();
  });
  form.files.addEventListener('change', async () => {
    for (const file of form.files.files) pickedFiles.push(file);
    form.files.value = '';
    drawThumbs(sheet);
  });
}

function drawThumbs(sheet) {
  const box = sheet.querySelector('[data-role=thumbs]');
  // Receipts already filed (when editing) first, then ones picked now.
  box.innerHTML = keptFiles.map((f, i) => `<div class="thumb" data-kept="${f.hash}"><span>${esc(f.fileName.split('.').pop().toUpperCase())}</span>
      <button type="button" data-act="unkeep" data-index="${i}" aria-label="Remove ${esc(f.fileName)}">${icon('close', 's14')}</button></div>`).join('')
    + pickedFiles.map((f, i) => `<div class="thumb" ${f.type.startsWith('image/') ? `style="background-image:url(${URL.createObjectURL(f)})"` : ''}>
    ${f.type.startsWith('image/') ? '' : esc(f.name.split('.').pop().toUpperCase())}
    <button type="button" data-act="unpick" data-index="${i}" aria-label="Remove">${icon('close', 's14')}</button></div>`).join('');

  // Filed receipts show their picture once the phone has it.
  for (const f of keptFiles.filter((x) => x.isImage)) {
    store.getFile(f.hash).then((blob) => {
      const el = box.querySelector(`[data-kept="${f.hash}"]`);
      if (blob && el) {
        el.style.backgroundImage = `url(${URL.createObjectURL(blob)})`;
        el.querySelector('span').textContent = '';
      }
    }).catch(() => {});
  }
}

async function submitExpense(form) {
  if (DEMO) pickedFiles = []; // nowhere to keep them
  const amount = parseAmount(form.amount.value);
  if (!form.title.value.trim()) return sheetProblem(form, 'Give the expense a name.');
  if (!(amount > 0)) return sheetProblem(form, 'The amount has to be a number more than zero.');
  if (!form.group.value) return sheetProblem(form, 'Pick a group for it.');

  const files = [];
  for (const file of pickedFiles) {
    const hash = await hashOf(file);
    await store.addFile(hash, file, file.type || 'application/octet-stream');
    files.push({ hash, fileName: file.name || `Photo ${todayValue()}.jpg`, mediaType: file.type || 'application/octet-stream', size: file.size, isImage: file.type.startsWith('image/') });
  }

  const group = m().groups.get(form.group.value);
  const editing = form.dataset.entry ? m().entryById.get(form.dataset.entry) : null;

  if (editing) {
    // An unchanged date keeps its time, so the entry does not jump around within its day.
    const occurredOn = form.date.value === dateValue(editing.occurredOn) ? editing.occurredOn : dayToMs(form.date.value);
    const kept = new Set(keptFiles.map((f) => f.id));
    await save(updateExpense(m(), editing, {
      groupId: group.id, title: form.title.value, amount, occurredOn,
      payee: form.payee.value, note: form.note.value, tags: form.tags.value, files,
      removeAttachments: attachmentsOf(editing.id).filter((a) => !kept.has(a.id)).map((a) => a.id),
    }), `Saved ${form.title.value.trim()}.`);
    return;
  }

  localStorage.setItem('et.lastGroup', form.group.value);
  await save(addExpense(m(), {
    groupId: group.id, title: form.title.value, amount, occurredOn: dayToMs(form.date.value),
    payee: form.payee.value, note: form.note.value, tags: form.tags.value, files,
  }), `Added ${money(Math.round(amount * 100), group.project.currency)} to ${group.name}.`);
}

function openMoneyIn(currency = 0) {
  openSheet(`<form data-form="moneyin">
    <h2>Money in</h2><div class="subtitle">Added to your cash and filed under money in.</div>
    <div class="field"><label>Currency</label><select class="input" name="currency">
      ${Currencies.map((c) => `<option value="${c}" ${c === Number(currency) ? 'selected' : ''}>${CODE[c]} · ${SYMBOL[c]}</option>`).join('')}</select></div>
    <div class="two">
      <div class="field"><label>Amount</label><input class="input amount" name="amount" inputmode="decimal" required placeholder="0.00"></div>
      <div class="field"><label>Date</label><input class="input" name="date" type="date" value="${todayValue()}" required></div>
    </div>
    <div class="field"><label>Where did it come from?</label><input class="input" name="description" required placeholder="Salary, October"></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary" type="submit">Add it</button></div>
  </form>`);
}

async function submitMoneyIn(form) {
  const amount = parseAmount(form.amount.value);
  if (!(amount > 0)) return sheetProblem(form, 'Money received has to be more than zero.');
  if (!form.description.value.trim()) return sheetProblem(form, 'Say what this was, so the history makes sense later.');
  const currency = Number(form.currency.value);
  await save(addMoneyIn({ currency, amount, description: form.description.value, occurredOn: dayToMs(form.date.value) }),
    `Added ${money(Math.round(amount * 100), currency)} to your ${CASH_NAME[currency]} cash.`);
}

function openRepay(loanId) {
  const loans = openLoans();
  if (!loans.length) return toast('No open loans to repay.', true);
  const start = loans.find((l) => l.id === loanId) ?? loans[0];
  const label = (l) => `${l.title} · ${l.counterparty} (${money(remaining(l), l.group.project.currency)} left)`;

  const sheet = openSheet(`<form data-form="repay">
    <h2>Record a repayment</h2><div class="subtitle" data-role="context"></div>
    <div class="field"><label>Loan</label><select class="input" name="loan">${loans.map((l) =>
      `<option value="${l.id}" ${l.id === start.id ? 'selected' : ''}>${esc(label(l))}</option>`).join('')}</select></div>
    <div class="two">
      <div class="field"><label>Amount</label><input class="input amount" name="amount" inputmode="decimal" required></div>
      <div class="field"><label>Date</label><input class="input" name="date" type="date" value="${todayValue()}" required></div>
    </div>
    <div class="field"><label class="weigh"><input type="checkbox" name="movesCash" checked> <span data-role="cash-label"></span></label></div>
    <div class="field"><label>Note <span class="opt">(optional)</span></label><input class="input" name="note" placeholder="Bank transfer"></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary" type="submit">Record it</button></div>
  </form>`);

  const form = sheet.querySelector('form');
  const context = () => {
    const l = m().entryById.get(form.loan.value);
    describeRepaymentCash(sheet, l, form.movesCash.checked);
  };
  const update = () => {
    form.amount.value = (remaining(m().entryById.get(form.loan.value)) / 100).toFixed(2);
    context();
  };
  update();
  form.loan.addEventListener('change', update);
  form.movesCash.addEventListener('change', context);
}

/** The cash box's wording and what the repayment does, for the loan's direction and the box. */
function describeRepaymentCash(sheet, loan, movesCash) {
  const cash = `your ${CASH_NAME[loan.group.project.currency]} cash`;
  const borrowed = loan.direction === Direction.Borrowed;
  sheet.querySelector('[data-role=cash-label]').textContent = borrowed
    ? 'The money came out of my cash' : 'The money went into my cash';
  sheet.querySelector('[data-role=context]').textContent = borrowed
    ? `Paying back ${loan.counterparty}. ${movesCash ? `Comes off ${cash}.` : `Only the loan goes down: ${cash} stays as it is.`}`
    : `${loan.counterparty} paying you back. ${movesCash ? `Goes onto ${cash}.` : `Only the loan goes down: ${cash} stays as it is.`}`;
}

async function submitRepay(form) {
  const loan = m().entryById.get(form.loan.value);
  const amount = parseAmount(form.amount.value);
  if (!(amount > 0)) return sheetProblem(form, 'A repayment has to be more than zero.');
  const movesCash = form.movesCash.checked;
  await save(addRepayment(m(), { loan, amount, paidOn: dayToMs(form.date.value), note: form.note.value, movesCash }),
    `Recorded ${money(Math.round(amount * 100), loan.group.project.currency)} against ${loan.title}${movesCash ? '' : ', outside your cash'}.`);
}

/**
 * A new loan, in a loans group: from the + sheet, a loans group, or a person (filled in with
 * them). With `loanId`, the same form edits that loan; its group stays as it is, as on the PC.
 */
function openNewLoan(groupId, personId, loanId = null) {
  const editing = loanId ? m().entryById.get(loanId) : null;
  const loanGroups = (pid) => groupsOf(pid).filter((g) => g.kind === GroupKind.Loan);
  const projects = activeProjects().filter((p) => loanGroups(p.id).length);
  const start = editing?.group ?? m().groups.get(groupId) ?? m().groups.get(localStorage.getItem('et.lastLoanGroup')) ?? loanGroups(projects[0]?.id)[0];
  if (!start || start.kind !== GroupKind.Loan) return toast('Make a loans group first: open a project and tap New group.', true);

  const person = personId ? m().people.get(personId) : null;
  const value = (v) => esc(v ?? '');
  const groupOptions = (pid, selected) => loanGroups(pid).map((g) => `<option value="${g.id}" ${g.id === selected ? 'selected' : ''}>${esc(g.name)}</option>`).join('');

  const borrowed = (editing?.direction ?? Direction.Borrowed) === Direction.Borrowed;

  const sheet = openSheet(`<form data-form="newloan" ${editing ? `data-loan="${editing.id}"` : ''}>
    <h2>${editing ? 'Edit loan' : 'New loan'}</h2><div class="subtitle" data-role="context"></div>
    <div class="field"><label>Which way?</label><select class="input" name="direction">
      <option value="${Direction.Borrowed}" ${borrowed ? 'selected' : ''}>I borrowed it: I owe them</option>
      <option value="${Direction.Lent}" ${borrowed ? '' : 'selected'}>I lent it: they owe me</option></select></div>
    <div class="field"><label>Who</label><input class="input" name="who" required autocomplete="off" placeholder="Pick below, or type a new name" value="${value(editing?.counterparty ?? person?.name)}">
      <div class="people-pick" data-role="people"></div></div>
    <div class="two" ${editing ? 'hidden' : ''}>
      <div class="field"><label>Project</label><select class="input" name="project">${(editing ? [start.project] : projects).map((p) =>
        `<option value="${p.id}" ${p.id === start.projectId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></div>
      <div class="field"><label>Group</label><select class="input" name="group">${groupOptions(start.projectId, start.id)}</select></div>
    </div>
    <div class="field"><label>What for?</label><input class="input" name="title" required autocomplete="off" placeholder="Rent deposit" value="${value(editing?.title)}"></div>
    <div class="two">
      <div class="field"><label>Amount</label><input class="input amount" name="amount" inputmode="decimal" required placeholder="0.00"
        value="${editing ? (editing.amount / 100).toFixed(2) : ''}"></div>
      <div class="field"><label>Date</label><input class="input" name="date" type="date" value="${editing ? dateValue(editing.occurredOn) : todayValue()}" required></div>
    </div>
    <div class="field"><label>Due <span class="opt">(optional)</span></label><input class="input" name="due" type="date" value="${editing?.dueDate ? dateValue(editing.dueDate) : ''}"></div>
    <div class="field"><label class="weigh"><input type="checkbox" name="movesCash" ${!editing || editing.movesCash ? 'checked' : ''}> The money went through my cash</label></div>
    <div class="field"><label>Note <span class="opt">(optional)</span></label><textarea class="input" name="note">${value(editing?.note)}</textarea></div>
    <div class="actions">${editing
      ? `<button type="button" class="btn danger" data-act="delete-loan" data-id="${editing.id}">${icon('close')}Delete</button>`
      : '<button type="button" class="btn" data-act="close">Cancel</button>'}
      <button class="btn primary" type="submit">${editing ? 'Save changes' : 'Add loan'}</button></div>
  </form>`);

  const form = sheet.querySelector('form');
  const context = () => {
    const p = m().projects.get(form.project.value);
    const borrowed = Number(form.direction.value) === Direction.Borrowed;
    sheet.querySelector('[data-role=context]').textContent = !p ? ''
      : !form.movesCash.checked ? `Kept out of your ${CASH_NAME[p.currency]} cash: it was paid straight to someone else.`
      : borrowed ? `Adds to your ${CASH_NAME[p.currency]} cash: the money came to you.`
      : `Comes off your ${CASH_NAME[p.currency]} cash: the money went to them.`;
  };
  context();
  drawPeoplePick(form);
  form.who.addEventListener('input', () => drawPeoplePick(form));
  form.project.addEventListener('change', () => { form.group.innerHTML = groupOptions(form.project.value, null); context(); });
  form.direction.addEventListener('change', context);
  form.movesCash.addEventListener('change', context);
}

/**
 * Everyone in People as names to tap under "Who", narrowed to those matching what is typed.
 * A name nobody has yet is said to be new: saving adds them to People.
 */
function drawPeoplePick(form) {
  const typed = normalizeName(form.who.value);
  const people = [...m().people.values()].sort((a, b) => a.name.localeCompare(b.name));
  const exact = people.some((p) => normalizeName(p.name) === typed);
  // Once a name is picked, everyone stays in view so another is one tap away.
  const shown = typed && !exact ? people.filter((p) => normalizeName(p.name).includes(typed)) : people;
  form.querySelector('[data-role=people]').innerHTML = shown.map((p) => `<button type="button" class="pick-chip ${normalizeName(p.name) === typed ? 'on' : ''}"
      data-act="pick-person" data-name="${esc(p.name)}">${esc(p.name)}</button>`).join('')
    + (typed && !exact ? `<span class="hint">New: ${esc(form.who.value.trim())} joins People when you save.</span>` : '')
    + (!people.length ? '<span class="hint">Nobody in People yet: type a name.</span>' : '');
}

function openAddPerson() {
  openSheet(`<form data-form="person">
    <h2>Add person</h2><div class="subtitle">Someone you lend to or borrow from. Their loans add up on their page.</div>
    <div class="field"><label>Name</label><input class="input" name="name" required autocomplete="off" placeholder="Name"></div>
    <div class="field"><label>Note <span class="opt">(optional)</span></label><input class="input" name="note" autocomplete="off" placeholder="A phone number, how they like to be paid"></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary" type="submit">Add</button></div>
  </form>`).querySelector('input[name=name]').focus();
}

async function submitAddPerson(form) {
  let changes;
  try {
    changes = addPerson(m(), { name: form.name.value, note: form.note.value });
  } catch (e) {
    return sheetProblem(form, e.message);
  }
  await save(changes, `Added ${changes[0].data.Name} to People.`);
}

async function submitNewLoan(form) {
  const amount = parseAmount(form.amount.value);
  if (!form.who.value.trim()) return sheetProblem(form, 'Say who the loan is with.');
  if (!form.title.value.trim()) return sheetProblem(form, 'Say what the loan was for.');
  if (!(amount > 0)) return sheetProblem(form, 'The amount has to be a number more than zero.');
  if (!form.group.value) return sheetProblem(form, 'Pick a loans group for it.');
  if (form.due.value && form.due.value < form.date.value) return sheetProblem(form, 'The due date is before the loan was made.');

  const group = m().groups.get(form.group.value);
  const direction = Number(form.direction.value);
  const editing = form.dataset.loan ? m().entryById.get(form.dataset.loan) : null;

  if (editing) {
    // Unchanged dates keep their time of day, so nothing shifts within its day.
    const keep = (input, ms) => (ms && input.value === dateValue(ms) ? ms : input.value ? dayToMs(input.value) : null);
    await save(updateLoan(m(), editing, {
      title: form.title.value, counterparty: form.who.value, direction, amount,
      occurredOn: keep(form.date, editing.occurredOn), dueDate: keep(form.due, editing.dueDate),
      note: form.note.value, movesCash: form.movesCash.checked,
    }), `Saved ${form.title.value.trim()}.`);
    return openLoan(editing.id);
  }

  localStorage.setItem('et.lastLoanGroup', group.id);
  await save(addLoan(m(), {
    groupId: group.id, title: form.title.value, counterparty: form.who.value, direction, amount,
    occurredOn: dayToMs(form.date.value), dueDate: form.due.value ? dayToMs(form.due.value) : null,
    note: form.note.value, movesCash: form.movesCash.checked,
  }), `${direction === Direction.Borrowed ? 'Borrowed' : 'Lent'} ${money(Math.round(amount * 100), group.project.currency)}: ${form.who.value.trim().split(/\s+/).join(' ')}.`);
}

async function openEntry(id) {
  const e = m().entryById.get(id);
  if (!e) return;
  const c = e.group.project.currency;
  const files = attachmentsOf(id);
  const sheet = openSheet(`<h2>${esc(e.title)}</h2>
    <div class="subtitle">${esc(e.group.name)} · ${dateFmt.format(new Date(e.occurredOn))}</div>
    <div>${moneyHtml(e.amount, c, 'big')}</div>
    ${e.payee ? `<div class="kv"><span>Paid to</span><span>${esc(e.payee)}</span></div>` : ''}
    ${e.tags.length ? `<div class="kv"><span>Tags</span><span class="tagline">${esc(e.tags.map((t) => `#${t}`).join(' '))}</span></div>` : ''}
    ${e.note ? `<p class="sec" style="white-space:pre-wrap">${esc(e.note)}</p>` : ''}
    <div data-role="files">${files.map((f) => `<div class="hint" data-hash="${f.hash}">${icon('clip', 's14')} ${esc(f.fileName)} · loading…</div>`).join('')}</div>
    ${e.loanPaymentId
      ? '<p class="hint">A loan repayment. It changes with its loan: open the loan to change or remove it.</p><div class="actions"><button class="btn" data-act="close">Close</button></div>'
      : `<div class="actions">
          <button class="btn danger" data-act="delete-entry" data-id="${e.id}">${icon('close')}Delete</button>
          <button class="btn primary" data-act="edit-entry" data-id="${e.id}">${icon('pencil')}Edit</button>
        </div>`}`);

  for (const f of files) {
    const slotEl = sheet.querySelector(`[data-hash="${f.hash}"]`);
    try {
      const blob = await store.getFile(f.hash);
      if (!blob) { slotEl.textContent = `${f.fileName}: not on the server yet. It uploads when the PC next syncs.`; continue; }
      const url = URL.createObjectURL(blob);
      slotEl.outerHTML = f.isImage
        ? `<img class="receipt" src="${url}" alt="${esc(f.fileName)}">`
        : `<a class="btn wide" style="margin-top:10px" href="${url}" target="_blank" rel="noopener">${icon('clip')}Open ${esc(f.fileName)}</a>`;
    } catch (err) {
      slotEl.textContent = `${f.fileName}: could not load (${err.message}).`;
    }
  }
}

function openLoan(id) {
  const l = m().entryById.get(id);
  if (!l) return;
  const c = l.group.project.currency;
  const settled = isSettled(l);
  openSheet(`<h2>${esc(l.title)}</h2>
    <div class="subtitle">${l.direction === Direction.Borrowed ? 'Borrowed from' : 'Lent to'} ${esc(l.counterparty)} · ${dateFmt.format(new Date(l.occurredOn))}</div>
    <div>${moneyHtml(remaining(l), c, 'big')} <span class="amt muted">left of ${esc(money(l.amount, c))}</span></div>
    ${bar(paidSoFar(l), l.amount)}
    ${l.dueDate ? `<div class="kv"><span>Due</span><span>${dateFmt.format(new Date(l.dueDate))}</span></div>` : ''}
    ${l.movesCash ? '' : '<div class="kv"><span>Cash</span><span>Not in cash</span></div>'}
    ${l.isClosed && remaining(l) > 0 ? `<div class="kv"><span>Settled</span><span>Without cash, ${esc(money(remaining(l), c))} unpaid</span></div>` : ''}
    ${l.note ? `<p class="sec">${esc(l.note)}</p>` : ''}
    <div class="section" style="margin-left:0"><span>${l.payments.length === 1 ? '1 repayment' : `${l.payments.length} repayments`}</span>
      ${l.payments.length ? '<span>Tap one to change it</span>' : ''}</div>
    <div class="card list">${[...l.payments].sort((a, b) => b.paidOn - a.paidOn).map((p) => `
      <button class="row" data-act="payment" data-id="${p.id}"><span class="main"><span class="title">${dateFmt.format(new Date(p.paidOn))}</span>${
        p.note || !p.movesCash ? `<span class="sub">${esc([p.movesCash ? null : 'Outside your cash', p.note].filter(Boolean).join(' · '))}</span>` : ''}</span>
        <span class="end">${moneyHtml(p.amount, c, 'row-amt')}</span></button>`).join('') || '<div class="empty">None yet.</div>'}</div>
    <div class="actions">
      <button class="btn" data-act="edit-loan" data-id="${l.id}">${icon('pencil')}Edit</button>
      ${settled ? '' : `<button class="btn" data-act="settle" data-id="${l.id}">${icon('check')}Settle</button>`}
      ${l.isClosed && remaining(l) > 0 ? `<button class="btn" data-act="reopen" data-id="${l.id}">Reopen</button>` : ''}
    </div>
    ${settled ? '' : `<button class="btn primary wide" style="margin-top:10px" data-act="repay" data-loan="${l.id}">${icon('plus')}Record repayment</button>`}`);
}

/**
 * Settling a loan: a repayment of what is left, through your cash; or, with the box ticked,
 * closed without cash, for money paid outside the app or a debt let go.
 */
function openSettle(id) {
  const l = m().entryById.get(id);
  if (!l) return;
  const c = l.group.project.currency;
  const left = money(remaining(l), c);
  const borrowed = l.direction === Direction.Borrowed;
  const cash = `your ${CASH_NAME[c]} cash`;
  openSheet(`<form data-form="settle" data-id="${l.id}">
    <h2>Settle ${esc(l.title)}?</h2>
    <div class="subtitle">${borrowed
      ? `A repayment of ${esc(left)} will be recorded today, taken from ${cash}, clearing the loan.`
      : `A repayment of ${esc(left)} will be recorded today, added to ${cash}, clearing the loan.`}</div>
    <label class="check-row"><input type="checkbox" name="withoutCash">
      <span><b>Settled another way: don't ${borrowed ? 'take it from' : 'add it to'} my cash</b>
        <span class="hint">${borrowed
          ? `Paid with money the app doesn't track, or ${esc(l.counterparty)} let it go. The loan closes with ${esc(left)} unpaid; nothing comes off ${cash} or is filed as spending.`
          : `Paid to you outside the app, or you let it go. The loan closes with ${esc(left)} unpaid; nothing is added to ${cash}.`}</span></span></label>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary" type="submit">Settle it</button></div>
  </form>`);
}

async function submitSettle(form) {
  const l = m().entryById.get(form.dataset.id);
  if (form.withoutCash.checked) {
    await save(setLoanClosed(l, true), `${l.title} is settled, without cash.`);
  } else {
    await save(settleLoan(m(), l), `${l.title} is settled.`);
  }
  openLoan(l.id);
}

/** One repayment, to change or take back: the PC's Edit and Delete on a repayment row. */
function openPayment(id) {
  const p = m().payments.find((x) => x.id === id);
  if (!p?.loan) return;
  const c = p.loan.group.project.currency;
  const sheet = openSheet(`<form data-form="payment" data-id="${p.id}">
    <h2>Repayment</h2><div class="subtitle" data-role="context"></div>
    <div class="two">
      <div class="field"><label>Amount (${SYMBOL[c]})</label><input class="input amount" name="amount" inputmode="decimal" required value="${(p.amount / 100).toFixed(2)}"></div>
      <div class="field"><label>Date</label><input class="input" name="date" type="date" value="${dateValue(p.paidOn)}" required></div>
    </div>
    <div class="field"><label class="weigh"><input type="checkbox" name="movesCash" ${p.movesCash ? 'checked' : ''}> <span data-role="cash-label"></span></label></div>
    <div class="field"><label>Note <span class="opt">(optional)</span></label><input class="input" name="note" value="${esc(p.note ?? '')}"></div>
    <div class="actions"><button type="button" class="btn danger" data-act="delete-payment" data-id="${p.id}">${icon('close')}Delete</button>
      <button class="btn primary" type="submit">Save changes</button></div>
  </form>`);

  const form = sheet.querySelector('form');
  const context = () => describeRepaymentCash(sheet, p.loan, form.movesCash.checked);
  context();
  form.movesCash.addEventListener('change', context);
}

async function submitPayment(form) {
  const p = m().payments.find((x) => x.id === form.dataset.id);
  const amount = parseAmount(form.amount.value);
  if (!(amount > 0)) return sheetProblem(form, 'A repayment has to be more than zero.');
  const paidOn = form.date.value === dateValue(p.paidOn) ? p.paidOn : dayToMs(form.date.value);
  await save(updateRepayment(m(), p, { amount, paidOn, note: form.note.value, movesCash: form.movesCash.checked }), 'Repayment saved.');
  openLoan(p.loan.id);
}

function openPerson(id) {
  const ledger = peopleLedgers(m()).find((l) => l.person.id === id);
  if (!ledger) return;
  openSheet(`<h2>${esc(ledger.person.name)}</h2>
    ${ledger.person.note ? `<div class="subtitle">${esc(ledger.person.note)}</div>` : '<div class="subtitle">Every loan with them</div>'}
    <div class="card list">${ledger.loans.map((l) => {
      const c = l.group.project.currency;
      const borrowed = l.direction === Direction.Borrowed;
      return `<button class="row" data-act="loan" data-id="${l.id}">
        <span class="main"><span class="title">${esc(l.title)}</span><span class="sub">${esc(l.group.project.name)} · ${borrowed ? 'you owe' : 'owed to you'}${isSettled(l) ? ' · settled' : ''}</span></span>
        <span class="end">${moneyHtml(remaining(l), c, `row-amt ${isSettled(l) ? 'muted' : borrowed ? 'bor' : 'lent'}`)}</span>
      </button>`;
    }).join('') || '<div class="empty">No loans with them yet.</div>'}</div>
    <div class="actions"><button class="btn" data-act="close">Close</button>
      <button class="btn primary" data-act="newloan" data-person="${ledger.person.id}">${icon('plus')}New loan</button></div>`);
}

// ---------- Projects and groups ----------

const KIND_NAME = ['Expenses', 'Loans', 'Conversions'];
const PERIOD_NAME = ['In total', 'Each week', 'Each month', 'Each year'];

/** Making a project, or (with `projectId`) changing one. Its currency is fixed once it has groups. */
function openProjectForm(projectId = null) {
  const editing = projectId ? m().projects.get(projectId) : null;
  const groupCount = editing ? [...m().groups.values()].filter((g) => g.projectId === editing.id).length : 0;
  const fixed = groupCount > 0;
  const sheet = openSheet(`<form data-form="project" ${editing ? `data-id="${editing.id}"` : ''}>
    <h2>${editing ? 'Edit project' : 'New project'}</h2>
    <div class="subtitle">${editing ? (groupCount ? `${groupCount === 1 ? '1 group' : `${groupCount} groups`} in it.` : 'No groups in it yet.')
      : 'A home, a trip, a business: it keeps its own groups and budgets, in one currency.'}</div>
    <div class="field"><label>Name</label><input class="input" name="name" required autocomplete="off" placeholder="Household" value="${esc(editing?.name ?? '')}"></div>
    <div class="field"><label>Currency</label><select class="input" name="currency" ${fixed ? 'disabled' : ''}>
      ${Currencies.map((c) => `<option value="${c}" ${c === (editing?.currency ?? Currencies[0]) ? 'selected' : ''}>${CODE[c]} · ${SYMBOL[c]}</option>`).join('')}</select>
      <div class="hint" data-role="cash"></div></div>
    <div class="field"><label>Colour</label>${colorPicker(editing?.colorHex ?? freeColor(activeProjects().map((p) => p.colorHex)))}</div>
    <div class="field"><label>Description <span class="opt">(optional)</span></label>
      <input class="input" name="description" autocomplete="off" placeholder="What it is for" value="${esc(editing?.description ?? '')}"></div>
    <div class="actions">${editing && !fixed
      ? `<button type="button" class="btn danger" data-act="delete-project" data-id="${editing.id}">${icon('close')}Delete</button>`
      : '<button type="button" class="btn" data-act="close">Cancel</button>'}
      <button class="btn primary" type="submit">${editing ? 'Save changes' : 'Make project'}</button></div>
  </form>`);

  const form = sheet.querySelector('form');
  const cash = () => {
    const c = Number(form.currency.value);
    sheet.querySelector('[data-role=cash]').textContent = fixed
      ? `Its groups count in ${CODE[c]}, so that stays.` : `Its expenses come off your ${CASH_NAME[c]} cash.`;
  };
  cash();
  form.currency.addEventListener('change', cash);
  if (!editing) form.name.focus();
}

async function submitProject(form) {
  const editing = form.dataset.id ? m().projects.get(form.dataset.id) : null;
  const values = {
    name: form.name.value, currency: Number(form.currency.value), colorHex: pickedColor(form, editing?.colorHex),
    description: form.description.value,
  };
  let changes;
  try {
    changes = editing ? updateProject(m(), editing, values) : addProject(m(), values);
  } catch (e) {
    return sheetProblem(form, e.message);
  }
  const { Name: name } = changes[0].data;
  await save(changes, editing ? `Saved ${name}.` : `Made ${name}. Add its first group next.`);
  if (!editing) location.hash = `#/p/${changes[0].id}`;
}

/** Adding a group to a project, or (with `groupId`) changing one. Its kind is fixed once it is made. */
function openGroupForm(projectId, groupId = null) {
  const editing = groupId ? m().groups.get(groupId) : null;
  const project = editing?.project ?? m().projects.get(projectId);
  if (!project) return;
  const repayments = !!editing && isRepaymentGroup(editing);
  const empty = !!editing && !m().entries.some((e) => e.groupId === editing.id) && !m().recurring.some((r) => r.groupId === editing.id);
  const other = Currencies.find((c) => c !== project.currency);
  // The period a budget has, or a month for a new one.
  const period = editing && (editing.budget !== null || editing.period !== Period.Total) ? editing.period : Period.Month;

  const sheet = openSheet(`<form data-form="group" data-project="${project.id}" ${editing ? `data-id="${editing.id}"` : ''}>
    <h2>${editing ? 'Edit group' : 'New group'}</h2>
    <div class="subtitle">In ${esc(project.name)}${editing ? ` · ${esc(repayments ? 'Loan repayments' : KIND_NAME[editing.kind] ?? '')}` : ''}</div>
    ${editing ? '' : `<div class="field"><label>What goes in it?</label><select class="input" name="kind">
      <option value="${GroupKind.Expense}">Expenses: things you pay for</option>
      <option value="${GroupKind.Loan}">Loans: money you borrow or lend</option>
      <option value="${GroupKind.Conversion}">Conversions: ${CODE[project.currency]} changed into ${CODE[other]}</option></select></div>`}
    <div class="field"><label>Name</label><input class="input" name="name" required autocomplete="off" placeholder="Groceries"
      value="${esc(editing?.name ?? '')}" ${repayments ? 'readonly' : ''}>
      ${repayments ? '<div class="hint">Repayments are filed here by this name, so it keeps it.</div>' : ''}</div>
    <div class="field"><label>Colour</label>${colorPicker(editing?.colorHex ?? freeColor(groupsOf(project.id).map((g) => g.colorHex)))}</div>
    <div class="two" data-role="budget">
      <div class="field"><label>Budget (${SYMBOL[project.currency]}) <span class="opt">(optional)</span></label>
        <input class="input amount" name="budget" inputmode="decimal" placeholder="None"
          value="${editing && editing.budget !== null ? (editing.budget / 100).toFixed(2) : ''}"></div>
      <div class="field"><label>Period</label><select class="input" name="period">${[Period.Month, Period.Week, Period.Year, Period.Total].map((p) =>
        `<option value="${p}" ${p === period ? 'selected' : ''}>${PERIOD_NAME[p]}</option>`).join('')}</select></div>
    </div>
    <div class="actions">${editing && empty
      ? `<button type="button" class="btn danger" data-act="delete-group" data-id="${editing.id}">${icon('close')}Delete</button>`
      : '<button type="button" class="btn" data-act="close">Cancel</button>'}
      <button class="btn primary" type="submit">${editing ? 'Save changes' : 'Add group'}</button></div>
  </form>`);

  // Only expense groups have a budget; "Loan payments" is filled in from repayments, so has none.
  const form = sheet.querySelector('form');
  const fit = () => {
    const kind = editing ? editing.kind : Number(form.kind.value);
    sheet.querySelector('[data-role=budget]').hidden = kind !== GroupKind.Expense || repayments;
    if (!editing) form.name.placeholder = ['Groceries', 'Loans', 'Currency exchange'][kind];
  };
  fit();
  form.kind?.addEventListener('change', fit);
  if (!editing) form.name.focus();
}

async function submitGroup(form) {
  const editing = form.dataset.id ? m().groups.get(form.dataset.id) : null;
  const project = m().projects.get(form.dataset.project);
  const typed = form.querySelector('[data-role=budget]').hidden ? '' : form.budget.value.trim();
  const budget = typed ? parseAmount(typed) : null;
  if (typed && !(budget > 0)) return sheetProblem(form, 'A budget has to be a number more than zero, or leave it empty.');

  const values = { name: form.name.value, colorHex: pickedColor(form, editing?.colorHex), budget, period: Number(form.period.value) };
  let changes;
  try {
    changes = editing ? updateGroup(m(), editing, values)
      : addGroup(m(), { ...values, projectId: project.id, kind: Number(form.kind.value) });
  } catch (e) {
    return sheetProblem(form, e.message);
  }
  const { Name: name } = changes[0].data;
  await save(changes, editing ? `Saved ${name}.` : `Added ${name} to ${project.name}.`);
}

/**
 * Takes in what changed elsewhere before something is deleted, so "there is nothing in it" is
 * not judged on an old picture. With no connection, it goes by what the phone has.
 */
async function catchUp() {
  if (DEMO || !api.isSignedIn()) return;
  try {
    await store.sync();
    await reload();
  } catch { /* offline */ }
}

// ---------- Money in, money out, corrections ----------

const SOURCE_LABEL = ['Received', 'Correction', 'Expense', 'Loan repaid', 'Paid to you', 'Conversion', 'Loan taken', 'Lent out'];

/** The money in and money out pages for one currency: everything that moved its cash. */
function renderCash(currency, incoming) {
  const rows = cashFlow(m(), currency, incoming);
  const total = Math.abs(rows.reduce((sum, r) => sum + r.amount, 0));
  const way = (label, dir, on) => `<button class="${on ? 'on' : ''}" data-go="#/cash/${currency}/${dir}">${label}</button>`;

  frame(`${incoming ? 'Money in' : 'Money out'} · ${CODE[currency]}`, `
    <section class="card pad" style="display:flex;justify-content:space-between;align-items:center;gap:12px">
      <div><div class="sec" style="font-size:13px">Total ${incoming ? 'in' : 'out'}, ${rows.length === 1 ? '1 movement' : `${rows.length} movements`}</div>
        <div class="amt big ${incoming ? 'pos' : ''}">${incoming ? '+' : '−'}${esc(money(total, currency))}</div></div>
      <div class="seg" role="group" aria-label="Which way">${way('In', 'in', incoming)}${way('Out', 'out', !incoming)}</div>
    </section>
    <div class="two" style="margin-top:12px">
      <button class="btn" data-act="moneyin" data-currency="${currency}">${icon('plus')}Money in</button>
      <button class="btn" data-act="correct" data-currency="${currency}">${icon('pencil')}Correct</button>
    </div>
    <div class="card list" style="margin-top:12px">${rows.map((r) => `
      <button class="row" data-act="cash-row" data-source="${r.source}" data-id="${r.id}">
        <span class="main"><span class="title">${esc(r.description)}</span>
          <span class="sub">${esc(shortFmt.format(new Date(r.occurredOn)))} · ${esc(SOURCE_LABEL[r.source])}${r.context ? ` · ${esc(r.context)}` : ''}</span></span>
        <span class="end"><span class="amt row-amt ${r.amount > 0 ? 'pos' : ''}">${r.amount > 0 ? '+' : '−'}${esc(money(Math.abs(r.amount), currency))}</span></span>
      </button>`).join('') || `<div class="empty">Nothing ${incoming ? 'in' : 'out'} yet.</div>`}</div>`, { back: '#/' });
}

/** Follows a row to what produced it, as the PC does; only money you recorded here can go from here. */
function openCashRow(source, id) {
  if (source === CashSource.Expense) return openEntry(id);
  if (source === CashSource.Conversion) return openConversion(null, id);
  if (source === CashSource.RepaymentMade || source === CashSource.RepaymentReceived) return openPayment(id);
  if (source === CashSource.LoanTaken || source === CashSource.LoanGiven) return openLoan(id);

  const salary = m().salary.payments.find((p) => p.cashId === id);
  if (salary) return openSalaryPayment(salary.id);

  const t = m().transactions.find((x) => x.id === id);
  if (!t) return;
  openSheet(`<h2>${esc(t.description)}</h2>
    <div class="subtitle">${esc(SOURCE_LABEL[source])} · ${esc(dateFmt.format(new Date(t.occurredOn)))}</div>
    <div>${moneyHtml(t.amount, t.currency, 'big')}</div>
    <div class="actions">
      <button class="btn danger" data-act="delete-cash" data-id="${t.id}">${icon('close')}Delete</button>
      <button class="btn" data-act="close">Close</button>
    </div>`);
}

/** Setting a balance to what you actually hold; the difference is filed as a correction. */
function openCorrect(currency) {
  const current = netPosition(m(), currency).cashOnHand;
  const sheet = openSheet(`<form data-form="correct" data-currency="${currency}">
    <h2>Correct your ${CASH_NAME[currency]} cash</h2>
    <div class="subtitle">The app has ${esc(money(current, currency))}. Type what you actually hold if that is wrong.</div>
    <div class="field"><label>What you hold (${SYMBOL[currency]})</label>
      <input class="input amount" name="amount" inputmode="text" required value="${(current / 100).toFixed(2)}"></div>
    <div class="field"><label>Why <span class="opt">(optional)</span></label><input class="input" name="reason" autocomplete="off" placeholder="Counted the wallet"></div>
    <p class="hint" data-role="effect"></p>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary" type="submit">Correct it</button></div>
  </form>`);

  const form = sheet.querySelector('form');
  const effect = () => {
    const amount = parseAmount(form.amount.value);
    const difference = Math.round(amount * 100) - current;
    sheet.querySelector('[data-role=effect]').textContent = Number.isNaN(amount) ? ''
      : difference === 0 ? 'Nothing changes.'
      : difference > 0 ? `Files +${money(difference, currency)} under money in as a correction.`
      : `Files ${money(difference, currency)} under money out as a correction.`;
  };
  effect();
  form.amount.addEventListener('input', effect);
}

async function submitCorrect(form) {
  const actual = parseAmount(form.amount.value);
  if (Number.isNaN(actual) || !form.amount.value.trim()) return sheetProblem(form, 'That needs to be a number.');
  const currency = Number(form.dataset.currency);
  const changes = correctCash(m(), { currency, actual, reason: form.reason.value });
  if (!changes.length) { closeSheet(); return toast('Nothing changes: that is what the app has.'); }
  await save(changes, `Your ${CASH_NAME[currency]} cash is now ${money(Math.round(actual * 100), currency)}.`);
}

// ---------- Repeating expenses ----------

/** "Every 2 weeks · next Mon 2 Nov", or why it is not next. */
function ruleLine(r) {
  const ended = r.endsOn && r.nextDueOn > r.endsOn;
  return `${frequencyText(r.unit, r.interval)} · ${!r.isActive ? 'paused' : ended ? 'ended' : `next ${dayFmt.format(new Date(r.nextDueOn))}`}`;
}

function renderRepeating(project) {
  const rules = rulesOf(project.id);
  const c = project.currency;
  frame('Repeating', `
    <div style="margin-bottom:12px"><button class="btn primary wide" data-act="rule-new" data-project="${project.id}">${icon('plus')}Add a repeating expense</button></div>
    <div class="card list">${rules.map((r) => `
      <button class="row" data-act="rule" data-id="${r.id}">
        <span class="main"><span class="title">${esc(r.title)}</span>
          <span class="sub">${esc(r.group?.name ?? '')} · ${esc(ruleLine(r))}</span></span>
        <span class="end">${moneyHtml(r.amount, c, `row-amt ${r.isActive ? '' : 'muted'}`)}</span>
      </button>`).join('') || '<div class="empty">Nothing repeating in this project yet.</div>'}</div>
    <p class="hint" style="margin:12px 4px">When one falls due, the phone books it the next time it syncs, or the PC does when it opens, whichever comes first.</p>`,
  { back: `#/p/${project.id}` });
}

function openRule(id) {
  const r = m().recurring.find((x) => x.id === id);
  if (!r) return;
  const c = r.group?.project?.currency ?? 0;
  openSheet(`<h2>${esc(r.title)}</h2>
    <div class="subtitle">${esc(r.group?.name ?? '')} · ${esc(frequencyText(r.unit, r.interval))}</div>
    <div>${moneyHtml(r.amount, c, 'big')}</div>
    <div class="kv"><span>Next</span><span>${r.isActive ? esc(dateFmt.format(new Date(r.nextDueOn))) : 'Paused'}</span></div>
    <div class="kv"><span>Started</span><span>${esc(dateFmt.format(new Date(r.startsOn)))}</span></div>
    ${r.endsOn ? `<div class="kv"><span>Ends</span><span>${esc(dateFmt.format(new Date(r.endsOn)))}</span></div>` : ''}
    ${r.note ? `<p class="sec">${esc(r.note)}</p>` : ''}
    <div class="actions">
      <button class="btn" data-act="rule-edit" data-id="${r.id}">${icon('pencil')}Edit</button>
      <button class="btn" data-act="rule-pause" data-id="${r.id}">${r.isActive ? 'Pause' : 'Resume'}</button>
    </div>
    <div class="actions" style="margin-top:8px">
      <button class="btn danger" data-act="rule-delete" data-id="${r.id}">${icon('close')}Delete</button>
      ${r.isActive ? `<button class="btn" data-act="rule-skip" data-id="${r.id}">Skip the next one</button>` : ''}
    </div>`);
}

/** Adding a rule in a project, or (with `ruleId`) changing one: its start stays, as on the PC; its group can move within the project. */
function openRuleForm(projectId, ruleId = null) {
  const editing = ruleId ? m().recurring.find((x) => x.id === ruleId) : null;
  const pid = editing?.group?.projectId ?? projectId;
  const project = m().projects.get(pid);
  const groups = groupsOf(pid).filter((g) => g.kind === GroupKind.Expense && !isRepaymentGroup(g));
  if (!editing && !groups.length) return toast('Make an expense group in this project first.', true);
  // A rule may sit in a group the list leaves out (the PC lets it): it stays a choice.
  if (editing?.group && !groups.includes(editing.group)) groups.unshift(editing.group);
  const value = (v) => esc(v ?? '');
  const unit = editing?.unit ?? RecurrenceUnit.Month;

  openSheet(`<form data-form="rule" data-project="${pid}" ${editing ? `data-id="${editing.id}"` : ''}>
    <h2>${editing ? 'Edit repeating expense' : 'New repeating expense'}</h2>
    <div class="subtitle">In ${esc(project.name)}. Already booked entries stay as they are.</div>
    <div class="field"><label>Group</label><select class="input" name="group">${groups.map((g) =>
      `<option value="${g.id}" ${g.id === editing?.groupId ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select>
      ${editing ? '<div class="hint" data-role="move"></div>' : ''}</div>
    <div class="field"><label>What is it?</label><input class="input" name="title" required autocomplete="off" placeholder="Rent" value="${value(editing?.title)}"></div>
    <div class="field"><label>Amount (${SYMBOL[project.currency]})</label><input class="input amount" name="amount" inputmode="decimal" required placeholder="0.00"
      value="${editing ? (editing.amount / 100).toFixed(2) : ''}"></div>
    <div class="two">
      <div class="field"><label>Every</label><input class="input" name="interval" type="number" inputmode="numeric" min="1" value="${editing?.interval ?? 1}"></div>
      <div class="field"><label>&nbsp;</label><select class="input" name="unit">${['Day(s)', 'Week(s)', 'Month(s)', 'Year(s)'].map((label, u) =>
        `<option value="${u}" ${u === unit ? 'selected' : ''}>${label}</option>`).join('')}</select></div>
    </div>
    <div class="two">
      ${editing ? '' : `<div class="field"><label>First on</label><input class="input" name="starts" type="date" value="${todayValue()}" required></div>`}
      <div class="field"><label>Ends <span class="opt">(optional)</span></label><input class="input" name="ends" type="date" value="${editing?.endsOn ? dateValue(editing.endsOn) : ''}"></div>
    </div>
    <div class="field"><label>Note <span class="opt">(optional)</span></label><input class="input" name="note" value="${value(editing?.note)}"></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button>
      <button class="btn primary" type="submit">${editing ? 'Save changes' : 'Add it'}</button></div>
  </form>`);

  if (editing) {
    const form = document.querySelector('form[data-form=rule]');
    form.group.addEventListener('change', () => {
      const to = m().groups.get(form.group.value);
      form.querySelector('[data-role=move]').textContent = to && to.id !== editing.groupId
        ? `From now on it books into ${to.name}. What it already booked stays in ${editing.group?.name ?? 'its old group'}.`
        : '';
    });
  }
}

async function submitRule(form) {
  const amount = parseAmount(form.amount.value);
  const interval = Number(form.interval.value);
  if (!form.title.value.trim()) return sheetProblem(form, 'Say what it is.');
  if (!(amount > 0)) return sheetProblem(form, 'The amount has to be a number more than zero.');
  if (!(Number.isInteger(interval) && interval >= 1)) return sheetProblem(form, 'It has to repeat at least every 1.');
  const editing = form.dataset.id ? m().recurring.find((x) => x.id === form.dataset.id) : null;
  const starts = editing ? editing.startsOn : dayToMs(form.starts.value);
  // An end date means through the end of that day.
  const endsOn = form.ends.value ? dayToMs(form.ends.value) + 86_399_000 : null;
  if (endsOn !== null && endsOn < starts) return sheetProblem(form, 'It ends before it starts.');

  const values = {
    title: form.title.value, amount, unit: Number(form.unit.value), interval, endsOn, note: form.note.value, groupId: form.group.value,
  };
  if (editing) {
    await save(updateRule(editing, values), `Saved ${values.title.trim()}.`);
    return openRule(editing.id);
  }
  await save(addRule({ ...values, startsOn: starts }), `Added ${values.title.trim()}.`);
}

// ---------- Conversions ----------

/** Recording money changed into the other currency, or (with `entryId`) changing one. */
function openConversion(groupId, entryId = null) {
  const editing = entryId ? m().entryById.get(entryId) : null;
  const group = editing?.group ?? m().groups.get(groupId)
    ?? [...m().groups.values()].find((g) => g.kind === GroupKind.Conversion && !g.archived && g.project && !g.project.archived);
  if (!group) return toast('Make a conversion group first: open a project and tap New group.', true);
  const from = group.project.currency;
  const into = editing?.exchangedCurrency ?? Currencies.find((c) => c !== from);
  const value = (v) => esc(v ?? '');

  const sheet = openSheet(`<form data-form="conversion" data-group="${group.id}" data-into="${into}" ${editing ? `data-entry="${editing.id}"` : ''}>
    <h2>${editing ? 'Edit conversion' : 'Record a conversion'}</h2>
    <div class="subtitle">${esc(group.name)} · ${CODE[from]} into ${CODE[into]}</div>
    <div class="field"><label>What for?</label><input class="input" name="title" required autocomplete="off" placeholder="Cash for the trip" value="${value(editing?.title)}"></div>
    <div class="two">
      <div class="field"><label>Out (${SYMBOL[from]})</label><input class="input amount" name="amount" inputmode="decimal" required placeholder="0.00"
        value="${editing ? (editing.amount / 100).toFixed(2) : ''}"></div>
      <div class="field"><label>In (${SYMBOL[into]})</label><input class="input amount" name="exchanged" inputmode="decimal" required placeholder="0.00"
        value="${editing?.exchangedAmount ? (editing.exchangedAmount / 100).toFixed(2) : ''}"></div>
    </div>
    <div class="hint" data-role="rate"></div>
    <div class="two">
      <div class="field"><label>Date</label><input class="input" name="date" type="date" value="${editing ? dateValue(editing.occurredOn) : todayValue()}" required></div>
      <div class="field"><label>Quoted rate <span class="opt">(optional)</span></label><input class="input amount" name="rate" inputmode="decimal"
        placeholder="1 ${CODE[from]} =" value="${editing?.quotedRate ?? ''}"></div>
    </div>
    <div class="field"><label>Converted with <span class="opt">(optional)</span></label><input class="input" name="payee" autocomplete="off" placeholder="Bureau on the corner" value="${value(editing?.payee)}"></div>
    <div class="field"><label>Note <span class="opt">(optional)</span></label><input class="input" name="note" value="${value(editing?.note)}"></div>
    <div class="actions">${editing
      ? `<button type="button" class="btn danger" data-act="delete-entry" data-id="${editing.id}">${icon('close')}Delete</button>`
      : '<button type="button" class="btn" data-act="close">Cancel</button>'}
      <button class="btn primary" type="submit">${editing ? 'Save changes' : 'Record it'}</button></div>
  </form>`);

  // What it actually came to, beside the rate quoted, as the PC shows it.
  const form = sheet.querySelector('form');
  const rate = () => {
    const out = parseAmount(form.amount.value);
    const got = parseAmount(form.exchanged.value);
    const quoted = parseAmount(form.rate.value);
    sheet.querySelector('[data-role=rate]').textContent = out > 0 && got > 0
      ? `That works out at 1 ${CODE[from]} = ${(got / out).toFixed(2)} ${CODE[into]}${quoted > 0 ? `; you were quoted ${quoted}.` : '.'}`
      : `Comes off your ${CASH_NAME[from]} cash and onto your ${CASH_NAME[into]} cash.`;
  };
  rate();
  for (const input of [form.amount, form.exchanged, form.rate]) input.addEventListener('input', rate);
}

async function submitConversion(form) {
  const amount = parseAmount(form.amount.value);
  const exchanged = parseAmount(form.exchanged.value);
  const quoted = form.rate.value.trim() ? parseAmount(form.rate.value) : null;
  if (!form.title.value.trim()) return sheetProblem(form, 'Give the conversion a name.');
  if (!(amount > 0)) return sheetProblem(form, 'The amount out has to be a number more than zero.');
  if (!(exchanged > 0)) return sheetProblem(form, 'Say how much arrived in the other currency.');
  if (quoted !== null && !(quoted > 0)) return sheetProblem(form, 'A rate has to be more than zero, or leave it blank.');

  const editing = form.dataset.entry ? m().entryById.get(form.dataset.entry) : null;
  const occurredOn = editing && form.date.value === dateValue(editing.occurredOn) ? editing.occurredOn : dayToMs(form.date.value);
  const values = {
    title: form.title.value, amount, exchangedAmount: exchanged, exchangedCurrency: Number(form.dataset.into),
    quotedRate: quoted, occurredOn, payee: form.payee.value, note: form.note.value,
  };
  await save(editing ? updateConversion(editing, values) : addConversion({ ...values, groupId: form.dataset.group }),
    editing ? `Saved ${values.title.trim()}.` : `Recorded ${values.title.trim()}.`);
}

// ---------- Salary ----------

const SNOOZE = 'et.salarySnooze';
const salaryJob = (id) => m().salary.jobs.find((j) => j.id === id);
const thisMonth = () => monthKey(Date.now());
const monthName = (month) => monthLabel(month).split(' ')[0];

/** "Full-time, Minijob · October: 1 of 2 in" for the home screen. */
function salarySummary() {
  const { jobs } = m().salary;
  if (!jobs.length) return 'Set up your jobs: asks each payday';
  const month = thisMonth();
  const done = jobs.filter((j) => j.payments.some((p) => p.month === month)).length;
  return `${jobs.map((j) => j.name).join(', ')} · ${monthName(month)}: ${done} of ${jobs.length} in`;
}

function renderSalary() {
  const { jobs } = m().salary;
  const month = thisMonth();
  const due = salaryDue(m());
  frame('Salary', `${jobs.map((j) => {
    const filed = j.payments.some((p) => p.month === month);
    const waiting = due.filter((d) => d.job === j).map((d) => d.month);
    if (!filed && !waiting.includes(month)) waiting.push(month); // before payday: can still be filed early
    return `<div class="section"><span>${esc(j.name)}</span>
      <button class="linkish" data-act="salary-job" data-id="${j.id}">${icon('pencil', 's14')} Payday ${j.payday}${j.tracksHours ? ' · hours' : ''}</button></div>
      <div class="card list">
        ${waiting.map((wm) => `<button class="row" data-act="salary-ask" data-id="${j.id}" data-month="${wm}">
          <span class="glyph">${icon('plus')}</span><span class="main"><span class="title">File ${esc(monthName(wm))}'s salary</span>
          <span class="sub">${wm < month ? 'Missed: its payday has passed' : due.some((d) => d.job === j && d.month === wm) ? 'Payday has come' : `Payday is the ${j.payday}.`}</span></span></button>`).join('')}
        ${j.payments.map((p) => {
          const note = salaryNote(j, p.month, p.amount, p.hours);
          return `<button class="row" data-act="salary-payment" data-id="${p.id}">
            <span class="main"><span class="title">${esc(monthLabel(p.month))}</span>${note ? `<span class="sub">${esc(note)}</span>` : ''}</span>
            <span class="end">${moneyHtml(p.amount, j.currency, 'row-amt')}</span></button>`;
        }).join('') || '<div class="empty">Nothing filed yet.</div>'}
      </div>`;
  }).join('')}
    ${jobs.length ? '' : '<div class="empty">Add your jobs: each asks once a month, on its payday, whether the salary stayed the same.</div>'}
    <div style="margin-top:12px"><button class="btn wide" data-act="salary-job">${icon('plus')}Add a job</button></div>
    <p class="hint" style="margin:12px 4px">Each salary goes onto your cash as money in, so the PC sees it too, with the comparison in its description.</p>`,
  { back: '#/' });
}

/** Adding or changing a job: its name, currency, payday, and whether it asks for hours. */
function openSalaryJob(id) {
  const job = id ? salaryJob(id) : null;
  const first = !job && !m().salary.jobs.length;
  openSheet(`<form data-form="salary-job" ${job ? `data-id="${job.id}"` : ''}>
    <h2>${job ? 'Edit job' : 'Add a job'}</h2><div class="subtitle">On its payday each month the app asks about this salary.</div>
    <div class="field"><label>Name</label><input class="input" name="name" required autocomplete="off" placeholder="${first ? 'Full-time' : 'Minijob'}" value="${esc(job?.name ?? '')}"></div>
    <div class="two">
      <div class="field"><label>Paid in</label><select class="input" name="currency">
        ${Currencies.map((c) => `<option value="${c}" ${c === (job?.currency ?? 0) ? 'selected' : ''}>${CODE[c]} · ${SYMBOL[c]}</option>`).join('')}</select></div>
      <div class="field"><label>Payday (day of month)</label><input class="input" name="payday" type="number" inputmode="numeric" min="1" max="31" required value="${job?.payday ?? ''}" placeholder="28"></div>
    </div>
    <div class="field"><label class="weigh"><input type="checkbox" name="tracksHours" ${job?.tracksHours ? 'checked' : ''}> Ask for the hours I worked (for a minijob)</label></div>
    <div class="actions">${job
      ? `<button type="button" class="btn danger" data-act="delete-salary-job" data-id="${job.id}">${icon('close')}Delete</button>`
      : '<button type="button" class="btn" data-act="close">Cancel</button>'}
      <button class="btn primary" type="submit">${job ? 'Save' : 'Add job'}</button></div>
  </form>`);
}

async function submitSalaryJob(form) {
  const payday = Number(form.payday.value);
  if (!form.name.value.trim()) return sheetProblem(form, 'Give the job a name.');
  if (!(payday >= 1 && payday <= 31)) return sheetProblem(form, 'The payday is a day of the month, 1 to 31.');
  const values = { name: form.name.value, currency: Number(form.currency.value), payday, tracksHours: form.tracksHours.checked };
  const job = form.dataset.id ? salaryJob(form.dataset.id) : null;
  await save(job ? updateSalaryJob(job, values) : addSalaryJob(m(), values), job ? 'Saved.' : `Added ${values.name.trim()}.`);
}

/**
 * The monthly question for one job: did the salary stay the same, go up, or go down? Same
 * files last month's amount; up or down asks for the new one. The first month just asks.
 */
function openSalaryPrompt(jobId, { asked = false, month = thisMonth() } = {}) {
  const job = salaryJob(jobId);
  if (!job) return;
  const last = job.payments.find((p) => p.month < month) ?? null;
  const c = job.currency;
  const missed = month < thisMonth();
  const sheet = openSheet(`<form data-form="salary" data-job="${job.id}" data-month="${month}" data-mode="${last ? '' : 'amount'}" ${asked ? 'data-asked="1"' : ''}>
    <h2>${esc(job.name)} salary${missed ? `, ${esc(monthName(month))}` : ''}</h2>
    ${missed ? `<div class="hint" style="margin-bottom:6px">Its payday passed without it being filed.</div>` : ''}
    <div class="subtitle">${esc(monthLabel(month))}${last ? ` · last was ${esc(money(last.amount, c))} in ${esc(monthLabel(last.month))}` : ''}</div>
    ${job.tracksHours ? `<div class="field"><label>Hours worked in ${esc(monthName(month))}</label>
      <input class="input amount" name="hours" inputmode="decimal" required placeholder="0" value="${last?.hours ?? ''}"></div>` : ''}
    ${last ? `<div class="field"><label>Did it stay the same?</label></div>
      <div class="choices" data-role="ask">
        <button type="button" class="choice" data-act="salary-same"><span class="glyph">${icon('check')}</span>
          <span><b>Stayed the same</b><span>File ${esc(money(last.amount, c))}</span></span></button>
        <button type="button" class="choice" data-act="salary-change" data-mode="up"><span class="glyph">${icon('in')}</span>
          <span><b>It went up</b><span>Type the new amount</span></span></button>
        <button type="button" class="choice" data-act="salary-change" data-mode="down"><span class="glyph">${icon('out')}</span>
          <span><b>It went down</b><span>Type the new amount</span></span></button>
      </div>` : ''}
    <div data-role="amount" ${last ? 'hidden' : ''}>
      <div class="field"><label>${last ? 'How much is it now?' : `How much was ${esc(monthName(month))}'s salary?`} (${SYMBOL[c]})</label>
        <input class="input amount" name="amount" inputmode="decimal" placeholder="0.00"></div>
      <div class="hint" data-role="preview"></div>
    </div>
    <div class="actions"><button type="button" class="btn" data-act="salary-later" data-id="${job.id}" data-month="${month}">${missed ? 'Ask me later' : 'Not paid yet'}</button>
      <button class="btn primary" type="submit" ${last ? 'hidden' : ''}>File it</button></div>
  </form>`);

  const form = sheet.querySelector('form');
  const preview = () => {
    const amount = parseAmount(form.amount.value);
    const hours = form.hours ? parseAmount(form.hours.value) : null;
    sheet.querySelector('[data-role=preview]').textContent = amount > 0 ? salaryNote(job, month, Math.round(amount * 100), hours) : '';
  };
  form.amount.addEventListener('input', preview);
  form.hours?.addEventListener('input', preview);
}

async function submitSalary(form) {
  const job = salaryJob(form.dataset.job);
  const month = form.dataset.month;
  const last = job.payments.find((p) => p.month < month) ?? null;
  const mode = form.dataset.mode;
  const hours = form.hours ? parseAmount(form.hours.value) : null;
  if (job.tracksHours && !(hours > 0)) return sheetProblem(form, `How many hours did you work in ${monthName(month)}?`);

  const amount = mode === 'same' ? last.amount / 100 : parseAmount(form.amount.value);
  if (!(amount > 0)) return sheetProblem(form, 'The salary has to be a number more than zero.');
  if (mode === 'up' && amount * 100 <= last.amount) return sheetProblem(form, `That is not more than last time (${money(last.amount, job.currency)}). Did it go down?`);
  if (mode === 'down' && amount * 100 >= last.amount) return sheetProblem(form, `That is not less than last time (${money(last.amount, job.currency)}). Did it go up?`);

  await save(addSalary(job, { month, amount, hours, paidOn: Date.now() }),
    `Filed ${money(Math.round(amount * 100), job.currency)} from ${job.name}.`);
  if (form.dataset.asked) askSalary(); // the next job's question, if one is waiting
}

/** A filed salary, to correct or remove. */
function openSalaryPayment(id) {
  const p = m().salary.payments.find((x) => x.id === id);
  const job = p && salaryJob(p.jobId);
  if (!job) return;
  openSheet(`<form data-form="salary-payment" data-id="${p.id}">
    <h2>${esc(job.name)} · ${esc(monthLabel(p.month))}</h2><div class="subtitle">${esc(salaryNote(job, p.month, p.amount, p.hours) || 'The first one filed')}</div>
    <div class="two">
      <div class="field"><label>Amount (${SYMBOL[job.currency]})</label><input class="input amount" name="amount" inputmode="decimal" required value="${(p.amount / 100).toFixed(2)}"></div>
      ${job.tracksHours ? `<div class="field"><label>Hours</label><input class="input amount" name="hours" inputmode="decimal" value="${p.hours ?? ''}"></div>` : ''}
    </div>
    <div class="actions"><button type="button" class="btn danger" data-act="delete-salary" data-id="${p.id}">${icon('close')}Delete</button>
      <button class="btn primary" type="submit">Save changes</button></div>
  </form>`);
}

async function submitSalaryPayment(form) {
  const p = m().salary.payments.find((x) => x.id === form.dataset.id);
  const amount = parseAmount(form.amount.value);
  if (!(amount > 0)) return sheetProblem(form, 'The salary has to be a number more than zero.');
  await save(updateSalary(m(), salaryJob(p.jobId), p, { amount, hours: form.hours ? parseAmount(form.hours.value) : null }), 'Saved.');
}

function snoozed() {
  try { return JSON.parse(localStorage.getItem(SNOOZE) || '{}'); } catch { return {}; }
}

/** Asks about the first job whose payday has come, unless something else is open or it was put off today. */
function askSalary() {
  if (!state.model || state.sheet) return;
  const today = dateValue(Date.now());
  const off = snoozed();
  const next = salaryDue(m()).find((d) => off[`${d.job.id}:${d.month}`] !== today);
  if (next) openSalaryPrompt(next.job.id, { asked: true, month: next.month });
}

// ---------- Shopping list ----------

const SHOP_CURRENCY = 'et.shopCurrency';

const LIST_NAME = ['Germany', 'Egypt'];

/** Which list is open: the euro one (Germany) or the pound one (Egypt), as last left. */
function shopCurrency() {
  try { return Number(localStorage.getItem(SHOP_CURRENCY) ?? 0) || 0; } catch { return 0; }
}

/** "Germany: 3 of 12 in the basket · Egypt: 8 items" for the home screen. */
function shoppingSummary() {
  const lists = [0, 1].map((c) => {
    const items = m().shopping.items.filter((i) => i.currency === c);
    if (!items.length) return null;
    const inBasket = items.filter((i) => i.current);
    return `${LIST_NAME[c]}: ${inBasket.length ? `${inBasket.length} of ${items.length} in the basket` : `${items.length} items`}`;
  }).filter(Boolean);
  return lists.length ? lists.join(' · ') : 'One list for Germany, one for Egypt';
}

function basketTotal(inBasket) {
  const sums = new Map();
  for (const i of inBasket) sums.set(i.current.currency, (sums.get(i.current.currency) ?? 0) + i.current.price);
  return [...sums].map(([c, cents]) => money(cents, c)).join(' + ') || money(0, shopCurrency());
}

/** "€2.49 · 500 g · €4.98/kg", for what is in the basket or was paid last time. */
function purchaseLine(p) {
  if (!p) return '';
  const kg = perKg(p);
  return [money(p.price, p.currency), p.grams ? `${p.grams} g` : null, kg ? `${money(kg, p.currency)}/kg` : null]
    .filter(Boolean).join(' · ');
}

function shoppingRow(item) {
  const inBasket = !!item.current;
  const sub = inBasket
    ? `${purchaseLine(item.current)}${item.current.note ? ` · ${item.current.note}` : ''}`
    : item.last ? `Last time ${purchaseLine(item.last)}` : (item.byWeight ? 'Sold by weight' : '');
  return `<div class="row shop ${inBasket ? 'done' : ''}">
    <span class="tick">${inBasket ? icon('check', 's14') : ''}</span>
    <button class="main bare" data-act="shop-item" data-id="${item.id}">
      <span class="title">${esc(item.name)}${item.byWeight ? ` ${icon('scale', 's14 muted')}` : ''}</span>
      ${sub ? `<span class="sub">${esc(sub)}</span>` : ''}
    </button>
    ${inBasket
      ? `<button class="btn small" data-act="shop-undo" data-id="${item.id}">Undo</button>`
      : `<button class="btn small primary" data-act="shop-buy" data-id="${item.id}">Bought</button>`}
  </div>`;
}

function renderShopping() {
  const currency = shopCurrency();
  const items = m().shopping.items.filter((i) => i.currency === currency);
  const toBuy = items.filter((i) => !i.current);
  const inBasket = items.filter((i) => i.current);

  frame(`Shopping · ${LIST_NAME[currency]}`, `
    <section class="card pad">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px">
        <div>
          <div class="sec" style="font-size:13px">In the basket${items.length ? `, ${inBasket.length} of ${items.length}` : ''}</div>
          <div class="amt mid">${esc(basketTotal(inBasket))}</div>
        </div>
        <div class="seg" role="group" aria-label="Which list">
          ${[0, 1].map((c) => `<button class="${c === currency ? 'on' : ''}" data-act="shop-currency" data-currency="${c}"
            aria-label="${LIST_NAME[c]} list">${LIST_NAME[c]} ${SYMBOL[c]}</button>`).join('')}
        </div>
      </div>
    </section>

    <form class="card pad addrow" data-form="shop-add" style="margin-top:12px">
      <input class="input" name="name" placeholder="Add an item" autocomplete="off" required>
      <label class="weigh"><input type="checkbox" name="byWeight"> By weight</label>
      <button class="btn primary" type="submit" aria-label="Add">${icon('plus')}</button>
    </form>

    ${toBuy.length ? `<div class="section"><span>To buy</span><span>${toBuy.length}</span></div>
      <div class="card list">${toBuy.map(shoppingRow).join('')}</div>` : ''}
    ${inBasket.length ? `<div class="section"><span>In the basket</span><span>${inBasket.length}</span></div>
      <div class="card list">${inBasket.map(shoppingRow).join('')}</div>
      <button class="btn wide" style="margin-top:14px" data-act="shop-next">${icon('refresh')}Start the next trip</button>
      <p class="hint" style="margin:8px 4px 0">Empties the basket. Each item keeps what you paid, to show next time.</p>` : ''}
    ${items.length ? '' : `<div class="empty">Add the things you usually buy in ${LIST_NAME[currency]}, priced in ${SYMBOL[currency]}. Tick "By weight" for fruit, vegetables, cheese: those ask for grams too, and show the price per kg.</div>`}
  `, { back: '#/' });
}

function openBuy(id) {
  const item = m().shopping.items.find((i) => i.id === id);
  if (!item) return;
  const currency = item.currency;
  const sheet = openSheet(`<form data-form="shop-buy" data-id="${item.id}">
    <h2>${esc(item.name)}</h2>
    <div class="subtitle">${item.last ? `Last time ${esc(purchaseLine(item.last))}` : 'Into the basket'}</div>
    <div class="${item.byWeight ? 'two' : ''}">
      <div class="field"><label>Price (${SYMBOL[currency]})</label>
        <input class="input amount" name="price" inputmode="decimal" required placeholder="${item.last ? (item.last.price / 100).toFixed(2) : '0.00'}"></div>
      ${item.byWeight ? `<div class="field"><label>Weight (grams)</label>
        <input class="input amount" name="grams" inputmode="numeric" placeholder="${item.last?.grams ?? 500}"></div>` : ''}
    </div>
    ${item.byWeight ? '<p class="hint" data-role="perkg" style="margin-top:-6px">&nbsp;</p>' : ''}
    <div class="field"><label>Note <span class="opt">(optional)</span></label>
      <input class="input" name="note" autocomplete="off" placeholder="${item.byWeight ? 'Loose, on offer, organic…' : 'Brand, size, on offer…'}"></div>
    <div class="actions"><button type="button" class="btn" data-act="close">Cancel</button><button class="btn primary" type="submit">In the basket</button></div>
  </form>`);

  const form = sheet.querySelector('form');
  if (item.byWeight) {
    const show = () => {
      const price = Math.round(parseAmount(form.price.value) * 100);
      const grams = Number(form.grams.value);
      sheet.querySelector('[data-role=perkg]').textContent =
        price > 0 && grams > 0 ? `${money(Math.round((price * 1000) / grams), currency)} per kg` : '\u00a0';
    };
    form.price.addEventListener('input', show);
    form.grams.addEventListener('input', show);
  }
  form.price.focus();
}

async function submitBuy(form) {
  const item = m().shopping.items.find((i) => i.id === form.dataset.id);
  const price = parseAmount(form.price.value);
  if (!(price >= 0) || form.price.value.trim() === '') return sheetProblem(form, 'Type what it cost.');
  const grams = form.grams ? Number(form.grams.value) : null;
  if (form.grams && form.grams.value.trim() && !(grams > 0)) return sheetProblem(form, 'The weight has to be a number of grams.');
  await save(buyShoppingItem(item, { price, grams, note: form.note.value }),
    `${item.name} is in the basket.`);
}

function openShoppingItem(id) {
  const item = m().shopping.items.find((i) => i.id === id);
  if (!item) return;
  openSheet(`<form data-form="shop-edit" data-id="${item.id}">
    <h2>${esc(item.name)}</h2><div class="subtitle">${item.history.length === 1 ? 'Bought once' : `Bought ${item.history.length} times`}</div>
    <div class="field"><label>Name</label><input class="input" name="name" required value="${esc(item.name)}"></div>
    <label class="weigh" style="margin-bottom:14px"><input type="checkbox" name="byWeight" ${item.byWeight ? 'checked' : ''}> Sold by weight: ask for grams, show price per kg</label>
    ${item.history.length ? `<div class="flabel">What it cost</div><div class="card list">${item.history.map((p) => `
      <div class="row"><span class="main"><span class="title">${esc(purchaseLine(p))}</span>
        <span class="sub">${dateFmt.format(new Date(p.boughtAt))}${p.note ? ` · ${esc(p.note)}` : ''}</span></span></div>`).join('')}</div>` : ''}
    <div class="actions">
      <button type="button" class="btn danger" data-act="shop-delete" data-id="${item.id}">${icon('close')}Remove</button>
      <button class="btn primary" type="submit">Save</button>
    </div>
  </form>`);
}

// ---------- Apple Pay shortcut ----------

const CAPTURE_KEY = 'et.captureKey';

function copyRow(label, value, act) {
  return `<div class="field" style="margin-top:14px"><label>${esc(label)}</label>
    <div style="display:flex;gap:8px">
      <input class="input" readonly value="${esc(value)}" style="font-family:var(--mono);font-size:13px">
      <button class="btn" data-act="${act}" style="flex:none">Copy</button>
    </div></div>`;
}

function renderShortcut() {
  let key = null;
  try { key = localStorage.getItem(CAPTURE_KEY); } catch { /* private mode */ }
  const step = (n, html) => `<li style="margin-bottom:12px">${html}</li>`;
  const b = (t) => `<b>${esc(t)}</b>`;

  const v = (t) => `<b class="tagline">${esc(t)}</b>`; // a variable you pick in Shortcuts

  frame('Apple Pay shortcut', `
    <section class="card pad">
      <p style="margin-top:0">Pay with Apple Pay and two quick lists pop up: which group it goes in, then what it was. The shop is kept as who was paid. It reaches the PC on its next sync.</p>
      <p class="hint" style="margin-bottom:0">Only payments made with a card in Wallet trigger it. The group and title you used last time at a shop come first.</p>
    </section>

    <div class="section"><span>1 · Your capture key</span></div>
    <section class="card pad">
      ${key
        ? `${copyRow('Capture key', key, 'copy-key')}
           <p class="hint">Like a password for this one job: it can add expenses and read your group names, nothing else. Making a new key stops the old one working.</p>
           <button class="btn wide" data-act="new-key">${icon('refresh')}Make a new key</button>`
        : `<p class="hint" style="margin-top:0">The shortcut uses it instead of your password.</p>
           <button class="btn primary wide" data-act="new-key">${icon('key')}Make a capture key</button>`}
      ${copyRow('Address', api.CAPTURE_URL, 'copy-url')}
    </section>

    <div class="section"><span>2 · What it was: your quick list</span></div>
    <section class="card pad">
      <div class="people-pick" style="margin-top:0">${m().quickTitles.map((t) => `<span class="pick-chip title-chip">${esc(t.name)}
        <button type="button" data-act="title-delete" data-name="${esc(t.name)}" aria-label="Remove ${esc(t.name)}">${icon('close', 's14')}</button></span>`).join('')}</div>
      <form class="addrow" data-form="title-add" style="margin-top:12px;display:flex;gap:8px">
        <input class="input" name="name" autocomplete="off" placeholder="Add one: Pharmacy, Coffee…">
        <button class="btn primary" type="submit" style="flex:none">Add</button>
      </form>
      <p class="hint" style="margin-bottom:0">The second pop-up offers these, then ${esc('＋ Something new…')}: a title typed there joins this list too.</p>
    </section>

    <div class="section"><span>3 · Make the automation</span></div>
    <section class="card pad"><ol style="margin:0;padding-left:20px;line-height:1.5">
      ${step(1, `Open ${b('Shortcuts')} → ${b('Automation')} → ${b('+')} → ${b('Wallet')}. Pick the cards to watch and leave the categories and merchants on ${b('Any')}. Choose ${b('Run Immediately')}, then ${b('Next')} → ${b('New Blank Automation')}.`)}
      ${step(1, `Optional, for when there is no signal, right at the top: an empty ${b('Text')}, ${b('Set Variable')} ${b('Online')} to it, then ${b('Repeat')} ${b('6')} times, and inside it ${b('If')} ${b('Online')} ${b('does not have any value')}: ${b('Get Current IP Address')} (${b('External')}), ${b('Set Variable')} ${b('Online')} to it, then another ${b('If')} ${b('Online')} ${b('does not have any value')}: ${b('Wait')} ${b('10')} seconds. After ${b('End Repeat')}: ${b('If')} ${b('Online')} ${b('does not have any value')}: ${b('Show Notification')} "Not filed: no internet" with ${v('Amount')} and ${v('Merchant')}, then ${b('Stop This Shortcut')}.`)}
      ${step(2, `${b('Get Contents of URL')}: paste the ${b('Address')}; ${b('Method')} ${b('POST')}, ${b('Request Body')} ${b('JSON')}, with Text fields
        ${b('key')} = your capture key, ${b('amount')} = ${v('Amount')}, ${b('merchant')} = ${v('Merchant')} (both from ${b('Shortcut Input')}).`)}
      ${step(3, `${b('Split Text')} the ${v('Contents of URL')} by ${b('New Lines')}, then ${b('Choose from List')} with the prompt "Which group?" (${b('Select Multiple')} off), then ${b('Set Variable')} ${b('Group')} to ${v('Selected Item')}.`)}
      ${step(4, `Another ${b('Get Contents of URL')} like the first one, with Text fields ${b('key')}, ${b('merchant')} = ${v('Merchant')}, and ${b('list')} = ${b('titles')}.`)}
      ${step(5, `${b('Split Text')} by ${b('New Lines')}, ${b('Choose from List')} with the prompt "What was it?", then ${b('Set Variable')} ${b('Title')} to ${v('Selected Item')}.`)}
      ${step(6, `For ${esc('＋ Something new…')}: ${b('If')} ${v('Title')} ${b('contains')} ${b('Something new')}: ${b('Ask for Input')} "What was it?", then ${b('Set Variable')} ${b('Title')} to ${v('Provided Input')}. ${b('End If')}.`)}
      ${step(7, `A last ${b('Get Contents of URL')} like the first one, with Text fields ${b('key')}, ${b('amount')} = ${v('Amount')}, ${b('merchant')} = ${v('Merchant')}, ${b('card')} = ${v('Card or Pass')}, ${b('choice')} = ${v('Group')}, ${b('title')} = ${v('Title')}.`)}
      ${step(8, `${b('Show Notification')} with that last ${v('Contents of URL')}. It says what was filed, and if Wallet sent no shop name.`)}
    </ol>
    <p class="hint" style="margin-bottom:0">Dismissing a list files nothing. If a payment does not show up, the notification says why. The optional wait is for no signal at the till: test it once in Airplane Mode.</p></section>`, { back: '#/' });
}

async function copy(text, what) {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${what} copied.`);
  } catch {
    toast(`Could not copy. Press and hold the ${what.toLowerCase()} to copy it.`, true);
  }
}

function openAccount() {
  openSheet(`<h2>Sync</h2>
    <div class="subtitle">Signed in as ${esc(api.userEmail())}</div>
    ${state.syncError ? `<div class="problem">${esc(state.syncError)}</div>` : ''}
    <div class="kv"><span>Last sync</span><span>${esc(ago(state.lastSync))}</span></div>
    <div class="kv"><span>Waiting to be sent</span><span>${state.pending ? `${state.pending} changes` : 'Nothing'}</span></div>
    <p class="hint">It syncs when the app opens, after you add something, and every minute while it is open. The PC syncs on its own, too.</p>
    <div class="card list" style="margin-top:14px">
      <button class="row" data-go="#/shortcut"><span class="glyph">${icon('key')}</span>
        <span class="main"><span class="title">Apple Pay shortcut</span><span class="sub">File a payment the moment you pay</span></span>
        ${icon('chev', 'chev s14')}</button>
    </div>
    <div class="actions">
      <button class="btn danger" data-act="signout">${icon('signout')}Sign out</button>
      <button class="btn primary" data-act="syncnow">${icon('refresh')}Sync now</button>
    </div>`);
}

// ---------- Events ----------

document.addEventListener('click', async (event) => {
  const go = event.target.closest('[data-go]');
  if (go) { closeSheet(); location.hash = go.dataset.go; return; }

  const el = event.target.closest('[data-act]');
  if (!el) return;
  const { act } = el.dataset;
  const handlers = {
    add: openAdd,
    close: closeSheet,
    expense: () => openExpense(el.dataset.group),
    moneyin: () => openMoneyIn(el.dataset.currency),
    correct: () => openCorrect(Number(el.dataset.currency)),
    'cash-row': () => openCashRow(Number(el.dataset.source), el.dataset.id),
    'delete-cash': async () => {
      const t = m().transactions.find((x) => x.id === el.dataset.id);
      if (!t || !confirm(`Delete ${t.description}? ${money(Math.abs(t.amount), t.currency)} ${t.amount > 0 ? 'comes off' : 'goes back onto'} your ${CASH_NAME[t.currency]} cash.`)) return;
      await save(deleteCashRow(m(), t.id), 'Deleted.');
    },
    repay: () => openRepay(el.dataset.loan),
    newloan: () => openNewLoan(el.dataset.group, el.dataset.person),
    'edit-loan': () => openNewLoan(null, null, el.dataset.id),
    'add-person': openAddPerson,
    rule: () => openRule(el.dataset.id),
    'rule-new': () => openRuleForm(el.dataset.project),
    'rule-edit': () => openRuleForm(null, el.dataset.id),
    'rule-skip': async () => {
      const r = m().recurring.find((x) => x.id === el.dataset.id);
      if (!r || !confirm(`Skip ${r.title} on ${dateFmt.format(new Date(r.nextDueOn))}? Nothing is booked for it.`)) return;
      const next = advanceDue(r.nextDueOn, r.unit, r.interval);
      await save(skipRule(r), `Skipped. The next one is ${dateFmt.format(new Date(next))}.`);
      openRule(r.id);
    },
    'rule-pause': async () => {
      const r = m().recurring.find((x) => x.id === el.dataset.id);
      if (!r) return;
      await save(setRuleActive(r, !r.isActive), r.isActive ? `${r.title} is paused.` : `${r.title} is back on.`);
      openRule(r.id);
    },
    'rule-delete': async () => {
      const r = m().recurring.find((x) => x.id === el.dataset.id);
      if (!r || !confirm(`Delete ${r.title}? It stops repeating; entries it already booked stay.`)) return;
      await save(deleteRule(r), `Deleted ${r.title}.`);
    },
    conversion: () => openConversion(null, el.dataset.id),
    'conversion-new': () => openConversion(el.dataset.group),
    'pick-person': () => {
      const form = el.closest('form');
      form.who.value = el.dataset.name;
      drawPeoplePick(form);
    },
    payment: () => openPayment(el.dataset.id),
    settle: () => openSettle(el.dataset.id),
    reopen: async () => {
      const l = m().entryById.get(el.dataset.id);
      await save(setLoanClosed(l, false), `${l.title} is open again: ${money(remaining(l), l.group.project.currency)} owed.`);
      openLoan(l.id);
    },
    'delete-loan': async () => {
      const l = m().entryById.get(el.dataset.id);
      if (!l || !confirm(`Delete ${l.title}? The loan and every repayment recorded against it go too, on the PC as well.`)) return;
      await save(deleteLoan(m(), l), `Deleted ${l.title}.`);
    },
    'delete-payment': async () => {
      const p = m().payments.find((x) => x.id === el.dataset.id);
      if (!p || !confirm(`Delete the ${money(p.amount, p.loan.group.project.currency)} repayment? The loan shows that much outstanding again`
        + (p.movesCash ? ', the cash comes back, and its entry in Loan payments goes with it.' : '. Your cash stays as it is: it never went through it.'))) return;
      await save(deleteRepayment(m(), p), 'Repayment deleted.');
      openLoan(p.loan.id);
    },
    'salary-job': () => openSalaryJob(el.dataset.id),
    'salary-ask': () => openSalaryPrompt(el.dataset.id, { month: el.dataset.month }),
    'salary-payment': () => openSalaryPayment(el.dataset.id),
    'salary-same': () => {
      const form = el.closest('form');
      form.dataset.mode = 'same';
      form.requestSubmit();
    },
    'salary-change': () => {
      const form = el.closest('form');
      form.dataset.mode = el.dataset.mode;
      form.querySelector('[data-role=ask]').hidden = true;
      form.querySelector('[data-role=amount]').hidden = false;
      form.querySelector('[type=submit]').hidden = false;
      form.amount.focus();
    },
    'salary-later': () => {
      const off = snoozed();
      off[`${el.dataset.id}:${el.dataset.month}`] = dateValue(Date.now());
      try { localStorage.setItem(SNOOZE, JSON.stringify(off)); } catch { /* private mode */ }
      const asked = el.closest('form')?.dataset.asked;
      closeSheet();
      toast('Asking again tomorrow.');
      if (asked) askSalary();
    },
    'delete-salary-job': async () => {
      const job = salaryJob(el.dataset.id);
      if (!job || !confirm(`Delete ${job.name} and its salary list? The money it paid stays in your cash.`)) return;
      await save(deleteSalaryJob(job), `Deleted ${job.name}.`);
    },
    'delete-salary': async () => {
      const p = m().salary.payments.find((x) => x.id === el.dataset.id);
      if (!p || !confirm(`Delete ${monthLabel(p.month)}'s salary? It comes off your cash too.`)) return;
      await save(deleteSalary(p), 'Deleted.');
    },
    entry: () => openEntry(el.dataset.id),
    loan: () => openLoan(el.dataset.id),
    person: () => openPerson(el.dataset.id),
    'project-new': () => openProjectForm(),
    'project-edit': () => openProjectForm(el.dataset.id),
    'group-new': () => openGroupForm(el.dataset.project),
    'group-edit': () => openGroupForm(null, el.dataset.id),
    'delete-project': async () => {
      const p = m().projects.get(el.dataset.id);
      if (!p || !confirm(`Delete ${p.name}? It has no groups, so nothing else goes with it.`)) return;
      await catchUp();
      let changes;
      try { changes = deleteProject(m(), p); } catch (e) { closeSheet(); return toast(e.message, true); }
      await save(changes, `Deleted ${p.name}.`);
      location.hash = '#/';
    },
    'delete-group': async () => {
      const g = m().groups.get(el.dataset.id);
      if (!g || !confirm(`Delete ${g.name}? Nothing has been filed in it.`)) return;
      await catchUp();
      let changes;
      try { changes = deleteGroup(m(), g); } catch (e) { closeSheet(); return toast(e.message, true); }
      await save(changes, `Deleted ${g.name}.`);
      location.hash = `#/p/${g.projectId}`;
    },
    account: openAccount,
    forgot: () => renderForgot(),
    tosignin: () => renderSignIn(),
    syncnow: async () => { closeSheet(); await syncNow(); },
    unpick: () => { pickedFiles.splice(Number(el.dataset.index), 1); drawThumbs(el.closest('.sheet')); },
    unkeep: () => { keptFiles.splice(Number(el.dataset.index), 1); drawThumbs(el.closest('.sheet')); },
    'edit-entry': () => openExpense(null, el.dataset.id),
    'shop-buy': () => openBuy(el.dataset.id),
    'shop-item': () => openShoppingItem(el.dataset.id),
    'shop-undo': async () => {
      const item = m().shopping.items.find((i) => i.id === el.dataset.id);
      if (item) await save(unbuyShoppingItem(item), `${item.name} is back on the list.`);
    },
    'shop-next': async () => {
      if (!confirm('Start the next trip? The basket empties; what you paid is kept as each item\'s last price.')) return;
      await save(startNextTrip(m(), shopCurrency()), `Ready for the next trip in ${LIST_NAME[shopCurrency()]}.`);
    },
    'shop-delete': async () => {
      const item = m().shopping.items.find((i) => i.id === el.dataset.id);
      if (item && confirm(`Remove ${item.name} from the list, with its price history?`)) {
        await save(deleteShoppingItem(item), `Removed ${item.name}.`);
      }
    },
    'shop-currency': () => {
      try { localStorage.setItem(SHOP_CURRENCY, el.dataset.currency); } catch { /* private mode */ }
      render();
    },
    'copy-key': () => copy(localStorage.getItem(CAPTURE_KEY) ?? '', 'Capture key'),
    'title-delete': async () => {
      if (!confirm(`Take ${el.dataset.name} off the list? Expenses already filed keep it.`)) return;
      await save(deleteQuickTitle(m(), el.dataset.name), `Removed ${el.dataset.name}.`);
    },
    'copy-url': () => copy(api.CAPTURE_URL, 'Address'),
    'new-key': async () => {
      let had = null;
      try { had = localStorage.getItem(CAPTURE_KEY); } catch { /* private mode */ }
      if (had && !confirm('Make a new key? The shortcut stops working until you paste the new one into it.')) return;
      if (DEMO) return toast('Not in the demo.', true);
      try {
        const key = await api.createCaptureKey();
        localStorage.setItem(CAPTURE_KEY, key);
        render();
        toast('Capture key made. Copy it into the shortcut.');
      } catch (e) {
        toast(`Could not make a key: ${e.message}`, true);
      }
    },
    'delete-entry': async () => {
      const entry = m().entryById.get(el.dataset.id);
      if (!entry || !confirm(`Delete ${entry.title}? Its receipts go with it, on the PC too.`)) return;
      await save(deleteExpense(m(), entry), `Deleted ${entry.title}.`);
    },
    signout: async () => {
      if (state.pending && !confirm(`${state.pending} changes have not been sent yet and will be lost. Sign out anyway?`)) return;
      closeSheet();
      await api.signOut();
      await store.forgetEverything();
      state.model = null;
      render();
    },
  };
  await handlers[act]?.();
});

document.addEventListener('submit', async (event) => {
  const form = event.target.closest('form[data-form]');
  if (!form) return;
  event.preventDefault();
  const button = form.querySelector('[type=submit]');
  button.disabled = true;
  try {
    if (form.dataset.form === 'signin') {
      try {
        await api.signIn(form.email.value, form.password.value);
      } catch (e) {
        return renderSignIn(e.message);
      }
      await store.useAccount(api.userId());
      await reload();
      await syncNow({ quiet: true });
      if (state.syncError) toast(`Could not sync: ${state.syncError}`, true);
      return;
    }
    if (form.dataset.form === 'forgot') {
      try {
        await api.requestPasswordReset(form.email.value);
        renderForgot(`If ${form.email.value.trim()} has an account, a link is on its way. Check your inbox, and your spam folder.`);
      } catch (e) {
        renderForgot('', e.message);
      }
      return;
    }
    if (form.dataset.form === 'newpassword') {
      if (form.password.value !== form.again.value) return renderNewPassword('The two passwords are not the same.');
      try {
        await api.setPassword(form.password.value);
      } catch (e) {
        return renderNewPassword(e.message);
      }
      await store.useAccount(api.userId());
      await reload();
      toast('Password changed. You are signed in.');
      syncNow({ quiet: true });
      return;
    }
    if (form.dataset.form === 'shop-add') {
      const name = form.name.value.trim();
      if (!name) return;
      await save(addShoppingItem(m(), { name, byWeight: form.byWeight.checked, currency: shopCurrency() }),
        `Added ${name} to the ${LIST_NAME[shopCurrency()]} list.`);
      document.querySelector('form[data-form=shop-add] input[name=name]')?.focus();
      return;
    }
    if (form.dataset.form === 'shop-buy') return await submitBuy(form);
    if (form.dataset.form === 'shop-edit') {
      const item = m().shopping.items.find((i) => i.id === form.dataset.id);
      if (!form.name.value.trim()) return sheetProblem(form, 'Give it a name.');
      await save(updateShoppingItem(item, { name: form.name.value, byWeight: form.byWeight.checked }), 'Saved.');
      return;
    }
    if (form.dataset.form === 'expense') await submitExpense(form);
    if (form.dataset.form === 'moneyin') await submitMoneyIn(form);
    if (form.dataset.form === 'correct') await submitCorrect(form);
    if (form.dataset.form === 'settle') await submitSettle(form);
    if (form.dataset.form === 'repay') await submitRepay(form);
    if (form.dataset.form === 'newloan') await submitNewLoan(form);
    if (form.dataset.form === 'payment') await submitPayment(form);
    if (form.dataset.form === 'person') await submitAddPerson(form);
    if (form.dataset.form === 'rule') await submitRule(form);
    if (form.dataset.form === 'conversion') await submitConversion(form);
    if (form.dataset.form === 'project') await submitProject(form);
    if (form.dataset.form === 'group') await submitGroup(form);
    if (form.dataset.form === 'title-add') {
      let changes;
      try { changes = addQuickTitle(m(), form.name.value); } catch (e) { return toast(e.message, true); }
      await save(changes, `Added ${form.name.value.trim()}.`);
    }
    if (form.dataset.form === 'salary-job') await submitSalaryJob(form);
    if (form.dataset.form === 'salary') await submitSalary(form);
    if (form.dataset.form === 'salary-payment') await submitSalaryPayment(form);
  } catch (e) {
    sheetProblem(form, `Could not save that: ${e.message}`);
  } finally {
    if (button.isConnected) button.disabled = false;
  }
});

window.addEventListener('hashchange', () => { closeSheet(); render(); window.scrollTo(0, 0); });
// Back in the app: catch up, then ask about any salary whose payday has come.
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow({ quiet: true }).finally(askSalary); });
window.addEventListener('online', () => syncNow({ quiet: true }));
setInterval(() => { if (document.visibilityState === 'visible') syncNow({ quiet: true }); }, 60_000);

// ---------- Start ----------

(async () => {
  if (DEMO) {
    demoRows = (await (await fetch('test/fixture.json')).json()).rows;
    state.lastSync = new Date().toISOString();
    await reload();
    await bookRepeating();
    return askSalary();
  }
  if ('serviceWorker' in navigator) {
    // A new version took over while the app was open: reload once so every file is the new one.
    const hadWorker = Boolean(navigator.serviceWorker.controller);
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadWorker && !reloaded) { reloaded = true; location.reload(); }
    });
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
  }

  // Arriving from a password reset email: signed in by the link, now choose the password.
  const recovery = api.acceptRecoveryLink(location.hash);
  if (recovery) {
    history.replaceState(null, '', location.pathname);
    if (recovery.error) return renderForgot('', `That link did not work: ${recovery.error}. Ask for a new one.`);
    return renderNewPassword();
  }

  if (!api.isSignedIn()) return renderSignIn();
  await store.useAccount(api.userId());
  await reload();
  syncNow({ quiet: true }).finally(askSalary);
})();

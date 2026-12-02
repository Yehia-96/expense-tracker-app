// Rows the phone creates, written exactly as the desktop stores them: every column present,
// ids as upper-case GUIDs, money in cents, dates as .NET ticks (strings), flags as 0/1.
// test/writes.test.mjs checks the column sets against rows the desktop wrote.
import { msToTicks, GroupKind, Direction, Period, money, remaining, previousSalary, salaryChange, advanceDue, netPosition } from './calc.js';

export const LOAN_PAYMENT_GROUP = Object.freeze({ name: 'Loan payments', icon: 'Receipt', colorHex: '#F0A868' });

export const newId = () => crypto.randomUUID().toUpperCase();
export const toCents = (amount) => Math.round(Number(amount) * 100);

const nowTicks = () => msToTicks(Date.now());

/** Splits "food, coffee #treat" into tag names the way the desktop does: lower case, no '#'. */
export function parseTags(text) {
  return [...new Set((text || '').split(/[\s,;]+/).map((t) => t.replace(/^#+/, '').toLowerCase()).filter(Boolean))];
}

function expenseRow({ id, groupId, title, amountCents, occurredOn, payee, note, loanPaymentId = null }) {
  return {
    Id: id,
    Amount: amountCents,
    Counterparty: null,
    CreatedAt: nowTicks(),
    Direction: null,
    DueDate: null,
    EntryType: 'Expense',
    ExchangedAmount: null,
    ExchangedCurrency: null,
    GroupId: groupId,
    IsClosed: null,
    LoanPaymentId: loanPaymentId,
    MovesCash: null,
    Note: note?.trim() ? note.trim() : null,
    OccurredOn: msToTicks(occurredOn),
    Payee: payee?.trim() ? payee.trim() : null,
    PersonId: null,
    QuotedRate: null,
    RecurringRuleId: null,
    Title: title.trim(),
    UpdatedAt: null,
  };
}

/**
 * A new expense, with its tags and any receipts already stored on the phone.
 * `files`: [{ hash, fileName, mediaType, size, isImage }].
 */
export function addExpense(model, { groupId, title, amount, occurredOn, payee, note, tags, files = [] }) {
  const id = newId();
  const changes = [{ tbl: 'Entries', id, data: expenseRow({ id, groupId, title, amountCents: toCents(amount), occurredOn, payee, note }) }];

  changes.push(...tagChanges(model, id, parseTags(tags)));
  changes.push(...attachmentRows(id, files));
  return changes;
}

/**
 * Brings an entry's tags to `names`: links the ones it lacks (making a tag the first time a
 * name is used, as the desktop does) and unlinks the ones it no longer has.
 */
function tagChanges(model, entryId, names) {
  const changes = [];
  const byName = new Map((model.rawTags ?? []).map((t) => [t.Name, t.Id]));
  const linked = (model.entryTagRows ?? []).filter((et) => et.EntryId === entryId);
  const wanted = new Set();

  for (const name of names) {
    let tagId = byName.get(name);
    if (!tagId) {
      tagId = newId();
      byName.set(name, tagId);
      changes.push({ tbl: 'Tags', id: tagId, data: { Id: tagId, Name: name, ColorHex: '#8B93A7' } });
    }
    wanted.add(tagId);
    if (!linked.some((et) => et.TagId === tagId)) {
      changes.push({ tbl: 'EntryTags', id: `${entryId}:${tagId}`, data: { EntryId: entryId, TagId: tagId } });
    }
  }

  for (const et of linked.filter((x) => !wanted.has(x.TagId))) {
    changes.push({ tbl: 'EntryTags', id: `${entryId}:${et.TagId}`, data: null });
  }

  return changes;
}

function attachmentRows(entryId, files) {
  const changes = [];
  for (const f of files) {
    const attachmentId = newId();
    changes.push({
      tbl: 'Attachments', id: attachmentId, data: {
        Id: attachmentId, EntryId: entryId, FileName: f.fileName, ContentHash: f.hash, MediaType: f.mediaType,
        SizeBytes: f.size, IsImage: f.isImage ? 1 : 0, AddedAt: nowTicks(),
      },
    });
  }
  return changes;
}

/**
 * An edited expense. Starts from the row as stored, so columns the phone does not show (a
 * conversion's amounts, anything a later desktop version adds) come through untouched.
 * `removeAttachments`: ids of receipts to drop; `files`: new receipts already on the phone.
 */
export function updateExpense(model, entry, {
  groupId, title, amount, occurredOn, payee, note, tags, files = [], removeAttachments = [],
}) {
  if (entry.loanPaymentId) throw new Error('A repayment entry follows its loan; change the repayment instead.');

  const data = {
    ...entry.raw,
    GroupId: groupId,
    Title: title.trim(),
    Amount: toCents(amount),
    OccurredOn: msToTicks(occurredOn),
    Payee: payee?.trim() ? payee.trim() : null,
    Note: note?.trim() ? note.trim() : null,
    UpdatedAt: nowTicks(),
  };

  return [
    { tbl: 'Entries', id: entry.id, data },
    ...tagChanges(model, entry.id, parseTags(tags)),
    ...attachmentRows(entry.id, files),
    ...removeAttachments.map((id) => ({ tbl: 'Attachments', id, data: null })),
  ];
}

/**
 * Deletes an expense with its tag links and receipts. The desktop would remove those by
 * cascade anyway; saying so outright keeps the phone's own copy right before the next sync.
 */
export function deleteExpense(model, entry) {
  if (entry.loanPaymentId) throw new Error('A repayment entry follows its loan; delete the repayment instead.');
  return removeEntry(model, entry.id);
}

/** An entry with its tag links and receipts, which the desktop removes with it by cascade. */
function removeEntry(model, entryId) {
  return [
    { tbl: 'Entries', id: entryId, data: null },
    ...(model.entryTagRows ?? []).filter((et) => et.EntryId === entryId)
      .map((et) => ({ tbl: 'EntryTags', id: `${entryId}:${et.TagId}`, data: null })),
    ...model.attachments.filter((a) => a.entryId === entryId).map((a) => ({ tbl: 'Attachments', id: a.id, data: null })),
  ];
}

/** Money arriving, filed in the cash ledger as Received. */
export function addMoneyIn({ currency, amount, description, occurredOn }) {
  const id = newId();
  return [{
    tbl: 'CashTransactions', id, data: {
      Id: id, Currency: currency, Amount: toCents(amount), Description: description.trim(),
      OccurredOn: msToTicks(occurredOn), CreatedAt: nowTicks(), Kind: 0,
    },
  }];
}

/**
 * Corrects a balance to what you actually hold, as the desktop's SetCashBalanceAsync: the
 * difference is filed in the ledger, so the history still adds up to the figure on the card.
 * Nothing to file when the balance is already right.
 */
export function correctCash(model, { currency, actual, reason }) {
  const delta = toCents(actual) - netPosition(model, currency).cashOnHand;
  if (delta === 0) return [];
  const id = newId();
  return [{
    tbl: 'CashTransactions', id, data: {
      Id: id, Currency: currency, Amount: delta, Description: reason?.trim() ? reason.trim() : 'Balance corrected by hand',
      OccurredOn: nowTicks(), CreatedAt: nowTicks(), Kind: 1,
    },
  }];
}

/** Removes money in or a correction. A salary's money takes its line in the job's list with it, as on the PC. */
export function deleteCashRow(model, transactionId) {
  return [
    { tbl: 'CashTransactions', id: transactionId, data: null },
    ...model.salary.payments.filter((p) => p.cashId === transactionId).map((p) => ({ tbl: 'SalaryPayments', id: p.id, data: null })),
  ];
}

/**
 * The project's "Loan payments" group: one made earlier in `changes`, the one it has (brought
 * back if archived, as the desktop does), or a new one added to `changes`.
 */
function repaymentGroupId(model, projectId, changes) {
  const isIt = (projectOf, name) => projectOf === projectId && name === LOAN_PAYMENT_GROUP.name;
  const made = changes.find((c) => c.tbl === 'Groups' && c.data && isIt(c.data.ProjectId, c.data.Name));
  if (made) return made.id;

  const existing = [...model.groups.values()].find((g) => isIt(g.projectId, g.name));
  if (existing) {
    if (existing.archived) changes.push({ tbl: 'Groups', id: existing.id, data: { ...existing.raw, IsArchived: 0 } });
    return existing.id;
  }

  const groupId = newId();
  changes.push({
    tbl: 'Groups', id: groupId, data: groupRow({
      id: groupId, projectId, name: LOAN_PAYMENT_GROUP.name, kind: GroupKind.Expense, icon: LOAN_PAYMENT_GROUP.icon,
      colorHex: LOAN_PAYMENT_GROUP.colorHex, sortOrder: nextGroupOrder(model, projectId),
    }),
  });
  return groupId;
}

/** The expense entry that files a repayment of borrowed money as spending (the desktop's mirror). */
function repaymentEntry(model, { projectId, title, counterparty }, payment, changes) {
  const entryId = newId();
  return {
    tbl: 'Entries', id: entryId, data: expenseRow({
      id: entryId, groupId: repaymentGroupId(model, projectId, changes), title: `Repaid: ${title}`,
      amountCents: payment.amount, occurredOn: payment.paidOn, payee: counterparty, note: payment.note,
      loanPaymentId: payment.id,
    }),
  };
}

const mirrorOf = (model, paymentId) => model.expenses.find((e) => e.loanPaymentId === paymentId) ?? null;
const loanFacts = (loan) => ({ projectId: loan.group.projectId, title: loan.title, counterparty: loan.counterparty });

/**
 * Repayments that did not go through your cash (phone only, for now): a row per repayment,
 * keyed by its id, in a table of its own. The desktop skips tables it does not know, so its
 * LoanPayments rows stay exactly as it writes them; it still counts these in its cash until it
 * learns the table too.
 */
export const OUTSIDE_CASH = 'RepaymentsOutsideCash';

const outsideCashRow = (paymentId) => ({
  tbl: OUTSIDE_CASH, id: paymentId, data: { Id: paymentId, PaymentId: paymentId, CreatedAt: nowTicks() },
});

/**
 * A repayment against a loan. Through your cash (`movesCash`, the default), paying back money
 * you borrowed is also filed as an expense in the project's "Loan payments" group, made here if
 * the project has none yet, as the desktop's LoanService does. Being paid back is cash arriving,
 * and files no expense. Outside your cash, only the loan goes down: no expense, no cash.
 */
export function addRepayment(model, { loan, amount, paidOn, note, movesCash = true }) {
  const payment = { id: newId(), amount: toCents(amount), paidOn, note: note?.trim() ? note.trim() : null };
  const changes = [{
    tbl: 'LoanPayments', id: payment.id, data: {
      Id: payment.id, LoanEntryId: loan.id, Amount: payment.amount, PaidOn: msToTicks(paidOn),
      Note: payment.note, CreatedAt: nowTicks(),
    },
  }];

  if (!movesCash) changes.push(outsideCashRow(payment.id));
  else if (loan.direction === Direction.Borrowed) changes.push(repaymentEntry(model, loanFacts(loan), payment, changes));
  return changes;
}

/** Settles a loan in one step: a repayment of exactly what is left, as the desktop's Settle does. */
export function settleLoan(model, loan, paidOn = Date.now()) {
  const left = remaining(loan);
  if (left <= 0) return [];
  return addRepayment(model, { loan, amount: left / 100, paidOn, note: 'Settled in full' });
}

/**
 * Closes a loan by hand, or opens it again, as the desktop's SetLoanClosedAsync: settled
 * without cash, for money paid outside the app or a debt let go. No repayment and no expense:
 * the cash stays as it is, and what was left stops counting as owed.
 */
export function setLoanClosed(loan, closed) {
  return [{ tbl: 'Entries', id: loan.id, data: { ...loan.raw, IsClosed: closed ? 1 : 0, UpdatedAt: nowTicks() } }];
}

/**
 * A repayment changed, and the entry filed for it with it, so loan, group and cash move together.
 * Moving it into or out of your cash adds or removes its "Loan payments" entry to match.
 */
export function updateRepayment(model, payment, { amount, paidOn, note, movesCash = payment.movesCash }) {
  const tidyNote = note?.trim() ? note.trim() : null;
  const changes = [{
    tbl: 'LoanPayments', id: payment.id, data: { ...payment.raw, Amount: toCents(amount), PaidOn: msToTicks(paidOn), Note: tidyNote },
  }];

  if (movesCash && !payment.movesCash) changes.push({ tbl: OUTSIDE_CASH, id: payment.id, data: null });
  if (!movesCash && payment.movesCash) changes.push(outsideCashRow(payment.id));

  const mirror = mirrorOf(model, payment.id);
  if (mirror && !movesCash) {
    changes.push(...removeEntry(model, mirror.id));
  } else if (mirror) {
    changes.push({
      tbl: 'Entries', id: mirror.id, data: {
        ...mirror.raw, Amount: toCents(amount), OccurredOn: msToTicks(paidOn), Note: tidyNote, UpdatedAt: nowTicks(),
      },
    });
  } else if (movesCash && payment.loan?.direction === Direction.Borrowed) {
    changes.push(repaymentEntry(model, loanFacts(payment.loan), { id: payment.id, amount: toCents(amount), paidOn, note: tidyNote }, changes));
  }
  return changes;
}

/** A repayment taken back: the loan has that much outstanding again, and its entry goes too. */
export function deleteRepayment(model, payment) {
  const mirror = mirrorOf(model, payment.id);
  return [
    { tbl: 'LoanPayments', id: payment.id, data: null },
    ...(payment.movesCash ? [] : [{ tbl: OUTSIDE_CASH, id: payment.id, data: null }]),
    ...(mirror ? removeEntry(model, mirror.id) : []),
  ];
}

/** A loan deleted with every repayment against it and their entries, as the desktop's cascade does. */
export function deleteLoan(model, loan) {
  return [
    ...removeEntry(model, loan.id),
    ...loan.payments.flatMap((p) => deleteRepayment(model, p)),
  ];
}

/**
 * An edited loan. Its repayment entries follow it, as the desktop's ReconcileRepaymentEntriesAsync
 * has them: renamed with it; gone if it is no longer money you borrowed; made if it now is.
 */
export function updateLoan(model, loan, { title, counterparty, direction, amount, occurredOn, dueDate = null, note, movesCash }) {
  const changes = [];
  const person = resolvePerson(model, counterparty, changes);
  const facts = { projectId: loan.group.projectId, title: title.trim(), counterparty: person?.name ?? '' };

  changes.push({
    tbl: 'Entries', id: loan.id, data: {
      ...loan.raw,
      Title: facts.title,
      Counterparty: facts.counterparty,
      PersonId: person?.id ?? null,
      Direction: direction,
      Amount: toCents(amount),
      OccurredOn: msToTicks(occurredOn),
      DueDate: dueDate === null ? null : msToTicks(dueDate),
      Note: note?.trim() ? note.trim() : null,
      MovesCash: movesCash ? 1 : 0,
      UpdatedAt: nowTicks(),
    },
  });

  for (const payment of loan.payments) {
    const mirror = mirrorOf(model, payment.id);
    // Only repayments made through your cash are filed as spending.
    if (direction !== Direction.Borrowed || !payment.movesCash) {
      if (mirror) changes.push(...removeEntry(model, mirror.id));
    } else if (mirror) {
      changes.push({ tbl: 'Entries', id: mirror.id, data: { ...mirror.raw, Title: `Repaid: ${facts.title}`, Payee: facts.counterparty || null } });
    } else {
      changes.push(repaymentEntry(model, facts, payment, changes));
    }
  }
  return changes;
}

/** A name as the desktop matches people: spaces squeezed, upper case ("  uncle  ayman" is "UNCLE AYMAN"). */
export const normalizeName = (name) => (name || '').split(/\s+/).filter(Boolean).join(' ').toUpperCase();

/** Someone added to People by hand, as on the PC: a name is needed, and nobody twice. */
export function addPerson(model, { name, note }) {
  const tidy = (name || '').split(/\s+/).filter(Boolean).join(' ');
  const normalized = normalizeName(tidy);
  if (!normalized) throw new Error('A person needs a name.');
  const known = [...model.people.values()].find((p) => normalizeName(p.name) === normalized);
  if (known) throw new Error(`${known.name} is already on the list.`);

  const id = newId();
  return [{ tbl: 'People', id, data: { Id: id, Name: tidy, NormalizedName: normalized, Note: note?.trim() ? note.trim() : null, CreatedAt: nowTicks() } }];
}

/** The person going by `name` (spaces and case aside), or a new one added to `changes`; none for no name. */
function resolvePerson(model, name, changes) {
  const tidy = (name || '').split(/\s+/).filter(Boolean).join(' ');
  const normalized = normalizeName(tidy);
  if (!normalized) return null;

  const known = [...model.people.values()].find((p) => normalizeName(p.name) === normalized);
  if (known) return known;

  const person = { id: newId(), name: tidy };
  changes.push({ tbl: 'People', id: person.id, data: { Id: person.id, Name: tidy, NormalizedName: normalized, Note: null, CreatedAt: nowTicks() } });
  return person;
}

/**
 * A new loan, borrowed or lent. Its person is the one already going by that name, or a new
 * one, as the desktop's PeopleService does, so their loans add up on the People page.
 * `movesCash`: the money went through your cash (borrowed adds to it, lent takes from it).
 */
export function addLoan(model, { groupId, title, counterparty, direction, amount, occurredOn, dueDate = null, note, movesCash = true }) {
  const changes = [];
  const person = resolvePerson(model, counterparty, changes);
  const id = newId();
  changes.push({
    tbl: 'Entries', id, data: {
      Id: id,
      Amount: toCents(amount),
      Counterparty: person?.name ?? '',
      CreatedAt: nowTicks(),
      Direction: direction,
      DueDate: dueDate === null ? null : msToTicks(dueDate),
      EntryType: 'Loan',
      ExchangedAmount: null,
      ExchangedCurrency: null,
      GroupId: groupId,
      IsClosed: 0,
      LoanPaymentId: null,
      MovesCash: movesCash ? 1 : 0,
      Note: note?.trim() ? note.trim() : null,
      OccurredOn: msToTicks(occurredOn),
      Payee: null,
      PersonId: person?.id ?? null,
      QuotedRate: null,
      RecurringRuleId: null,
      Title: title.trim(),
      UpdatedAt: null,
    },
  });
  return changes;
}

// ---------- Shopping list (phone only; the desktop skips these tables) ----------

const itemRow = (item, changes) => ({ tbl: 'ShoppingItems', id: item.id, data: { ...item.raw, ...changes } });

/** Adds an item to one list: `currency` 0 is the euro list (Germany), 1 the pound one (Egypt). */
export function addShoppingItem(model, { name, byWeight, currency = 0 }) {
  const id = newId();
  const last = Math.max(-1, ...model.shopping.items.filter((i) => i.currency === currency).map((i) => i.position));
  return [{
    tbl: 'ShoppingItems', id, data: {
      Id: id, Name: name.trim(), ByWeight: byWeight ? 1 : 0, Currency: currency, Position: last + 1,
      CurrentPurchaseId: null, CreatedAt: Date.now(),
    },
  }];
}

export function updateShoppingItem(item, { name, byWeight }) {
  return [itemRow(item, { Name: name.trim(), ByWeight: byWeight ? 1 : 0 })];
}

/** Takes an item off the list, with what it cost before. */
export function deleteShoppingItem(item) {
  return [
    { tbl: 'ShoppingItems', id: item.id, data: null },
    ...item.history.map((p) => ({ tbl: 'ShoppingPurchases', id: p.id, data: null })),
  ];
}

/** Puts an item in the basket at a price; grams only for things sold by weight. */
/** Puts an item in the basket at a price, in its list's currency. */
export function buyShoppingItem(item, { price, grams, note }) {
  const id = newId();
  return [
    {
      tbl: 'ShoppingPurchases', id, data: {
        Id: id, ItemId: item.id, Price: toCents(price), Currency: item.currency,
        Grams: item.byWeight && Number(grams) > 0 ? Math.round(Number(grams)) : null,
        Note: note?.trim() ? note.trim() : null, BoughtAt: Date.now(),
      },
    },
    itemRow(item, { CurrentPurchaseId: id }),
  ];
}

/** Takes an item back out of the basket: the price goes, as if it was never bought. */
export function unbuyShoppingItem(item) {
  return [
    ...(item.current ? [{ tbl: 'ShoppingPurchases', id: item.current.id, data: null }] : []),
    itemRow(item, { CurrentPurchaseId: null }),
  ];
}

/** Empties the basket for the next trip. What was paid stays, as each item's last price. */
export function startNextTrip(model, currency) {
  return model.shopping.items.filter((i) => i.current && i.currency === currency)
    .map((i) => itemRow(i, { CurrentPurchaseId: null }));
}

/** SHA-256 of a file as lower-case hex: its name in the store, on the phone and the PC alike. */
export async function hashOf(blob) {
  const digest = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// ---------- Salary (phone only; each payment also files money in, which the desktop sees) ----------

const monthDate = (month) => new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1);
/** "October 2026" */
export const monthLabel = (month) => monthDate(month).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
const shortMonth = (month, than) => monthDate(month).toLocaleDateString('en-GB',
  month.slice(0, 4) === than.slice(0, 4) ? { month: 'long' } : { month: 'long', year: 'numeric' });

/**
 * The side note on a salary: how it compares with the one before, and for a job that tracks
 * hours, how many and what that came to an hour. "up €40.00 (+7.7%) from September · 38 h, €14.21/h"
 */
export function salaryNote(job, month, amount, hours) {
  const parts = [];
  const previous = previousSalary(job, month);
  const change = salaryChange(previous, amount);
  if (change) {
    const from = shortMonth(previous.month, month);
    const pct = change.percent === null ? '' : ` (${change.diff > 0 ? '+' : '−'}${Math.abs(change.percent).toFixed(1)}%)`;
    parts.push(change.diff === 0 ? `same as ${from}`
      : `${change.diff > 0 ? 'up' : 'down'} ${money(Math.abs(change.diff), job.currency)}${pct} from ${from}`);
  }
  if (hours > 0) parts.push(`${String(hours)} h, ${money(Math.round(amount / hours), job.currency)}/h`);
  return parts.join(' · ');
}

/** The money in's description, worded exactly as the PC's SalaryService.Description. */
export const salaryDescription = (job, month, amount, hours) =>
  [`Salary · ${job.name}, ${monthLabel(month)}`, salaryNote(job, month, amount, hours)].filter(Boolean).join(' · ');

export function addSalaryJob(model, { name, currency, payday, tracksHours }, now = Date.now()) {
  const id = newId();
  const last = Math.max(-1, ...model.salary.jobs.map((j) => j.position));
  return [{
    tbl: 'SalaryJobs', id, data: {
      Id: id, Name: name.trim(), Currency: currency, Payday: payday, TracksHours: tracksHours ? 1 : 0,
      Position: last + 1, CreatedAt: msToTicks(now),
    },
  }];
}

export function updateSalaryJob(job, { name, currency, payday, tracksHours }) {
  return [{ tbl: 'SalaryJobs', id: job.id, data: { ...job.raw, Name: name.trim(), Currency: currency, Payday: payday, TracksHours: tracksHours ? 1 : 0 } }];
}

/** Removes a job and its salary list. The money it paid stays in the cash: it did arrive. */
export function deleteSalaryJob(job) {
  return [{ tbl: 'SalaryJobs', id: job.id, data: null }, ...job.payments.map((p) => ({ tbl: 'SalaryPayments', id: p.id, data: null }))];
}

/** A month's salary: kept with its job, and filed as money in so it reaches the cash on both devices. */
export function addSalary(job, { month, amount, hours = null, paidOn }) {
  const cents = toCents(amount);
  const hoursValue = job.tracksHours && Number(hours) > 0 ? Number(hours) : null;
  const [cash] = addMoneyIn({ currency: job.currency, amount, description: salaryDescription(job, month, cents, hoursValue), occurredOn: paidOn });
  const id = newId();
  return [cash, {
    tbl: 'SalaryPayments', id, data: {
      Id: id, JobId: job.id, Month: month, Amount: cents, Hours: hoursValue, CashTransactionId: cash.id,
      PaidOn: msToTicks(paidOn), CreatedAt: nowTicks(),
    },
  }];
}

/** A salary corrected: its money in changes with it, side note recalculated. */
export function updateSalary(model, job, payment, { amount, hours = null }) {
  const cents = toCents(amount);
  const hoursValue = job.tracksHours && Number(hours) > 0 ? Number(hours) : null;
  const changes = [{ tbl: 'SalaryPayments', id: payment.id, data: { ...payment.raw, Amount: cents, Hours: hoursValue } }];
  const cash = model.transactions.find((t) => t.id === payment.cashId);
  if (cash) {
    changes.push({ tbl: 'CashTransactions', id: cash.id, data: { ...cash.raw, Amount: cents, Description: salaryDescription(job, payment.month, cents, hoursValue) } });
  }
  return changes;
}

/** A salary filed by mistake: gone from the list and from the cash. */
export function deleteSalary(payment) {
  return [
    { tbl: 'SalaryPayments', id: payment.id, data: null },
    ...(payment.cashId ? [{ tbl: 'CashTransactions', id: payment.cashId, data: null }] : []),
  ];
}

// ---------- Quick titles for the Apple Pay shortcut ----------

/** The starting three written down, the first time the list is changed, so they can be removed one by one. */
function storedTitles(model, changes) {
  return model.quickTitles.map((t) => {
    if (t.id) return t;
    const id = newId();
    changes.push({ tbl: 'QuickTitles', id, data: { Id: id, Name: t.name, Position: t.position, CreatedAt: nowTicks() } });
    return { ...t, id };
  });
}

/** A title the shortcut's second pop-up offers from now on. */
export function addQuickTitle(model, name) {
  const tidy = (name || '').trim();
  if (!tidy) throw new Error('Type the title first.');
  const known = model.quickTitles.find((t) => t.name.toLowerCase() === tidy.toLowerCase());
  if (known) throw new Error(`${known.name} is already on the list.`);

  const changes = [];
  const titles = storedTitles(model, changes);
  const id = newId();
  changes.push({
    tbl: 'QuickTitles', id,
    data: { Id: id, Name: tidy, Position: Math.max(-1, ...titles.map((t) => t.position)) + 1, CreatedAt: nowTicks() },
  });
  return changes;
}

/** Takes a title off the list. Expenses already filed with it keep it. */
export function deleteQuickTitle(model, name) {
  const changes = [];
  const gone = storedTitles(model, changes).find((t) => t.name === name);
  if (!gone) return changes;
  return [...changes.filter((c) => c.id !== gone.id), { tbl: 'QuickTitles', id: gone.id, data: null }];
}

// ---------- Repeating entries: the rules, as the desktop's RecurringService writes them ----------
// What a rule owes is booked by whichever device gets there first: the PC when it opens, the
// phone right after a sync, when it already has what the PC booked and the date the PC moved
// the rule on to. Should both book the same one before either has synced, the phone takes its
// copy back (unbookDoubles).

/** A new rule. It first falls due on the day it starts. */
export function addRule({ groupId, title, amount, unit, interval, startsOn, endsOn = null, note }) {
  if (!(interval >= 1)) throw new Error('It has to repeat at least every one.');
  const id = newId();
  return [{
    tbl: 'RecurringRules', id, data: {
      Id: id, GroupId: groupId, Title: title.trim(), Amount: toCents(amount), Note: note?.trim() ? note.trim() : null,
      Unit: unit, Interval: interval, StartsOn: msToTicks(startsOn), EndsOn: endsOn === null ? null : msToTicks(endsOn),
      NextDueOn: msToTicks(startsOn), IsActive: 1,
    },
  }];
}

/**
 * Changes what a rule produces from now on, as the desktop's UpdateRuleAsync: entries already
 * booked stay, in the group they were booked into, even when the rule moves to another group.
 */
export function updateRule(rule, { title, amount, unit, interval, endsOn = null, note, groupId = rule.groupId }) {
  if (!(interval >= 1)) throw new Error('It has to repeat at least every one.');
  return [{
    tbl: 'RecurringRules', id: rule.id, data: {
      ...rule.raw, GroupId: groupId, Title: title.trim(), Amount: toCents(amount), Unit: unit, Interval: interval,
      EndsOn: endsOn === null ? null : msToTicks(endsOn), Note: note?.trim() ? note.trim() : null,
    },
  }];
}

/** Moves the next due date on by one step without booking anything for the one skipped. */
export function skipRule(rule) {
  return [{ tbl: 'RecurringRules', id: rule.id, data: { ...rule.raw, NextDueOn: msToTicks(advanceDue(rule.nextDueOn, rule.unit, rule.interval)) } }];
}

export function setRuleActive(rule, active) {
  return [{ tbl: 'RecurringRules', id: rule.id, data: { ...rule.raw, IsActive: active ? 1 : 0 } }];
}

/** Deletes a rule. What it already booked stays: those are expenses that happened. */
export function deleteRule(rule) {
  return [{ tbl: 'RecurringRules', id: rule.id, data: null }];
}

/** Two entries of one rule this close together are the same time it fell due, booked twice. */
const SAME_DUE_MS = 12 * 3_600_000;

/** The most entries one rule books in one go; any more follow on the next sync. */
const BOOK_AT_MOST = 500;

/**
 * The id the phone gives the entry it books for one time a rule fell due. It is worked out from
 * the rule and the date, so any phone that books that same one gives it the same id, and the
 * two copies end up as one row.
 */
export function bookingId(ruleId, dueOn) {
  const text = `${ruleId}@${msToTicks(dueOn)}`;
  const lanes = [[0x811c9dc5, 0x01000193], [0x9e3779b9, 0x5bd1e995], [0x85ebca6b, 0x27d4eb2d], [0xc2b2ae35, 0x165667b1]];
  const hex = lanes.map(([seed, factor]) => {
    let h = seed;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), factor);
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return ((h ^ (h >>> 16)) >>> 0).toString(16).padStart(8, '0');
  }).join('').toUpperCase();
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * What the repeating expenses owe up to `now`, booked as the desktop's RecurringService books
 * them: an expense for each time a rule fell due (through its end date), dated when it did, and
 * the rule moved on to its next date. One already booked (by the PC, or another phone) is not
 * booked again, but its rule still moves on. A rule in an archived or missing group or project
 * is left for the PC.
 */
export function bookDueRules(model, now = Date.now()) {
  const changes = [];
  for (const rule of model.recurring) {
    const group = rule.group;
    if (!rule.isActive || !(rule.interval >= 1) || rule.nextDueOn === null || rule.amount === null) continue;
    if (!group || group.archived || group.kind !== GroupKind.Expense || !group.project || group.project.archived) continue;

    const booked = model.expenses.filter((e) => e.ruleId === rule.id).map((e) => e.occurredOn);
    let due = rule.nextDueOn;
    for (let n = 0; n < BOOK_AT_MOST && due <= now && (rule.endsOn === null || due <= rule.endsOn); n++) {
      if (!booked.some((on) => Math.abs(on - due) < SAME_DUE_MS)) {
        const id = bookingId(rule.id, due);
        changes.push({
          tbl: 'Entries', id, data: {
            ...expenseRow({ id, groupId: rule.groupId, title: rule.title ?? '', amountCents: rule.amount, occurredOn: due, note: rule.note }),
            RecurringRuleId: rule.id,
          },
        });
      }
      const next = advanceDue(due, rule.unit, rule.interval);
      if (!(next > due)) break;
      due = next;
    }
    if (due !== rule.nextDueOn) changes.push({ tbl: 'RecurringRules', id: rule.id, data: { ...rule.raw, NextDueOn: msToTicks(due) } });
  }
  return changes;
}

/**
 * Where one time a rule fell due was booked twice (by the phone and the PC, before either had
 * synced), takes back the copies nobody has touched since, so it counts once. The one kept is a
 * copy that was edited or given tags or receipts, failing that the PC's. Only doubles the phone
 * had a hand in are looked at: two copies both made by the PC are left as they are.
 */
export function unbookDoubles(model) {
  const touched = (e) => (e.raw.UpdatedAt !== null && e.raw.UpdatedAt !== undefined) || e.tags.length > 0
    || model.attachments.some((a) => a.entryId === e.id);
  const bookedHere = (e) => e.id === bookingId(e.ruleId, e.occurredOn);

  const byRule = new Map();
  for (const e of model.expenses) {
    if (e.ruleId && e.occurredOn !== null) byRule.set(e.ruleId, [...(byRule.get(e.ruleId) ?? []), e]);
  }

  const changes = [];
  for (const entries of byRule.values()) {
    entries.sort((a, b) => a.occurredOn - b.occurredOn);
    for (let i = 0; i < entries.length;) {
      let j = i + 1;
      while (j < entries.length && entries[j].occurredOn - entries[i].occurredOn < SAME_DUE_MS) j++;
      const copies = entries.slice(i, j);
      i = j;
      if (copies.length < 2 || !copies.some(bookedHere)) continue;
      const keep = copies.find(touched) ?? copies.find((e) => !bookedHere(e)) ?? copies[0];
      for (const e of copies) {
        if (e !== keep && !touched(e)) changes.push({ tbl: 'Entries', id: e.id, data: null });
      }
    }
  }
  return changes;
}

// ---------- Conversions: money changed from a project's currency into the other ----------

const conversionFields = ({ amount, exchangedAmount, exchangedCurrency, quotedRate }) => ({
  Amount: toCents(amount),
  ExchangedAmount: toCents(exchangedAmount),
  ExchangedCurrency: exchangedCurrency,
  // Stored a million to one, as the desktop's NullableRateToScaledConverter, so no places are lost.
  QuotedRate: Number(quotedRate) > 0 ? Math.round(Number(quotedRate) * 1_000_000) : null,
});

/** A conversion: `amount` left in the project's currency, `exchangedAmount` arrived in the other. */
export function addConversion({ groupId, title, amount, exchangedAmount, exchangedCurrency, quotedRate, occurredOn, payee, note }) {
  const id = newId();
  return [{
    tbl: 'Entries', id, data: {
      ...expenseRow({ id, groupId, title, amountCents: toCents(amount), occurredOn, payee, note }),
      ...conversionFields({ amount, exchangedAmount, exchangedCurrency, quotedRate }),
    },
  }];
}

export function updateConversion(entry, { title, amount, exchangedAmount, exchangedCurrency, quotedRate, occurredOn, payee, note }) {
  return [{
    tbl: 'Entries', id: entry.id, data: {
      ...entry.raw,
      Title: title.trim(),
      OccurredOn: msToTicks(occurredOn),
      Payee: payee?.trim() ? payee.trim() : null,
      Note: note?.trim() ? note.trim() : null,
      UpdatedAt: nowTicks(),
      ...conversionFields({ amount, exchangedAmount, exchangedCurrency, quotedRate }),
    },
  }];
}

// ---------- Projects and groups ----------

/** A group's row, with every column the desktop gives one. */
function groupRow({ id, projectId, name, kind, icon, colorHex, budget = null, period = Period.Total, sortOrder }) {
  return {
    Id: id, ProjectId: projectId, Name: name, Kind: kind, Icon: icon, ColorHex: colorHex, Budget: budget, SortOrder: sortOrder,
    IsArchived: 0, CreatedAt: nowTicks(), BudgetPeriod: period, SubBudget: null, SubBudgetPeriod: 0,
  };
}

/** Where a new group goes in its project: after every group it has, archived ones too. */
function nextGroupOrder(model, projectId) {
  return Math.max(-1, ...[...model.groups.values()].filter((g) => g.projectId === projectId).map((g) => g.sortOrder)) + 1;
}

/**
 * The icon a new group gets. The phone shows none, but the PC does: a new group takes the one
 * its kind has most there, so it looks like the rest; the "Loan payments" one when there are none.
 */
function iconFor(model, kind) {
  const counts = new Map();
  for (const g of model.groups.values()) {
    if (g.kind === kind && g.name !== LOAN_PAYMENT_GROUP.name && g.raw.Icon) counts.set(g.raw.Icon, (counts.get(g.raw.Icon) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] ?? LOAN_PAYMENT_GROUP.icon;
}

const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** A group's name, tidied, once it is known to be free in its project. */
function groupName(model, projectId, name, self = null) {
  const tidy = (name || '').trim();
  if (!tidy) throw new Error('Give the group a name.');
  if (self?.name === LOAN_PAYMENT_GROUP.name) {
    if (tidy !== self.name) throw new Error(`${self.name} keeps its name: repayments are filed in it by that name.`);
    return tidy;
  }
  if (sameName(tidy, LOAN_PAYMENT_GROUP.name)) {
    throw new Error(`${LOAN_PAYMENT_GROUP.name} is kept for loan repayments: the app makes it the first time you pay one back.`);
  }
  const taken = [...model.groups.values()].find((g) => g.projectId === projectId && g.id !== self?.id && sameName(g.name, tidy));
  if (taken) throw new Error(`This project already has a group called ${taken.name}${taken.archived ? ', archived on the PC' : ''}.`);
  return tidy;
}

/**
 * A new group, last in its project. An expense group can have a budget (`period` says whether it
 * is for each week, month or year, or in total); loans and conversions have none.
 */
export function addGroup(model, { projectId, name, kind, colorHex, budget = null, period = Period.Total }) {
  const id = newId();
  const budgeted = kind === GroupKind.Expense && budget !== null;
  return [{
    tbl: 'Groups', id, data: groupRow({
      id, projectId, name: groupName(model, projectId, name), kind, icon: iconFor(model, kind), colorHex,
      budget: budgeted ? toCents(budget) : null, period: budgeted ? period : Period.Total, sortOrder: nextGroupOrder(model, projectId),
    }),
  }];
}

/**
 * A group renamed, recoloured or budgeted differently. Its kind and project stay: what is in it
 * belongs to both. A budget taken away leaves the period it had.
 */
export function updateGroup(model, group, { name, colorHex, budget = null, period = group.period }) {
  const data = { ...group.raw, Name: groupName(model, group.projectId, name, group), ColorHex: colorHex };
  if (group.kind === GroupKind.Expense && group.name !== LOAN_PAYMENT_GROUP.name) {
    data.Budget = budget === null ? null : toCents(budget);
    if (budget !== null) data.BudgetPeriod = period;
  }
  return [{ tbl: 'Groups', id: group.id, data }];
}

/** Removes a group with nothing in it: no entries and no repeating expenses. */
export function deleteGroup(model, group) {
  if (model.entries.some((e) => e.groupId === group.id) || model.recurring.some((r) => r.groupId === group.id)) {
    throw new Error(`${group.name} has entries in it now, so it stays.`);
  }
  return [{ tbl: 'Groups', id: group.id, data: null }];
}

/**
 * A new project's row. The phone never made one before and has not seen the desktop's columns
 * for it, so it takes them from the projects already there: every column present, as the
 * desktop stores them. A column the phone does not know is left empty where some project leaves
 * it empty, and otherwise takes a project's value, so one the desktop needs is never missing.
 * With no project yet to go by, the columns the phone knows.
 */
function projectRow(model, values) {
  const rows = [...model.projects.values()].map((p) => p.raw);
  if (!rows.length) return values;
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const borrowed = (column) => (rows.some((r) => r[column] === null) ? null : rows.find((r) => column in r)[column]);
  return Object.fromEntries(columns.map((column) => [column, column in values ? values[column] : borrowed(column)]));
}

function projectName(model, name, self = null) {
  const tidy = (name || '').trim();
  if (!tidy) throw new Error('Give the project a name.');
  const taken = [...model.projects.values()].find((p) => p.id !== self?.id && sameName(p.name, tidy));
  if (taken) throw new Error(`There is already a project called ${taken.name}${taken.archived ? ', archived on the PC' : ''}.`);
  return tidy;
}

const hasGroups = (model, projectId) => [...model.groups.values()].some((g) => g.projectId === projectId);

/** A new project, last on the list. Its expenses come off the cash of its currency. */
export function addProject(model, { name, currency, colorHex, description }) {
  const id = newId();
  return [{
    tbl: 'Projects', id, data: projectRow(model, {
      Id: id, Name: projectName(model, name), Description: description?.trim() ? description.trim() : null,
      Currency: currency, ColorHex: colorHex, SortOrder: Math.max(-1, ...[...model.projects.values()].map((p) => p.sortOrder)) + 1,
      IsArchived: 0, CreatedAt: nowTicks(),
    }),
  }];
}

/** A project renamed, recoloured or described. Its currency changes only while it has no groups to count in it. */
export function updateProject(model, project, { name, colorHex, description, currency = project.currency }) {
  if (currency !== project.currency && hasGroups(model, project.id)) {
    throw new Error(`${project.name} has groups, so it keeps its currency: their amounts are in it.`);
  }
  return [{
    tbl: 'Projects', id: project.id, data: {
      ...project.raw, Name: projectName(model, name, project), Currency: currency, ColorHex: colorHex,
      Description: description?.trim() ? description.trim() : null,
    },
  }];
}

/** Removes a project with nothing in it: no groups, archived ones included. */
export function deleteProject(model, project) {
  if (hasGroups(model, project.id)) throw new Error(`${project.name} has groups in it now, so it stays.`);
  return [{ tbl: 'Projects', id: project.id, data: null }];
}

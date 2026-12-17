// js/db.js — قاعدة البيانات (IndexedDB): المخطط، العمليات، التدقيق، النسخ الاحتياطي
// كل المبالغ مخزنة كأعداد صحيحة بالقروش (1 جنيه = 100 قرش) لتفادي أخطاء الكسور العشرية.

export const APP_ID = 'smart-accounts';
export const SCHEMA_VERSION = 1;
const DB_NAME = 'smart_accounts';
const DB_VERSION = 1;

let dbPromise = null;

export class AppError extends Error {
  constructor(code, message) { super(message || code); this.code = code; }
}

export function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      const has = (n) => db.objectStoreNames.contains(n);
      if (!has('meta')) db.createObjectStore('meta', { keyPath: 'key' });
      if (!has('auth')) db.createObjectStore('auth', { keyPath: 'id' });
      if (!has('suppliers')) {
        const s = db.createObjectStore('suppliers', { keyPath: 'id' });
        s.createIndex('codeKey', 'codeKey', { unique: true });
        s.createIndex('name', 'name', { unique: false });
        s.createIndex('status', 'status', { unique: false });
      }
      if (!has('customers')) {
        const s = db.createObjectStore('customers', { keyPath: 'id' });
        s.createIndex('name', 'name', { unique: false });
        s.createIndex('phone', 'phone', { unique: false });
        s.createIndex('status', 'status', { unique: false });
      }
      if (!has('invoices')) {
        const s = db.createObjectStore('invoices', { keyPath: 'id' });
        s.createIndex('supplierId', 'supplierId', { unique: false });
        s.createIndex('customerId', 'customerId', { unique: false });
        s.createIndex('date', 'date', { unique: false });
        s.createIndex('auditStatus', 'auditStatus', { unique: false });
      }
      if (!has('invoiceItems')) {
        const s = db.createObjectStore('invoiceItems', { keyPath: 'id' });
        s.createIndex('invoiceId', 'invoiceId', { unique: false });
        s.createIndex('supplierId', 'supplierId', { unique: false });
        s.createIndex('name', 'name', { unique: false });
      }
      if (!has('transactions')) {
        const s = db.createObjectStore('transactions', { keyPath: 'id' });
        s.createIndex('supplierId', 'supplierId', { unique: false });
        s.createIndex('date', 'date', { unique: false });
        s.createIndex('type', 'type', { unique: false });
        s.createIndex('status', 'status', { unique: false });
        s.createIndex('supplier_date', ['supplierId', 'date'], { unique: false });
      }
      if (!has('attachments')) {
        const s = db.createObjectStore('attachments', { keyPath: 'id' });
        s.createIndex('ownerId', 'ownerId', { unique: false });
      }
      if (!has('audit')) {
        const s = db.createObjectStore('audit', { keyPath: 'id' });
        s.createIndex('ts', 'ts', { unique: false });
        s.createIndex('entity', 'entity', { unique: false });
      }
      if (!has('snapshots')) {
        const s = db.createObjectStore('snapshots', { keyPath: 'id' });
        s.createIndex('ts', 'ts', { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { try { db.close(); } catch (_) {} };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function reqP(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function atomic(stores, mode, work) {
  const db = await openDB();
  const tx = db.transaction(stores, mode);
  const done = new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new AppError('TX_ERROR', 'فشل حفظ البيانات'));
    tx.onabort = () => reject(tx.error || new AppError('TX_ABORT', 'تم إلغاء العملية'));
  });
  let out;
  try {
    out = work(tx);
  } catch (err) {
    try { tx.abort(); } catch (_) {}
    throw err;
  }
  await done;
  return out;
}

export async function getAll(store) {
  const db = await openDB();
  return reqP(db.transaction(store, 'readonly').objectStore(store).getAll());
}

export async function getOne(store, key) {
  const db = await openDB();
  return reqP(db.transaction(store, 'readonly').objectStore(store).get(key));
}

export async function putOne(store, value) {
  const db = await openDB();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).put(value);
  return new Promise((res, rej) => { tx.oncomplete = () => res(value); tx.onerror = () => rej(tx.error); });
}

/* ------------------------------------------------------------------ */
/* أدوات مساعدة                                                        */
/* ------------------------------------------------------------------ */

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(16).slice(2)}`);
const nowISO = () => new Date().toISOString();

export function normalizeCode(code) {
  return String(code == null ? '' : code).replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (d) =>
    String.fromCharCode(d.charCodeAt(0) - (d >= '\u06f0' ? 0x06f0 - 48 : 0x0660 - 48))).trim().replace(/\s+/g, ' ');
}

export function normalizePhone(phone) {
  let s = String(phone == null ? '' : phone)
    .replace(/[\u0660-\u0669]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0x0660 + 48))
    .replace(/[\u06f0-\u06f9]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0x06f0 + 48))
    .replace(/[^\d+]/g, '');
  if (s.startsWith('+')) s = '+' + s.slice(1).replace(/\+/g, '');
  return s;
}

export const SUPPLIER_TYPES = ['بضاعة', 'قماش', 'إكسسوار', 'تغليف', 'معدات', 'خدمات', 'نقل ومواصلات', 'أخرى'];

const CODE_RE = /^[A-Za-z0-9\u0600-\u06FF][A-Za-z0-9\u0600-\u06FF _-]{0,19}$/;

const _nf = new Intl.NumberFormat('en-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fmtMoney = (piastres) => _nf.format(Number(piastres || 0) / 100);

function auditRec(action, entity, entityId, before, after, note) {
  return { id: uid(), ts: nowISO(), action, entity, entityId, before: before || null, after: after || null, note: note || '' };
}

/* ------------------------------------------------------------------ */
/* الإعدادات                                                          */
/* ------------------------------------------------------------------ */

const DEFAULT_SETTINGS = {
  businessName: 'الحسابات الذكية',
  ownerName: '',
  currency: 'EGP',
  lockOnOpen: true,
  debtAlertDays: 30,
  geminiModel: 'gemini-3.5-flash-lite',
};

export async function getSettings() {
  const row = await getOne('meta', 'settings');
  return { ...DEFAULT_SETTINGS, ...(row ? row.value : {}) };
}

export async function saveSettings(patch) {
  const cur = await getSettings();
  const value = { ...cur, ...patch };
  await putOne('meta', { key: 'settings', value });
  return value;
}

/* ------------------------------------------------------------------ */
/* الموردون                                                            */
/* ------------------------------------------------------------------ */

export async function listSuppliers({ q = '', status = 'active' } = {}) {
  const all = await getAll('suppliers');
  const term = String(q || '').trim().toLowerCase();
  return all
    .filter((s) => (status === 'all' ? true : s.status === status))
    .filter((s) => {
      if (!term) return true;
      return `${s.code} ${s.name} ${s.phone || ''} ${s.type || ''}`.toLowerCase().includes(term);
    })
    .sort((a, b) => a.codeKey.localeCompare(b.codeKey, 'ar'));
}

export async function nextSupplierCode() {
  const all = await getAll('suppliers');
  let max = 0;
  for (const s of all) {
    const m = String(s.code).match(/(\d+)\s*$/);
    if (m) max = Math.max(max, parseInt(m[1], 10));
  }
  return String(max + 1).padStart(3, '0');
}

function validateSupplier(input) {
  const code = normalizeCode(input.code);
  if (!code) throw new AppError('SUP_CODE_REQ', 'كود المورد مطلوب');
  if (!CODE_RE.test(code)) throw new AppError('SUP_CODE_BAD', 'الكود يقبل حروفًا وأرقامًا وشرطة فقط (حتى 20 حرفًا)');
  const name = String(input.name || '').trim();
  if (name.length < 2) throw new AppError('SUP_NAME_REQ', 'اسم المورد مطلوب (حرفان على الأقل)');
  const openingBalance = Number.isInteger(input.openingBalance) ? input.openingBalance : 0;
  return {
    code,
    codeKey: code.toUpperCase(),
    name,
    phone: normalizePhone(input.phone),
    address: String(input.address || '').trim(),
    type: String(input.type || '').trim() || 'بضاعة',
    openingBalance,
    notes: String(input.notes || '').trim(),
  };
}

export async function createSupplier(input) {
  const clean = validateSupplier(input);
  const dup = (await getAll('suppliers')).find((s) => s.codeKey === clean.codeKey);
  if (dup) throw new AppError('SUP_CODE_DUP', `الكود ${clean.code} مستخدم بالفعل للمورد «${dup.name}»`);
  const ts = nowISO();
  const rec = { id: uid(), ...clean, status: 'active', createdAt: ts, updatedAt: ts };
  await atomic(['suppliers', 'audit'], 'readwrite', (tx) => {
    tx.objectStore('suppliers').add(rec);
    tx.objectStore('audit').add(auditRec('create', 'supplier', rec.id, null, rec, `إضافة مورد: ${rec.name}`));
  });
  return rec;
}

export async function updateSupplier(id, input) {
  const cur = await getOne('suppliers', id);
  if (!cur) throw new AppError('SUP_NOT_FOUND', 'المورد غير موجود');
  const clean = validateSupplier({ ...cur, ...input });
  const dup = (await getAll('suppliers')).find((s) => s.codeKey === clean.codeKey && s.id !== id);
  if (dup) throw new AppError('SUP_CODE_DUP', `الكود ${clean.code} مستخدم بالفعل للمورد «${dup.name}»`);
  const next = { ...cur, ...clean, updatedAt: nowISO() };
  const changed = {};
  const before = {};
  for (const k of Object.keys(clean)) {
    if (cur[k] !== next[k]) { before[k] = cur[k]; changed[k] = next[k]; }
  }
  if (!Object.keys(changed).length) return next;
  await atomic(['suppliers', 'audit'], 'readwrite', (tx) => {
    tx.objectStore('suppliers').put(next);
    tx.objectStore('audit').add(auditRec('update', 'supplier', id, before, changed, `تعديل بيانات المورد: ${next.name}`));
  });
  return next;
}

export async function archiveSupplier(id, reason = '') {
  const cur = await getOne('suppliers', id);
  if (!cur) throw new AppError('SUP_NOT_FOUND', 'المورد غير موجود');
  const next = { ...cur, status: 'archived', archivedAt: nowISO(), updatedAt: nowISO() };
  await atomic(['suppliers', 'audit'], 'readwrite', (tx) => {
    tx.objectStore('suppliers').put(next);
    tx.objectStore('audit').add(auditRec('archive', 'supplier', id, { status: cur.status }, { status: 'archived' }, reason || `أرشفة المورد: ${cur.name}`));
  });
  return next;
}

export async function restoreSupplier(id) {
  const cur = await getOne('suppliers', id);
  if (!cur) throw new AppError('SUP_NOT_FOUND', 'المورد غير موجود');
  const next = { ...cur, status: 'active', updatedAt: nowISO() };
  await atomic(['suppliers', 'audit'], 'readwrite', (tx) => {
    tx.objectStore('suppliers').put(next);
    tx.objectStore('audit').add(auditRec('restore', 'supplier', id, { status: cur.status }, { status: 'active' }, `إرجاع المورد: ${cur.name}`));
  });
  return next;
}

/* ------------------------------------------------------------------ */
/* العملاء                                                             */
/* ------------------------------------------------------------------ */

export async function listCustomers({ q = '', status = 'active' } = {}) {
  const all = await getAll('customers');
  const term = String(q || '').trim().toLowerCase();
  return all
    .filter((c) => (status === 'all' ? true : c.status === status))
    .filter((c) => (!term ? true : `${c.name} ${c.phone || ''}`.toLowerCase().includes(term)))
    .sort((a, b) => a.name.localeCompare(b.name, 'ar'));
}

function validateCustomer(input) {
  const name = String(input.name || '').trim();
  if (name.length < 2) throw new AppError('CUS_NAME_REQ', 'اسم العميل مطلوب (حرفان على الأقل)');
  return {
    name,
    phone: normalizePhone(input.phone),
    address: String(input.address || '').trim(),
    notes: String(input.notes || '').trim(),
  };
}

export async function createCustomer(input) {
  const clean = validateCustomer(input);
  const ts = nowISO();
  const rec = { id: uid(), ...clean, status: 'active', createdAt: ts, updatedAt: ts };
  await atomic(['customers', 'audit'], 'readwrite', (tx) => {
    tx.objectStore('customers').add(rec);
    tx.objectStore('audit').add(auditRec('create', 'customer', rec.id, null, rec, `إضافة عميل: ${rec.name}`));
  });
  return rec;
}

export async function updateCustomer(id, input) {
  const cur = await getOne('customers', id);
  if (!cur) throw new AppError('CUS_NOT_FOUND', 'العميل غير موجود');
  const clean = validateCustomer({ ...cur, ...input });
  const next = { ...cur, ...clean, updatedAt: nowISO() };
  const changed = {}; const before = {};
  for (const k of Object.keys(clean)) if (cur[k] !== next[k]) { before[k] = cur[k]; changed[k] = next[k]; }
  if (!Object.keys(changed).length) return next;
  await atomic(['customers', 'audit'], 'readwrite', (tx) => {
    tx.objectStore('customers').put(next);
    tx.objectStore('audit').add(auditRec('update', 'customer', id, before, changed, `تعديل بيانات العميل: ${next.name}`));
  });
  return next;
}

export async function archiveCustomer(id, reason = '') {
  const cur = await getOne('customers', id);
  if (!cur) throw new AppError('CUS_NOT_FOUND', 'العميل غير موجود');
  const next = { ...cur, status: 'archived', updatedAt: nowISO() };
  await atomic(['customers', 'audit'], 'readwrite', (tx) => {
    tx.objectStore('customers').put(next);
    tx.objectStore('audit').add(auditRec('archive', 'customer', id, { status: cur.status }, { status: 'archived' }, reason || `أرشفة العميل: ${cur.name}`));
  });
  return next;
}

/* ------------------------------------------------------------------ */
/* المعاملات (قيد شراء / دفعة) — تُستكمل بشاشات الفواتير والمدفوعات     */
/* ------------------------------------------------------------------ */

export const TX_TYPES = {
  purchase: { label: 'شراء', sign: +1 },
  payment: { label: 'دفعة', sign: -1 },
  adjustment: { label: 'تسوية', sign: +1 },
};

export async function addTransaction(input) {
  const supplier = await getOne('suppliers', input.supplierId);
  if (!supplier) throw new AppError('SUP_NOT_FOUND', 'المورد غير موجود');
  const type = input.type;
  if (!TX_TYPES[type]) throw new AppError('TX_TYPE_BAD', 'نوع العملية غير معروف');
  const amount = input.amount;
  if (!Number.isInteger(amount) || amount <= 0) throw new AppError('TX_AMOUNT_BAD', 'المبلغ يجب أن يكون رقمًا أكبر من صفر');
  const date = String(input.date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new AppError('TX_DATE_BAD', 'التاريخ غير صالح');
  const ts = nowISO();
  const rec = {
    id: uid(), supplierId: input.supplierId, type, amount, date,
    method: String(input.method || '').trim(),
    ref: String(input.ref || '').trim(),
    notes: String(input.notes || '').trim(),
    source: 'manual', invoiceId: null,
    status: 'approved', createdAt: ts, updatedAt: ts, createdBy: input.createdBy || 'المستخدم',
  };
  await atomic(['transactions', 'audit'], 'readwrite', (tx) => {
    tx.objectStore('transactions').add(rec);
    tx.objectStore('audit').add(auditRec('create', 'transaction', rec.id, null, rec,
      `${TX_TYPES[type].label} بمبلغ ${fmtMoney(amount)} ج.م — ${supplier.name}`));
  });
  return rec;
}

export async function voidTransaction(id, reason) {
  const cur = await getOne('transactions', id);
  if (!cur) throw new AppError('TX_NOT_FOUND', 'العملية غير موجودة');
  if (cur.status === 'void') throw new AppError('TX_ALREADY_VOID', 'العملية ملغاة بالفعل');
  const why = String(reason || '').trim();
  if (why.length < 3) throw new AppError('TX_VOID_REASON', 'سبب الإلغاء مطلوب (3 أحرف على الأقل)');
  const next = { ...cur, status: 'void', voidedAt: nowISO(), voidReason: why, updatedAt: nowISO() };
  await atomic(['transactions', 'audit'], 'readwrite', (tx) => {
    tx.objectStore('transactions').put(next);
    tx.objectStore('audit').add(auditRec('void', 'transaction', id, { status: cur.status }, { status: 'void', voidReason: why }, `إلغاء عملية: ${why}`));
  });
  return next;
}

export async function listTransactions({ supplierId = null, limit = null } = {}) {
  const db = await openDB();
  const store = db.transaction('transactions', 'readonly').objectStore('transactions');
  let rows;
  if (supplierId) {
    rows = await reqP(store.index('supplierId').getAll(supplierId));
  } else {
    rows = await reqP(store.getAll());
  }
  rows.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || '').localeCompare(a.createdAt || ''));
  return limit ? rows.slice(0, limit) : rows;
}

/** أرصدة مورد واحد: مشتريات، مدفوعات، المديونية الحالية */
export async function supplierStats(supplierId) {
  const supplier = await getOne('suppliers', supplierId);
  if (!supplier) throw new AppError('SUP_NOT_FOUND', 'المورد غير موجود');
  const txs = await listTransactions({ supplierId });
  const live = txs.filter((t) => t.status === 'approved');
  const purchases = live.filter((t) => t.type === 'purchase').reduce((a, t) => a + t.amount, 0);
  const payments = live.filter((t) => t.type === 'payment').reduce((a, t) => a + t.amount, 0);
  const adjustments = live.filter((t) => t.type === 'adjustment').reduce((a, t) => a + t.amount, 0);
  const opening = supplier.openingBalance || 0;
  const debt = opening + purchases - payments + adjustments;
  return {
    supplier, opening, purchases, payments, adjustments, debt,
    txCount: live.length, voidCount: txs.length - live.length,
    lastDate: live.length ? live[0].date : null,
  };
}

/** كل الموردين مع أرصدتهم (مستخدم في اللوحة والقوائم) */
export async function suppliersWithStats({ q = '', status = 'active' } = {}) {
  const [suppliers, txs] = await Promise.all([listSuppliers({ q, status }), listTransactions()]);
  const bySupplier = new Map();
  for (const t of txs) {
    if (t.status !== 'approved') continue;
    let agg = bySupplier.get(t.supplierId);
    if (!agg) { agg = { purchases: 0, payments: 0, adjustments: 0, count: 0, lastDate: null }; bySupplier.set(t.supplierId, agg); }
    if (t.type === 'purchase') agg.purchases += t.amount;
    else if (t.type === 'payment') agg.payments += t.amount;
    else if (t.type === 'adjustment') agg.adjustments += t.amount;
    agg.count += 1;
    if (!agg.lastDate || t.date > agg.lastDate) agg.lastDate = t.date;
  }
  return suppliers.map((s) => {
    const agg = bySupplier.get(s.id) || { purchases: 0, payments: 0, adjustments: 0, count: 0, lastDate: null };
    const opening = s.openingBalance || 0;
    const debt = opening + agg.purchases - agg.payments + agg.adjustments;
    return { ...s, ...agg, opening, debt };
  });
}

/* ------------------------------------------------------------------ */
/* العملاء: إجمالي المشتريات من كل الموردين (يُحسب من الفواتير)         */
/* ------------------------------------------------------------------ */

export async function customerTotals() {
  const [customers, invoices] = await Promise.all([listCustomers({ status: 'all' }), getAll('invoices')]);
  const byCustomer = new Map();
  for (const inv of invoices) {
    if (!inv.customerId) continue;
    if (inv.status !== 'approved') continue;
    let agg = byCustomer.get(inv.customerId);
    if (!agg) { agg = { total: 0, count: 0, suppliers: new Set(), lastDate: null }; byCustomer.set(inv.customerId, agg); }
    agg.total += inv.total || 0;
    agg.count += 1;
    if (inv.supplierId) agg.suppliers.add(inv.supplierId);
    if (!agg.lastDate || inv.date > agg.lastDate) agg.lastDate = inv.date;
  }
  return customers.map((c) => {
    const agg = byCustomer.get(c.id) || { total: 0, count: 0, suppliers: new Set(), lastDate: null };
    return { ...c, purchases: agg.total, invoiceCount: agg.count, supplierCount: agg.suppliers.size, lastDate: agg.lastDate };
  });
}

/* ------------------------------------------------------------------ */
/* لوحة التحكم                                                         */
/* ------------------------------------------------------------------ */

export async function dashboard() {
  const [suppliers, txs, invoices, customers] = await Promise.all([
    getAll('suppliers'), getAll('transactions'), getAll('invoices'), getAll('customers'),
  ]);
  const activeSuppliers = suppliers.filter((s) => s.status === 'active');
  const live = txs.filter((t) => t.status === 'approved');
  const purchases = live.filter((t) => t.type === 'purchase').reduce((a, t) => a + t.amount, 0);
  const payments = live.filter((t) => t.type === 'payment').reduce((a, t) => a + t.amount, 0);
  const adjustments = live.filter((t) => t.type === 'adjustment').reduce((a, t) => a + t.amount, 0);
  const openingTotal = activeSuppliers.reduce((a, s) => a + (s.openingBalance || 0), 0);

  const nameById = new Map(suppliers.map((s) => [s.id, s]));
  const perSupplier = new Map();
  for (const t of live) {
    let agg = perSupplier.get(t.supplierId);
    if (!agg) { agg = { purchases: 0, payments: 0, adjustments: 0, count: 0, lastDate: null }; perSupplier.set(t.supplierId, agg); }
    if (t.type === 'purchase') agg.purchases += t.amount;
    else if (t.type === 'payment') agg.payments += t.amount;
    else agg.adjustments += t.amount;
    agg.count += 1;
    if (!agg.lastDate || t.date > agg.lastDate) agg.lastDate = t.date;
  }

  let debtTotal = 0;
  let creditTotal = 0;
  let debtors = 0;
  const debtList = [];
  for (const s of activeSuppliers) {
    const agg = perSupplier.get(s.id) || { purchases: 0, payments: 0, adjustments: 0, count: 0, lastDate: null };
    const debt = (s.openingBalance || 0) + agg.purchases - agg.payments + agg.adjustments;
    if (debt > 0) { debtTotal += debt; debtors += 1; }
    else if (debt < 0) creditTotal += -debt;
    debtList.push({ supplier: s, debt, purchases: agg.purchases, payments: agg.payments, lastDate: agg.lastDate });
  }
  debtList.sort((a, b) => b.debt - a.debt);

  const recent = live
    .slice()
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
    .slice(0, 8)
    .map((t) => ({ ...t, supplierName: (nameById.get(t.supplierId) || {}).name || 'مورد محذوف' }));

  const topSuppliers = debtList
    .slice()
    .sort((a, b) => (b.purchases + b.payments) - (a.purchases + a.payments))
    .filter((x) => x.purchases + x.payments > 0)
    .slice(0, 5);

  const alerts = debtList.filter((d) => d.debt > 0).slice(0, 5);

  return {
    totals: {
      purchases, payments, adjustments,
      debt: debtTotal, credit: creditTotal,
      openingTotal,
      netDebt: openingTotal + purchases - payments + adjustments,
    },
    counts: {
      suppliers: activeSuppliers.length,
      archivedSuppliers: suppliers.length - activeSuppliers.length,
      customers: customers.filter((c) => c.status === 'active').length,
      invoices: invoices.filter((i) => i.status !== 'void').length,
      needsReview: invoices.filter((i) => i.status === 'draft').length,
      approvedInvoices: invoices.filter((i) => i.status === 'approved').length,
      invoiceValue: invoices.filter((i) => i.status === 'approved').reduce((a, i) => a + (i.total || 0), 0),
      redInvoices: invoices.filter((i) => i.status !== 'void' && i.auditStatus === 'red').length,
      debtors,
      transactions: live.length,
    },
    recent, topSuppliers, alerts, debtList,
  };
}

/* ------------------------------------------------------------------ */
/* سجل التدقيق                                                         */
/* ------------------------------------------------------------------ */

export async function auditLog({ limit = 100, entity = null } = {}) {
  const rows = await getAll('audit');
  const filtered = entity ? rows.filter((r) => r.entity === entity) : rows;
  filtered.sort((a, b) => (b.ts || '').localeCompare(a.ts || ''));
  return filtered.slice(0, limit);
}

export async function auditCount() {
  const db = await openDB();
  return reqP(db.transaction('audit', 'readonly').objectStore('audit').count());
}

/* ------------------------------------------------------------------ */
/* النسخ الاحتياطي والاستيراد                                          */
/* ------------------------------------------------------------------ */

const BACKUP_STORES = ['meta', 'suppliers', 'customers', 'invoices', 'invoiceItems', 'transactions', 'attachments', 'audit'];

export async function exportData() {
  const data = {};
  for (const s of BACKUP_STORES) {
    const rows = await getAll(s);
    // صور الإيصالات بتُصدَّر كـ base64 عشان النسخة تفضل كاملة
    data[s] = s === 'attachments'
      ? await Promise.all(rows.map(async (r) => ({ ...r, blob: undefined, data: r.blob ? await blobToBase64(r.blob) : null })))
      : s === 'meta'
        ? rows.filter((r) => !String(r.key || '').startsWith('secret:')) // مفاتيح وأسرار لا تخرج في نسخة احتياطية
        : rows;
  }
  return {
    app: APP_ID,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: nowISO(),
    counts: {
      suppliers: data.suppliers.length,
      customers: data.customers.length,
      transactions: data.transactions.length,
      invoices: data.invoices.length,
      attachments: data.attachments.length,
      audit: data.audit.length,
    },
    data,
  };
}

export function validateBackup(obj) {
  if (!obj || typeof obj !== 'object') return 'الملف ليس نسخة احتياطية صالحة';
  if (obj.app !== APP_ID) return 'الملف لا ينتمي لهذا التطبيق';
  if (!obj.data || !Array.isArray(obj.data.suppliers) || !Array.isArray(obj.data.transactions)) return 'النسخة ناقصة البيانات الأساسية';
  if (Number(obj.schemaVersion) > SCHEMA_VERSION) return 'النسخة أحدث من إصدار التطبيق الحالي';
  return null;
}

/** استبدال كامل بعد أخذ نسخة أمان تلقائية */
export async function importData(obj, { keepAuth = true } = {}) {
  const problem = validateBackup(obj);
  if (problem) throw new AppError('IMPORT_INVALID', problem);
  await maybeSnapshot({ force: true, reason: 'قبل الاستيراد' });
  const stores = ['suppliers', 'customers', 'invoices', 'invoiceItems', 'transactions', 'attachments', 'audit', 'meta'];
  const restored = {};
  for (const s of ['suppliers', 'customers', 'invoices', 'invoiceItems', 'transactions', 'attachments', 'audit']) {
    restored[s] = (obj.data[s] || []).map((r) => {
      if (s === 'attachments' && r && r.data) {
        const { data, ...rest } = r;
        return { ...rest, blob: base64ToBlob(data, r.mime) };
      }
      return r;
    });
  }
  await atomic(stores, 'readwrite', (tx) => {
    for (const s of stores) {
      if (keepAuth || s !== 'meta') tx.objectStore(s).clear();
    }
    for (const s of Object.keys(restored)) {
      for (const r of restored[s]) tx.objectStore(s).put(r);
    }
    tx.objectStore('audit').add(auditRec('import', 'database', 'all', null,
      { suppliers: (obj.data.suppliers || []).length, transactions: (obj.data.transactions || []).length },
      `استيراد نسخة احتياطية بتاريخ ${obj.exportedAt || 'غير معروف'}`));
  });
  return true;
}

/** نسخة أمان داخلية تلقائية (تُحفظ داخل الجهاز) */
export async function maybeSnapshot({ force = false, reason = '' } = {}) {
  const meta = await getOne('meta', 'lastSnapshot');
  const today = nowISO().slice(0, 10);
  if (!force && meta && meta.value && meta.value.day === today) return null;
  const data = await exportData();
  const rec = { id: uid(), ts: nowISO(), day: today, reason: reason || 'تلقائي', payload: data };
  await putOne('snapshots', rec);
  await putOne('meta', { key: 'lastSnapshot', value: { day: today, ts: rec.ts } });
  // نحتفظ بآخر 3 نسخ داخلية فقط
  const all = (await getAll('snapshots')).sort((a, b) => (b.ts || '').localeCompare(a.ts || ''));
  const extra = all.slice(3);
  if (extra.length) {
    const db = await openDB();
    const tx = db.transaction('snapshots', 'readwrite');
    for (const e of extra) tx.objectStore('snapshots').delete(e.id);
    await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
  }
  return rec;
}

export async function listSnapshots() {
  const all = await getAll('snapshots');
  return all.sort((a, b) => (b.ts || '').localeCompare(a.ts || '')).map((s) => ({
    id: s.id, ts: s.ts, reason: s.reason,
    counts: s.payload && s.payload.counts ? s.payload.counts : null,
  }));
}

export async function readSnapshot(id) {
  return getOne('snapshots', id);
}

/** يستخدمه الاختبار الآلي فقط */
export async function clearAllData() {
  const db = await openDB();
  const stores = Array.from(db.objectStoreNames);
  const tx = db.transaction(stores, 'readwrite');
  for (const s of stores) tx.objectStore(s).clear();
  await new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); });
}

/* ------------------------------------------------------------------ */
/* الفواتير (المرحلة 2)                                                */
/* ------------------------------------------------------------------ */

import { auditInvoice, computeTotals, nameKey, normalizeInvoiceNumber } from './audit-engine.js';

/** سياق التدقيق لمورد: فواتيره السابقة + تاريخ أسعار الأصناف */
export async function invoiceContext(supplierId, { excludeInvoiceId = null } = {}) {
  const [invoices, items] = await Promise.all([getAll('invoices'), getAll('invoiceItems')]);
  const live = invoices.filter((i) => i.status !== 'void');
  const supplierInvoices = live
    .filter((i) => i.supplierId === supplierId)
    .map((i) => ({ id: i.id, number: i.number, date: i.date, total: i.total, itemCount: (i.items || []).length }));

  const liveIds = new Set(live.map((i) => i.id));
  const priceHistory = new Map();
  const rows = items
    .filter((it) => it.supplierId === supplierId && liveIds.has(it.invoiceId) && it.invoiceId !== excludeInvoiceId)
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || '').localeCompare(a.createdAt || ''));
  for (const it of rows) {
    const k = nameKey(it.name);
    if (!k || !Number.isInteger(it.unitPrice)) continue;
    const cur = priceHistory.get(k);
    if (!cur) {
      priceHistory.set(k, { lastPrice: it.unitPrice, lastDate: it.date, count: 1, min: it.unitPrice, max: it.unitPrice, lastQty: it.qty });
    } else {
      cur.count += 1;
      cur.min = Math.min(cur.min, it.unitPrice);
      cur.max = Math.max(cur.max, it.unitPrice);
    }
  }
  const seen = new Set();
  const suggestions = [];
  for (const it of rows) {
    const k = nameKey(it.name);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    suggestions.push({ name: it.name, lastPrice: it.unitPrice, lastDate: it.date });
  }
  return { supplierInvoices, priceHistory, invoices: live, suggestions };
}

/** يشغّل محرك التدقيق على فاتورة مع قراراتها المحفوظة */
export async function auditInvoiceById(invoice) {
  const ctx = await invoiceContext(invoice.supplierId, { excludeInvoiceId: invoice.id });
  return auditInvoice(invoice, ctx, invoice.resolutions || []);
}

function cleanItems(rawItems) {
  return (rawItems || []).map((it, i) => {
    const name = String(it.name || '').trim();
    const qty = Number.isInteger(it.qty) ? it.qty : 0;
    const unitPrice = Number.isInteger(it.unitPrice) ? it.unitPrice : 0;
    const totalEntered = Boolean(it.totalEntered) && Number.isInteger(it.total);
    return {
      id: it.id || uid(),
      lineNo: i + 1,
      name,
      qty,
      unitPrice,
      totalEntered,
      total: totalEntered ? it.total : Math.round((qty * unitPrice) / 1000),
    };
  });
}

function invoicePayload(input) {
  const items = cleanItems(input.items);
  const inv = {
    supplierId: input.supplierId,
    customerId: input.customerId || null,
    number: String(input.number || '').trim(),
    date: String(input.date || '').slice(0, 10),
    items,
    discountType: input.discountType === 'percent' ? 'percent' : 'amount',
    discountValue: Number.isInteger(input.discountValue) ? input.discountValue : 0,
    taxType: ['none', 'percent', 'amount'].includes(input.taxType) ? input.taxType : 'none',
    taxValue: Number.isInteger(input.taxValue) ? input.taxValue : 0,
    printedTotal: Number.isInteger(input.printedTotal) ? input.printedTotal : null,
    notes: String(input.notes || '').trim(),
  };
  const totals = computeTotals(inv);
  inv.itemsTotal = totals.itemsTotal;
  inv.discountAmount = totals.discountAmount;
  inv.taxAmount = totals.taxAmount;
  inv.total = totals.total;
  return inv;
}

function itemRows(invoice) {
  return (invoice.items || []).map((it) => ({
    id: it.id,
    invoiceId: invoice.id,
    supplierId: invoice.supplierId,
    customerId: invoice.customerId || null,
    name: it.name,
    nameKey: nameKey(it.name),
    qty: it.qty,
    unitPrice: it.unitPrice,
    total: it.total,
    date: invoice.date,
    invoiceStatus: invoice.status,
    createdAt: invoice.createdAt,
  }));
}

async function writeInvoiceAtomic(invoice, { replaceItems = false, note = '' } = {}) {
  return atomic(['invoices', 'invoiceItems', 'audit'], 'readwrite', (tx) => {
    tx.objectStore('invoices').put(invoice);
    if (replaceItems) {
      const idx = tx.objectStore('invoiceItems').index('invoiceId');
      const req = idx.openCursor(IDBKeyRange.only(invoice.id));
      req.onsuccess = () => {
        const cur = req.result;
        if (cur) { cur.delete(); cur.continue(); }
      };
    }
    for (const row of itemRows(invoice)) tx.objectStore('invoiceItems').put(row);
    tx.objectStore('audit').add(auditRec('save', 'invoice', invoice.id, null,
      { number: invoice.number, total: invoice.total, status: invoice.status, auditStatus: invoice.auditStatus },
      note || `حفظ فاتورة ${invoice.number || ''}`.trim()));
  });
}

export async function createInvoice(input) {
  const supplier = await getOne('suppliers', input.supplierId);
  if (!supplier) throw new AppError('SUP_NOT_FOUND', 'اختر المورد أولًا');
  const date = String(input.date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new AppError('INV_DATE_BAD', 'تاريخ الفاتورة غير صالح');
  const payload = invoicePayload({ ...input, date });
  if (!payload.items.length) throw new AppError('INV_ITEMS_EMPTY', 'أضف بندًا واحدًا على الأقل');
  if (payload.items.some((it) => !it.name)) throw new AppError('INV_ITEM_NAME', 'اسم الصنف مطلوب في كل بند');

  const ts = nowISO();
  const invoice = { id: uid(), ...payload, status: 'draft', resolutions: [], createdAt: ts, updatedAt: ts };
  const audit = await auditInvoiceById(invoice);
  invoice.auditStatus = audit.status;
  invoice.auditCounts = audit.counts;
  await writeInvoiceAtomic(invoice, { replaceItems: true, note: `إنشاء فاتورة ${invoice.number || 'بدون رقم'} — ${supplier.name}` });
  return invoice;
}

export async function updateInvoice(id, input) {
  const cur = await getOne('invoices', id);
  if (!cur) throw new AppError('INV_NOT_FOUND', 'الفاتورة غير موجودة');
  if (cur.status === 'approved') throw new AppError('INV_APPROVED', 'الفاتورة معتمدة — لا يمكن تعديلها. الغِها وسجّل واحدة جديدة (الإلغاء محفوظ في السجل).');
  if (cur.status === 'void') throw new AppError('INV_VOID', 'الفاتورة ملغاة');
  const date = String(input.date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new AppError('INV_DATE_BAD', 'تاريخ الفاتورة غير صالح');
  const payload = invoicePayload({ ...input, date });
  if (!payload.items.length) throw new AppError('INV_ITEMS_EMPTY', 'أضف بندًا واحدًا على الأقل');
  if (payload.items.some((it) => !it.name)) throw new AppError('INV_ITEM_NAME', 'اسم الصنف مطلوب في كل بند');
  const next = { ...cur, ...payload, updatedAt: nowISO() };
  const audit = await auditInvoiceById(next);
  next.auditStatus = audit.status;
  next.auditCounts = audit.counts;
  await writeInvoiceAtomic(next, { replaceItems: true, note: `تعديل فاتورة ${next.number || ''}`.trim() });
  return next;
}

/** قبول اختلاف مع تسجيل السبب (موافقة المستخدم) */
export async function resolveFinding(id, key, reason) {
  const cur = await getOne('invoices', id);
  if (!cur) throw new AppError('INV_NOT_FOUND', 'الفاتورة غير موجودة');
  if (cur.status === 'approved') throw new AppError('INV_APPROVED', 'الفاتورة معتمدة');
  const why = String(reason || '').trim();
  if (why.length < 3) throw new AppError('RESOLVE_REASON', 'اكتب سبب قبول الاختلاف (3 أحرف على الأقل)');
  const resolutions = (cur.resolutions || []).filter((r) => r.key !== key);
  resolutions.push({ key, reason: why, at: nowISO() });
  const next = { ...cur, resolutions, updatedAt: nowISO() };
  const audit = await auditInvoiceById(next);
  next.auditStatus = audit.status;
  next.auditCounts = audit.counts;
  await atomic(['invoices', 'audit'], 'readwrite', (tx) => {
    tx.objectStore('invoices').put(next);
    tx.objectStore('audit').add(auditRec('resolve', 'invoice', id, null, { key, reason: why }, `قبول اختلاف في فاتورة ${cur.number || ''}: ${why}`));
  });
  return next;
}

export async function approveInvoice(id, actor = 'المستخدم') {
  const cur = await getOne('invoices', id);
  if (!cur) throw new AppError('INV_NOT_FOUND', 'الفاتورة غير موجودة');
  if (cur.status === 'approved') throw new AppError('INV_APPROVED', 'الفاتورة معتمدة بالفعل');
  if (cur.status === 'void') throw new AppError('INV_VOID', 'الفاتورة ملغاة');
  const audit = await auditInvoiceById(cur);
  if (!audit.canApprove) {
    const err = new AppError('INV_AUDIT_BLOCK', `لا يمكن اعتماد الفاتورة: فيها ${audit.counts.red} خطأ حسابي لم يُحسم`);
    err.findings = audit.findings.filter((f) => f.blocking);
    throw err;
  }
  const supplier = await getOne('suppliers', cur.supplierId);
  const ts = nowISO();
  const txId = uid();
  // المبلغ المُسجَّل = الإجمالي المكتوب على الفاتورة الورقية إن وُجد، وإلا المحسوب.
  // (لو فيه فرق بينهم، المستخدم لازم يكون قبله صراحةً قبل الاعتماد)
  const recordAmount = Number.isInteger(cur.printedTotal) ? cur.printedTotal : audit.totals.total;
  const transaction = {
    id: txId, supplierId: cur.supplierId, type: 'purchase', amount: recordAmount,
    date: cur.date, method: '', ref: cur.number || '',
    notes: `فاتورة${cur.number ? ' رقم ' + cur.number : ''}`,
    source: 'invoice', invoiceId: cur.id, status: 'approved',
    createdAt: ts, updatedAt: ts, createdBy: actor,
  };
  const next = {
    ...cur, status: 'approved', approvedAt: ts, updatedAt: ts,
    auditStatus: audit.status, auditCounts: audit.counts, transactionId: txId,
    itemsTotal: audit.totals.itemsTotal, discountAmount: audit.totals.discountAmount,
    taxAmount: audit.totals.taxAmount, computedTotal: audit.totals.total, total: recordAmount,
  };
  await atomic(['invoices', 'invoiceItems', 'transactions', 'audit'], 'readwrite', (tx) => {
    tx.objectStore('invoices').put(next);
    for (const row of itemRows(next)) tx.objectStore('invoiceItems').put(row);
    tx.objectStore('transactions').add(transaction);
    tx.objectStore('audit').add(auditRec('approve', 'invoice', id, { status: cur.status }, { status: 'approved', total: next.total },
      `اعتماد فاتورة ${next.number || ''} بمبلغ ${(next.total / 100).toFixed(2)} ج.م — ${supplier ? supplier.name : ''}`));
  });
  return next;
}

export async function voidInvoice(id, reason) {
  const cur = await getOne('invoices', id);
  if (!cur) throw new AppError('INV_NOT_FOUND', 'الفاتورة غير موجودة');
  if (cur.status === 'void') throw new AppError('INV_VOID', 'الفاتورة ملغاة بالفعل');
  const why = String(reason || '').trim();
  if (why.length < 3) throw new AppError('INV_VOID_REASON', 'سبب الإلغاء مطلوب (3 أحرف على الأقل)');
  const ts = nowISO();
  const next = { ...cur, status: 'void', voidReason: why, voidedAt: ts, updatedAt: ts };
  await atomic(['invoices', 'invoiceItems', 'transactions', 'audit'], 'readwrite', (tx) => {
    tx.objectStore('invoices').put(next);
    for (const row of itemRows(next)) tx.objectStore('invoiceItems').put(row);
    if (cur.transactionId) {
      const getTx = tx.objectStore('transactions').get(cur.transactionId);
      getTx.onsuccess = () => {
        const t = getTx.result;
        if (t && t.status !== 'void') {
          tx.objectStore('transactions').put({ ...t, status: 'void', voidedAt: ts, voidReason: `إلغاء الفاتورة: ${why}`, updatedAt: ts });
        }
      };
    }
    tx.objectStore('audit').add(auditRec('void', 'invoice', id, { status: cur.status }, { status: 'void', voidReason: why }, `إلغاء فاتورة ${cur.number || ''}: ${why}`));
  });
  return next;
}

export async function listInvoices({ q = '', status = 'all', auditStatus = 'all', supplierId = null, customerId = null, limit = null } = {}) {
  const all = await getAll('invoices');
  const term = String(q || '').trim().toLowerCase();
  let rows = all.filter((i) => (status === 'all' ? true : i.status === status));
  if (auditStatus !== 'all') rows = rows.filter((i) => i.auditStatus === auditStatus);
  if (supplierId) rows = rows.filter((i) => i.supplierId === supplierId);
  if (customerId) rows = rows.filter((i) => i.customerId === customerId);
  if (term) rows = rows.filter((i) => `${i.number} ${i.notes || ''}`.toLowerCase().includes(term));
  rows.sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || '').localeCompare(a.createdAt || ''));
  return limit ? rows.slice(0, limit) : rows;
}

export async function getInvoice(id) {
  return getOne('invoices', id);
}

export async function invoiceStats() {
  const rows = await getAll('invoices');
  const live = rows.filter((i) => i.status !== 'void');
  return {
    total: live.length,
    approved: live.filter((i) => i.status === 'approved').length,
    drafts: live.filter((i) => i.status === 'draft').length,
    red: live.filter((i) => i.auditStatus === 'red').length,
    yellow: live.filter((i) => i.auditStatus === 'yellow').length,
    green: live.filter((i) => i.auditStatus === 'green').length,
    voided: rows.length - live.length,
    approvedValue: live.filter((i) => i.status === 'approved').reduce((a, i) => a + (i.total || 0), 0),
  };
}

/* ------------------------------------------------------------------ */
/* المدفوعات والإيصالات (المرحلة 3)                                     */
/* ------------------------------------------------------------------ */

const PAYMENT_METHODS = ['نقدي', 'تحويل بنكي', 'إنستاباي', 'شيك', 'أخرى'];
export { PAYMENT_METHODS };

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(blob);
  });
}

function base64ToBlob(b64, mime) {
  const bin = atob(b64);
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime || 'application/octet-stream' });
}

/** إنشاء دفعة (مسودة لحد الاعتماد) مع إيصال صورة اختياري */
export async function createPayment({ supplierId, date, amount, method, ref, notes, receipt }) {
  const supplier = await getOne('suppliers', supplierId);
  if (!supplier) throw new AppError('SUP_NOT_FOUND', 'اختر المورد');
  if (!Number.isInteger(amount) || amount <= 0) throw new AppError('PAY_AMOUNT', 'المبلغ لازم يكون أكبر من صفر');
  const d = String(date || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new AppError('PAY_DATE', 'تاريخ الدفع غير صالح');
  const ts = nowISO();
  const id = uid();
  const rec = {
    id, supplierId, type: 'payment', amount, date: d,
    method: String(method || '').trim(), ref: String(ref || '').trim(),
    notes: String(notes || '').trim(),
    source: 'manual', invoiceId: null, status: 'draft',
    receiptId: receipt && receipt.blob ? `rc-${id}` : null,
    createdAt: ts, updatedAt: ts, createdBy: 'المستخدم',
  };
  const stores = receipt && receipt.blob ? ['transactions', 'attachments', 'audit'] : ['transactions', 'audit'];
  await atomic(stores, 'readwrite', (tx) => {
    tx.objectStore('transactions').add(rec);
    if (receipt && receipt.blob) {
      tx.objectStore('attachments').put({
        id: rec.receiptId, ownerId: id, kind: 'receipt',
        mime: receipt.mime || receipt.blob.type || 'image/jpeg',
        name: receipt.name || 'receipt.jpg',
        size: receipt.blob.size, blob: receipt.blob, createdAt: ts,
      });
    }
    tx.objectStore('audit').add(auditRec('create', 'transaction', id, null,
      { type: 'payment', amount, status: 'draft' },
      `تسجيل دفعة (بانتظار الاعتماد) بمبلغ ${fmtMoney(amount)} ج.م — ${supplier.name}`));
  });
  return rec;
}

export async function approvePayment(id) {
  const cur = await getOne('transactions', id);
  if (!cur) throw new AppError('TX_NOT_FOUND', 'الدفعة غير موجودة');
  if (cur.status === 'approved') throw new AppError('TX_APPROVED', 'الدفعة معتمدة بالفعل');
  if (cur.status === 'void') throw new AppError('TX_VOID', 'الدفعة ملغاة');
  const next = { ...cur, status: 'approved', approvedAt: nowISO(), updatedAt: nowISO() };
  const supplier = await getOne('suppliers', cur.supplierId);
  await atomic(['transactions', 'audit'], 'readwrite', (tx) => {
    tx.objectStore('transactions').put(next);
    tx.objectStore('audit').add(auditRec('approve', 'transaction', id, { status: cur.status }, { status: 'approved' },
      `اعتماد دفعة بمبلغ ${fmtMoney(cur.amount)} ج.م — ${supplier ? supplier.name : ''}`));
  });
  return next;
}

export async function listPayments({ supplierId = null, status = 'all', limit = null } = {}) {
  const rows = (await listTransactions({ supplierId })).filter((t) => t.type === 'payment');
  const filtered = status === 'all' ? rows : rows.filter((t) => t.status === status);
  return limit ? filtered.slice(0, limit) : filtered;
}

export async function getReceipt(txId) {
  const db = await openDB();
  const rows = await reqP(db.transaction('attachments', 'readonly').objectStore('attachments').index('ownerId').getAll(txId));
  return rows && rows.length ? rows[0] : null;
}

/* ------------------------------------------------------------------ */
/* كشف حساب المورد (المرحلة 3)                                          */
/* ------------------------------------------------------------------ */

export async function statement({ supplierId, from, to }) {
  const supplier = await getOne('suppliers', supplierId);
  if (!supplier) throw new AppError('SUP_NOT_FOUND', 'المورد غير موجود');
  const [txs, invoices] = await Promise.all([
    listTransactions({ supplierId }),
    getAll('invoices'),
  ]);
  const live = txs.filter((t) => t.status === 'approved');
  const invs = invoices.filter((i) => i.supplierId === supplierId && i.status === 'approved');

  const entries = [
    ...invs.map((i) => ({
      date: i.date, kind: 'invoice', id: i.id, ref: i.number || '',
      label: 'فاتورة', debit: i.total || 0, credit: 0,
    })),
    ...live.filter((t) => t.type === 'payment').map((t) => ({
      date: t.date, kind: 'payment', id: t.id, ref: t.ref || '',
      label: `دفعة${t.method ? ' — ' + t.method : ''}`, debit: 0, credit: t.amount,
    })),
    ...live.filter((t) => t.type === 'purchase' && t.source !== 'invoice').map((t) => ({
      date: t.date, kind: 'purchase', id: t.id, ref: t.ref || '',
      label: 'شراء (قيد يدوي)', debit: t.amount, credit: 0,
    })),
    ...live.filter((t) => t.type === 'adjustment').map((t) => ({
      date: t.date, kind: 'adjustment', id: t.id, ref: '',
      label: 'تسوية', debit: t.amount > 0 ? t.amount : 0, credit: t.amount < 0 ? -t.amount : 0,
    })),
  ].sort((a, b) => (a.date || '').localeCompare(b.date || ''));

  const before = entries.filter((e) => e.date < from);
  const opening = (supplier.openingBalance || 0) + before.reduce((a, e) => a + e.debit - e.credit, 0);
  const inRange = entries.filter((e) => e.date >= from && e.date <= to);
  let bal = opening;
  const rows = inRange.map((e) => {
    bal += e.debit - e.credit;
    return { ...e, balance: bal };
  });
  return {
    supplier, from, to, opening, rows,
    totals: {
      debit: rows.reduce((a, r) => a + r.debit, 0),
      credit: rows.reduce((a, r) => a + r.credit, 0),
    },
    closing: bal,
    counts: {
      invoices: rows.filter((r) => r.kind === 'invoice').length,
      payments: rows.filter((r) => r.kind === 'payment').length,
    },
  };
}

/* ------------------------------------------------------------------ */
/* التقارير الأسبوعية (المرحلة 4)                                       */
/* ------------------------------------------------------------------ */

const isoOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** حدود الأسبوع (يبدأ السبت) — offset بالسالب للأسابيع السابقة */
export function weekRange(anchorISO, offset = 0) {
  const d = new Date(`${anchorISO}T00:00:00`);
  const sinceSat = (d.getDay() + 1) % 7;
  const start = new Date(d);
  start.setDate(d.getDate() - sinceSat + offset * 7);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  return { from: isoOf(start), to: isoOf(end) };
}

/** كل حركات المورد (فواتير معتمدة + دفعات معتمدة + قيود يدوية) كسطور مدين/دائن */
function ledgerEntries(supplier, invoices, txs) {
  const invs = invoices.filter((i) => i.supplierId === supplier.id && i.status === 'approved');
  const live = txs.filter((t) => t.supplierId === supplier.id && t.status === 'approved');
  const entries = [
    ...invs.map((i) => ({ date: i.date, kind: 'invoice', id: i.id, ref: i.number || '', label: 'فاتورة', debit: i.total || 0, credit: 0, invoiceId: i.id })),
    ...live.filter((t) => t.type === 'payment').map((t) => ({ date: t.date, kind: 'payment', id: t.id, ref: t.ref || '', label: 'دفعة', debit: 0, credit: t.amount })),
    ...live.filter((t) => t.type === 'purchase' && t.source !== 'invoice').map((t) => ({ date: t.date, kind: 'purchase', id: t.id, ref: t.ref || '', label: 'شراء يدوي', debit: t.amount, credit: 0 })),
    ...live.filter((t) => t.type === 'adjustment').map((t) => ({ date: t.date, kind: 'adjustment', id: t.id, ref: '', label: 'تسوية', debit: t.amount > 0 ? t.amount : 0, credit: t.amount < 0 ? -t.amount : 0 })),
  ].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
  return entries;
}

/** تقرير أسبوعي لمورد واحد */
export async function weeklySupplierReport(supplierId, from, to) {
  const supplier = await getOne('suppliers', supplierId);
  if (!supplier) throw new AppError('SUP_NOT_FOUND', 'المورد غير موجود');
  const [invoices, txs, items] = await Promise.all([getAll('invoices'), getAll('transactions'), getAll('invoiceItems')]);
  const entries = ledgerEntries(supplier, invoices, txs);

  const opening = (supplier.openingBalance || 0) + entries.filter((e) => e.date < from).reduce((a, e) => a + e.debit - e.credit, 0);
  const inWeek = entries.filter((e) => e.date >= from && e.date <= to);
  const purchases = inWeek.filter((e) => e.kind === 'invoice' || e.kind === 'purchase').reduce((a, e) => a + e.debit, 0);
  const payments = inWeek.filter((e) => e.kind === 'payment').reduce((a, e) => a + e.credit, 0);
  const closing = opening + inWeek.reduce((a, e) => a + e.debit - e.credit, 0);

  const approvedInWeek = invoices.filter((i) => i.supplierId === supplierId && i.status === 'approved' && i.date >= from && i.date <= to);
  const draftsInWeek = invoices.filter((i) => i.supplierId === supplierId && i.status === 'draft' && i.date >= from && i.date <= to);
  const withIssues = invoices.filter((i) => i.supplierId === supplierId && i.status !== 'void' && i.date >= from && i.date <= to && (i.auditStatus === 'red' || i.auditStatus === 'yellow'));

  // مقارنة أسعار الأصناف: متوسط سعر هذا الأسبوع مقابل آخر سعر قبل الأسبوع
  const liveIds = new Set(invoices.filter((i) => i.status === 'approved').map((i) => i.id));
  const weekItems = items.filter((it) => it.supplierId === supplierId && liveIds.has(it.invoiceId) && it.date >= from && it.date <= to);
  const prevItems = items.filter((it) => it.supplierId === supplierId && liveIds.has(it.invoiceId) && it.date < from)
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const prevByKey = new Map();
  for (const it of prevItems) if (!prevByKey.has(it.nameKey)) prevByKey.set(it.nameKey, it);

  const agg = new Map();
  for (const it of weekItems) {
    const cur = agg.get(it.nameKey) || { name: it.name, qty: 0, value: 0, min: Infinity, max: -Infinity };
    cur.qty += it.qty;
    cur.value += it.total;
    cur.min = Math.min(cur.min, it.unitPrice);
    cur.max = Math.max(cur.max, it.unitPrice);
    agg.set(it.nameKey, cur);
  }
  const priceChanges = [];
  for (const [key, cur] of agg) {
    const avg = cur.qty ? Math.round((cur.value * 1000) / cur.qty) : 0;
    const prev = prevByKey.get(key);
    priceChanges.push({
      name: cur.name, qty: cur.qty, value: cur.value, avgPrice: avg,
      minPrice: cur.min, maxPrice: cur.max,
      prevPrice: prev ? prev.unitPrice : null, prevDate: prev ? prev.date : null,
      changeBp: prev && prev.unitPrice ? Math.round(((avg - prev.unitPrice) / prev.unitPrice) * 10000) : null,
    });
  }
  priceChanges.sort((a, b) => Math.abs(b.changeBp || 0) - Math.abs(a.changeBp || 0));
  const topItems = priceChanges.slice().sort((a, b) => b.value - a.value).slice(0, 5);

  return {
    supplier, from, to,
    opening, closing, delta: closing - opening,
    purchases, payments,
    counts: {
      invoices: approvedInWeek.length,
      drafts: draftsInWeek.length,
      draftValue: draftsInWeek.reduce((a, i) => a + (i.total || 0), 0),
      issues: withIssues.length,
      items: weekItems.length,
      distinctItems: agg.size,
      movements: inWeek.length,
    },
    drafts: draftsInWeek.map((i) => ({ id: i.id, number: i.number, date: i.date, total: i.total, auditStatus: i.auditStatus })),
    issues: withIssues.map((i) => ({ id: i.id, number: i.number, date: i.date, auditStatus: i.auditStatus, total: i.total })),
    priceChanges,
    topItems,
    hasData: inWeek.length > 0 || draftsInWeek.length > 0,
  };
}

/** تقرير إجمالي لكل الموردين في أسبوع */
export async function weeklySummary(from, to) {
  const [suppliers, invoices, txs] = await Promise.all([
    getAll('suppliers'), getAll('invoices'), getAll('transactions'),
  ]);
  const active = suppliers.filter((s) => s.status === 'active');
  const perSupplier = [];
  for (const s of active) {
    const entries = ledgerEntries(s, invoices, txs);
    const opening = (s.openingBalance || 0) + entries.filter((e) => e.date < from).reduce((a, e) => a + e.debit - e.credit, 0);
    const inWeek = entries.filter((e) => e.date >= from && e.date <= to);
    const purchases = inWeek.filter((e) => e.kind === 'invoice' || e.kind === 'purchase').reduce((a, e) => a + e.debit, 0);
    const payments = inWeek.filter((e) => e.kind === 'payment').reduce((a, e) => a + e.credit, 0);
    const closing = opening + inWeek.reduce((a, e) => a + e.debit - e.credit, 0);
    const invs = invoices.filter((i) => i.supplierId === s.id && i.date >= from && i.date <= to);
    perSupplier.push({
      id: s.id, name: s.name, code: s.code,
      opening, closing, purchases, payments, delta: closing - opening,
      invoices: invs.filter((i) => i.status === 'approved').length,
      drafts: invs.filter((i) => i.status === 'draft').length,
      issues: invs.filter((i) => i.status !== 'void' && (i.auditStatus === 'red' || i.auditStatus === 'yellow')).length,
    });
  }
  const totals = perSupplier.reduce((a, r) => ({
    purchases: a.purchases + r.purchases,
    payments: a.payments + r.payments,
    opening: a.opening + r.opening,
    closing: a.closing + r.closing,
    invoices: a.invoices + r.invoices,
    drafts: a.drafts + r.drafts,
    issues: a.issues + r.issues,
  }), { purchases: 0, payments: 0, opening: 0, closing: 0, invoices: 0, drafts: 0, issues: 0 });

  // أخطاء التدقيق في الأسبوع (كل الموردين)
  const issueList = invoices
    .filter((i) => i.status !== 'void' && i.date >= from && i.date <= to && (i.auditStatus === 'red' || i.auditStatus === 'yellow'))
    .map((i) => ({ id: i.id, supplierId: i.supplierId, number: i.number, date: i.date, total: i.total, auditStatus: i.auditStatus }))
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  const top = perSupplier.slice().sort((a, b) => b.purchases - a.purchases).filter((r) => r.purchases > 0).slice(0, 5);
  const risers = perSupplier.slice().sort((a, b) => b.delta - a.delta).filter((r) => r.delta > 0).slice(0, 5);

  return { from, to, perSupplier, totals, issueList, top, risers, hasData: totals.purchases > 0 || totals.payments > 0 || totals.drafts > 0 };
}

/* ------------------------------------------------------------------ */
/* الأسرار المحلية (مفتاح جوجل) + صور الفواتير (المرحلة 5)               */
/* ------------------------------------------------------------------ */

export async function getSecret(name) {
  const row = await getOne('meta', `secret:${name}`);
  return row ? row.value : null;
}

export async function setSecret(name, value) {
  const db = await openDB();
  const tx = db.transaction('meta', 'readwrite');
  const store = tx.objectStore('meta');
  if (value) store.put({ key: `secret:${name}`, value, updatedAt: nowISO() });
  else store.delete(`secret:${name}`);
  return new Promise((res, rej) => { tx.oncomplete = () => res(Boolean(value)); tx.onerror = () => rej(tx.error); });
}

export async function attachInvoiceImage(invoiceId, { blob, mime, name }) {
  if (!blob) return null;
  const id = `img-${invoiceId}`;
  const rec = {
    id, ownerId: invoiceId, kind: 'invoice-image',
    mime: mime || blob.type || 'image/jpeg',
    name: name || 'invoice.jpg', size: blob.size, blob, createdAt: nowISO(),
  };
  const inv = await getOne('invoices', invoiceId);
  await atomic(['attachments', 'invoices'], 'readwrite', (tx) => {
    tx.objectStore('attachments').put(rec);
    if (inv) tx.objectStore('invoices').put({ ...inv, imageId: id, updatedAt: nowISO() });
  });
  return id;
}

export async function getInvoiceImage(invoiceId) {
  const inv = await getOne('invoices', invoiceId);
  if (!inv || !inv.imageId) return null;
  return getOne('attachments', inv.imageId);
}

// js/views/home.js — لوحة التحكم
import * as db from '../db.js';
import { icon, esc } from '../ui.js';
import { money, moneyHTML, count, fmtDate, relTime } from '../format.js';
import { go } from '../nav.js';

export async function renderHome() {
  const d = await db.dashboard();
  const t = d.totals;
  const c = d.counts;
  const empty = c.suppliers === 0 && c.transactions === 0;

  const alertsHtml = d.alerts.length
    ? `<div class="card">
        <div class="card__head"><div class="card__title">${icon('alert')} تنبيهات المديونيات</div><span class="card__hint">${count(c.debtors)} مورد</span></div>
        <div class="rows" style="box-shadow:none">
          ${d.alerts.map((a) => `
            <button class="row" data-goto="/supplier/${a.supplier.id}">
              <div class="avatar avatar--amber">${esc((a.supplier.name || '؟').trim().charAt(0))}</div>
              <div class="row__main">
                <div class="row__title">${esc(a.supplier.name)}</div>
                <div class="row__meta"><span class="chip chip--muted">${esc(a.supplier.code)}</span>${a.lastDate ? `<span>آخر حركة ${esc(fmtDate(a.lastDate))}</span>` : '<span>لا توجد حركات</span>'}</div>
              </div>
              <div class="row__value" style="color:var(--danger)">${moneyHTML(a.debt)}</div>
            </button>`).join('')}
        </div>
      </div>`
    : '';

  const recentHtml = d.recent.length
    ? `<div class="card">
        <div class="card__head"><div class="card__title">أحدث العمليات</div></div>
        <div class="rows" style="box-shadow:none">
          ${d.recent.map((r) => `
            <button class="row" data-goto="/supplier/${r.supplierId}">
              <div class="avatar ${r.type === 'payment' ? '' : 'avatar--amber'}">${icon(r.type === 'payment' ? 'wallet' : 'file')}</div>
              <div class="row__main">
                <div class="row__title">${r.type === 'payment' ? 'دفعة' : r.type === 'purchase' ? 'شراء' : 'تسوية'} — ${esc(r.supplierName)}</div>
                <div class="row__meta"><span>${esc(fmtDate(r.date))}</span>${r.notes ? `<span>${esc(r.notes.slice(0, 40))}</span>` : ''}</div>
              </div>
              <div class="row__value" style="color:${r.type === 'payment' ? 'var(--ok)' : 'var(--danger)'}">${moneyHTML(r.amount, { sign: r.type === 'payment' ? '−' : '+' })}</div>
            </button>`).join('')}
        </div>
      </div>`
    : '';

  const topHtml = d.topSuppliers.length
    ? `<div class="card">
        <div class="card__head"><div class="card__title">أكثر الموردين تعاملًا</div><span class="card__hint">بالمشتريات والمدفوعات</span></div>
        <div class="rows" style="box-shadow:none">
          ${d.topSuppliers.map((s, i) => `
            <button class="row" data-goto="/supplier/${s.supplier.id}">
              <div class="avatar">${esc(String(i + 1))}</div>
              <div class="row__main">
                <div class="row__title">${esc(s.supplier.name)}</div>
                <div class="row__meta"><span>مشتريات ${moneyHTML(s.purchases)}</span><span>مدفوعات ${moneyHTML(s.payments)}</span></div>
              </div>
              <div class="row__value">${moneyHTML(s.debt)}<small>المديونية</small></div>
            </button>`).join('')}
        </div>
      </div>`
    : '';

  const emptyHtml = empty
    ? `<div class="card">
        <div class="empty">
          <div class="empty__icon">${icon('truck')}</div>
          <h3>ابدأ بإضافة أول مورد</h3>
          <p>سجّل الموردين اللي بتتعامل معاهم، وبعدها كل فاتورة أو دفعة بتتسجل في حسابه.</p>
          <button class="btn btn--primary btn--block" data-goto="/suppliers?new=1">${icon('plus')} إضافة مورد</button>
        </div>
      </div>`
    : '';

  const html = `
    <div class="stats">
      <div class="stat stat--brand">
        <div class="stat__label">${icon('money')} إجمالي المشتريات</div>
        <div class="stat__value">${moneyHTML(t.purchases)}</div>
        <div class="stat__meta">${count(c.transactions)} حركة مسجلة</div>
      </div>
      <div class="stat stat--danger">
        <div class="stat__label">${icon('wallet')} إجمالي المديونيات</div>
        <div class="stat__value">${moneyHTML(t.debt)}</div>
        <div class="stat__meta">${count(c.debtors)} مورد عليه مديونية</div>
      </div>
      <div class="stat stat--ok">
        <div class="stat__label">${icon('check')} إجمالي المدفوعات</div>
        <div class="stat__value">${moneyHTML(t.payments)}</div>
        <div class="stat__meta">${t.credit > 0 ? `أرصدة لنا عند الموردين ${moneyHTML(t.credit)}` : 'مسدَّد للموردين'}</div>
      </div>
      <div class="stat">
        <div class="stat__label">${icon('truck')} عدد الموردين</div>
        <div class="stat__value">${count(c.suppliers)}</div>
        <div class="stat__meta">${c.archivedSuppliers ? `${count(c.archivedSuppliers)} مؤرشف` : 'كلهم نشطون'}</div>
      </div>
      <div class="stat">
        <div class="stat__label">${icon('users')} عدد العملاء</div>
        <div class="stat__value">${count(c.customers)}</div>
        <div class="stat__meta">عميل مسجَّل</div>
      </div>
      <div class="stat">
        <div class="stat__label">${icon('file')} عدد الفواتير</div>
        <div class="stat__value">${count(c.invoices)}</div>
        <div class="stat__meta">${count(c.approvedInvoices)} معتمدة · ${count(c.needsReview)} مسودة</div>
      </div>
      <div class="stat stat--wide">
        <div class="stat__label">${icon('shield')} فواتير محتاجة اعتماد</div>
        <div class="stat__value">${count(c.needsReview)}</div>
        <div class="stat__meta">${c.redInvoices ? `${count(c.redInvoices)} فاتورة فيها خطأ حسابي` : 'محرك التدقيق الحسابي شغّال على كل فاتورة'}</div>
      </div>
    </div>
    <div class="actions" style="margin:0 0 14px">
      <button class="btn btn--primary" data-goto="/invoice/new">${icon('plus')} فاتورة جديدة</button>
      <button class="btn btn--ghost" data-goto="/invoices">${icon('file')} كل الفواتير</button>
      <button class="btn btn--ghost" data-goto="/payment/new">${icon('wallet')} دفعة جديدة</button>
      <button class="btn btn--ghost" data-goto="/payments">${icon('money')} المدفوعات</button>
      <button class="btn btn--ghost" data-goto="/reports">${icon('chart')} التقرير الأسبوعي</button>
    </div>
    ${emptyHtml}
    ${alertsHtml}
    ${recentHtml}
    ${topHtml}
    <p class="timeline" style="text-align:center;margin:18px 0 4px">البيانات محفوظة على جهازك — آخر تحديث ${esc(relTime(new Date().toISOString()))}</p>
  `;

  return {
    title: 'لوحة التحكم',
    sub: 'نظرة سريعة على الحسابات',
    kicker: '',
    html,
    mount(root) {
      root.querySelectorAll('[data-goto]').forEach((el) => {
        el.addEventListener('click', () => go(el.getAttribute('data-goto')));
      });
    },
  };
}

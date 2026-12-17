// js/views/audit.js — سجل التدقيق
import * as db from '../db.js';
import { icon, esc, openSheet } from '../ui.js';
import { fmtDateTime, relTime } from '../format.js';
import { refresh } from '../nav.js';

const ACTION_LABEL = {
  create: 'إضافة', update: 'تعديل', archive: 'أرشفة', restore: 'إرجاع',
  void: 'إلغاء', import: 'استيراد نسخة', export: 'تصدير نسخة', login: 'دخول',
  save: 'حفظ فاتورة', approve: 'اعتماد فاتورة', resolve: 'قبول اختلاف',
};
const ACTION_CHIP = {
  create: 'chip--ok', update: 'chip--brand', archive: 'chip--muted', restore: 'chip--brand',
  void: 'chip--danger', import: 'chip--warn', export: 'chip--warn', login: 'chip--muted',
  save: 'chip--brand', approve: 'chip--ok', resolve: 'chip--warn',
};
const ENTITY_LABEL = { supplier: 'مورد', customer: 'عميل', transaction: 'عملية مالية', invoice: 'فاتورة', database: 'قاعدة البيانات', auth: 'الحساب' };

function diffHtml(rec) {
  if (!rec.before && !rec.after) return '<p style="font-size:13px;color:var(--muted)">لا توجد تفاصيل محفوظة.</p>';
  const keys = new Set([...Object.keys(rec.before || {}), ...Object.keys(rec.after || {})]);
  const rows = [...keys].map((k) => {
    const b = rec.before && k in rec.before ? JSON.stringify(rec.before[k]) : '—';
    const a = rec.after && k in rec.after ? JSON.stringify(rec.after[k]) : '—';
    return `<div style="padding:8px 0;border-bottom:1px solid var(--line)">
      <div style="font-size:12px;font-weight:700;color:var(--ink-2)">${esc(k)}</div>
      <div class="mono" style="color:var(--danger)">${esc(b)}</div>
      <div class="mono" style="color:var(--ok)">${esc(a)}</div>
    </div>`;
  }).join('');
  return `<div>${rows}</div>`;
}

export async function renderAudit() {
  const filter = window.__auditFilter || 'all';
  const rows = await db.auditLog({ limit: 200, entity: filter === 'all' ? null : filter });
  const total = await db.auditCount();

  const html = `
    <div class="toolbar">
      <div class="seg" id="audit-seg">
        <button data-f="all" class="${filter === 'all' ? 'is-active' : ''}">الكل</button>
        <button data-f="supplier" class="${filter === 'supplier' ? 'is-active' : ''}">موردون</button>
        <button data-f="invoice" class="${filter === 'invoice' ? 'is-active' : ''}">فواتير</button>
        <button data-f="transaction" class="${filter === 'transaction' ? 'is-active' : ''}">عمليات</button>
        <button data-f="customer" class="${filter === 'customer' ? 'is-active' : ''}">عملاء</button>
        <button data-f="database" class="${filter === 'database' ? 'is-active' : ''}">نسخ</button>
      </div>
    </div>
    <div class="alert alert--info">${icon('shield')}<div>كل إضافة أو تعديل أو إلغاء بيتسجل هنا بتاريخه. مفيش عملية مالية بتُمسح نهائيًا — الإلغاء بيحفظ العملية وسببها.</div></div>
    ${rows.length ? `<div class="rows">
      ${rows.map((r) => `
        <button class="row" data-audit="${r.id}">
          <div class="avatar avatar--alt">${icon(r.action === 'void' ? 'trash' : r.action === 'create' ? 'plus' : r.action === 'update' ? 'edit' : 'history')}</div>
          <div class="row__main">
            <div class="row__title">${esc(r.note || `${ACTION_LABEL[r.action] || r.action} — ${ENTITY_LABEL[r.entity] || r.entity}`)}</div>
            <div class="row__meta">
              <span class="chip ${ACTION_CHIP[r.action] || 'chip--muted'}">${esc(ACTION_LABEL[r.action] || r.action)}</span>
              <span>${esc(ENTITY_LABEL[r.entity] || r.entity)}</span>
              <span>${esc(relTime(r.ts))}</span>
            </div>
          </div>
        </button>`).join('')}
    </div>` : `<div class="card"><div class="empty"><div class="empty__icon">${icon('history')}</div><h3>السجل فاضي</h3><p>أي عملية تعملها في التطبيق هتظهر هنا.</p></div></div>`}
    <p class="timeline" style="text-align:center;margin:14px 0 0">إجمالي السجلات: ${esc(String(total))}${rows.length < total ? ` · بمعروض آخر ${esc(String(rows.length))}` : ''}</p>
  `;

  return {
    title: 'سجل التدقيق',
    sub: 'كل تعديل بتاريخه',
    html,
    mount(root) {
      root.querySelectorAll('#audit-seg button').forEach((b) => {
        b.onclick = () => { window.__auditFilter = b.getAttribute('data-f'); refresh(); };
      });
      root.querySelectorAll('[data-audit]').forEach((btn) => {
        btn.onclick = async () => {
          const rec = rows.find((r) => r.id === btn.getAttribute('data-audit'));
          if (!rec) return;
          openSheet(`
            <div class="sheet__head"><div class="sheet__title">${esc(ACTION_LABEL[rec.action] || rec.action)} — ${esc(ENTITY_LABEL[rec.entity] || rec.entity)}</div></div>
            <div class="sheet__body">
              <p style="font-size:14px;font-weight:600;margin-bottom:6px">${esc(rec.note || '')}</p>
              <p style="font-size:12px;color:var(--muted);margin-bottom:14px">${esc(fmtDateTime(rec.ts))}</p>
              <div style="font-size:12px;color:var(--muted);margin-bottom:4px">القيمة قبل ← بعد</div>
              ${diffHtml(rec)}
            </div>
            <div class="sheet__foot"><button class="btn btn--ghost" data-act="close">إغلاق</button></div>`, {
            onMount(d) { d.querySelector('[data-act=close]').onclick = () => d.close(); },
          });
        };
      });
    },
  };
}

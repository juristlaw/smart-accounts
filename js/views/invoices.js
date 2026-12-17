// js/views/invoices.js — الفواتير: الإدخال، المراجعة، التدقيق، الاعتماد
import * as db from '../db.js';
import { computeTotals, FINDING_TEXT, STATUS_LABEL, SEV } from '../audit-engine.js';
import { icon, esc, toast, openSheet, confirmSheet, setFieldError } from '../ui.js';
import { moneyHTML, count, parseAmount, parseQty, parsePct, qtyText, pctText, todayISO, fmtDate, fmtDateTime, amountText } from '../format.js';
import { go, refresh } from '../nav.js';
import { openCustomerForm } from './customers.js';
import { openCaptureSheet } from './capture.js';

const STATUS_CHIP = { green: 'chip--ok', yellow: 'chip--warn', red: 'chip--danger' };
const INVOICE_STATUS = { draft: 'مسودة', approved: 'معتمدة', void: 'ملغاة' };

let draft = null; // مسودة نموذج الفاتورة (نصوص كما كتبها المستخدم)

/* ============================ قائمة الفواتير ============================ */

export async function renderInvoices() {
  const [rows, stats, suppliers] = await Promise.all([
    db.listInvoices({ limit: 200 }),
    db.invoiceStats(),
    db.listSuppliers({ status: 'all' }),
  ]);
  const supName = new Map(suppliers.map((s) => [s.id, s.name]));

  const rowsHtml = rows.length
    ? `<div class="rows" id="inv-rows">
        ${rows.map((i) => `
          <button class="row" data-goto="/invoice/${i.id}" data-search="${esc(`${i.number} ${supName.get(i.supplierId) || ''}`.toLowerCase())}">
            <div class="avatar ${i.auditStatus === 'red' ? 'avatar--amber' : ''}">${icon('file')}</div>
            <div class="row__main">
              <div class="row__title">${esc(supName.get(i.supplierId) || 'مورد محذوف')}</div>
              <div class="row__meta">
                <span>فاتورة ${esc(i.number || 'بدون رقم')}</span>
                <span>${esc(fmtDate(i.date))}</span>
                ${i.status !== 'approved' ? `<span class="chip chip--muted">${esc(INVOICE_STATUS[i.status] || i.status)}</span>` : ''}
              </div>
            </div>
            <div class="row__value">${moneyHTML(i.total)}<small style="color:${i.auditStatus === 'green' ? 'var(--ok)' : i.auditStatus === 'yellow' ? 'var(--warn)' : 'var(--danger)'}">${esc(STATUS_LABEL[i.auditStatus] || '—')}</small></div>
          </button>`).join('')}
      </div>`
    : `<div class="card"><div class="empty">
        <div class="empty__icon">${icon('file')}</div>
        <h3>لا توجد فواتير بعد</h3>
        <p>سجّل فاتورة المورد بالبنود، والنظام هيراجع كل الأرقام قبل الاعتماد.</p>
        <button class="btn btn--primary btn--block" data-act="new" style="margin-bottom:10px">${icon('plus')} فاتورة جديدة</button>
        <button class="btn btn--ghost btn--block" data-act="capture">${icon('camera')} قراءة فاتورة من صورة (بتبعت لجوجل)</button>
      </div></div>`;

  const html = `
    <div class="stats" style="margin-bottom:12px">
      <div class="stat stat--brand"><div class="stat__label">${icon('money')} قيمة الفواتير المعتمدة</div><div class="stat__value">${moneyHTML(stats.approvedValue)}</div><div class="stat__meta">${count(stats.approved)} فاتورة معتمدة</div></div>
      <div class="stat"><div class="stat__label">${icon('file')} كل الفواتير</div><div class="stat__value">${count(stats.total)}</div><div class="stat__meta">${count(stats.drafts)} مسودة · ${count(stats.voided)} ملغاة</div></div>
    </div>
    <div class="toolbar">
      <div class="seg" id="inv-seg">
        <button data-f="all" class="is-active">الكل</button>
        <button data-f="draft">مسودات</button>
        <button data-f="approved">معتمدة</button>
        <button data-f="red">فيها خطأ</button>
        <button data-f="yellow">تحتاج مراجعة</button>
      </div>
    </div>
    <div class="search">${icon('search')}<input class="input" id="inv-search" placeholder="ابحث برقم الفاتورة أو اسم المورد" autocomplete="off"></div>
    ${rowsHtml}
  `;

  return {
    title: 'الفواتير',
    sub: `${count(stats.total)} فاتورة · ${count(stats.drafts)} محتاجة اعتماد`,
    actions: [
      { id: 'new', icon: 'plus', label: 'فاتورة جديدة (يدوي)' },
      { id: 'capture', icon: 'camera', label: 'قراءة فاتورة من صورة (بجوجل)' },
    ],
    async onAction(id) {
      if (id === 'new') go('/invoice/new');
      if (id === 'capture') openCaptureSheet();
    },
    html,
    mount(root) {
      root.querySelectorAll('[data-goto]').forEach((el) => el.addEventListener('click', () => go(el.getAttribute('data-goto'))));
      const addBtn = root.querySelector('[data-act=new]');
      if (addBtn) addBtn.onclick = () => go('/invoice/new');
      const capBtn = root.querySelector('[data-act=capture]');
      if (capBtn) capBtn.onclick = () => openCaptureSheet();
      const search = root.querySelector('#inv-search');
      if (search) search.oninput = () => {
        const t = search.value.trim().toLowerCase();
        root.querySelectorAll('#inv-rows .row').forEach((r) => {
          r.style.display = !t || r.getAttribute('data-search').includes(t) ? '' : 'none';
        });
      };
      root.querySelectorAll('#inv-seg button').forEach((b) => {
        b.onclick = async () => {
          const f = b.getAttribute('data-f');
          const all = await db.listInvoices({ limit: 500 });
          root.querySelectorAll('#inv-seg button').forEach((x) => x.classList.toggle('is-active', x === b));
          const match = (i) => f === 'all' ? true
            : f === 'draft' ? i.status === 'draft'
            : f === 'approved' ? i.status === 'approved'
            : i.auditStatus === f;
          root.querySelectorAll('#inv-rows .row').forEach((row, idx) => {
            const inv = all.find((x) => `/invoice/${x.id}` === row.getAttribute('data-goto'));
            row.style.display = inv && match(inv) ? '' : 'none';
          });
          void idx;
        };
      });
    },
  };
}

/* ============================ نموذج الفاتورة ============================ */

function emptyItem() {
  return { id: `it-${Math.random().toString(16).slice(2, 10)}`, name: '', qty: '', price: '', total: '', totalTouched: false };
}

function draftFromInvoice(inv) {
  return {
    id: inv.id,
    supplierId: inv.supplierId || '',
    customerId: inv.customerId || '',
    number: inv.number || '',
    date: inv.date || todayISO(),
    notes: inv.notes || '',
    items: (inv.items || []).map((it) => ({
      id: it.id, name: it.name,
      qty: qtyText(it.qty), price: amountText(it.unitPrice),
      total: amountText(it.total), totalTouched: Boolean(it.totalEntered),
    })),
    discountType: inv.discountType || 'amount',
    discount: inv.discountType === 'percent' ? pctText(inv.discountValue) : amountText(inv.discountValue || 0),
    taxType: inv.taxType || 'none',
    tax: inv.taxType === 'percent' ? pctText(inv.taxValue) : amountText(inv.taxValue || 0),
    printedTotal: Number.isInteger(inv.printedTotal) ? amountText(inv.printedTotal) : '',
  };
}

function newDraft(presetSupplierId) {
  return {
    id: null, supplierId: presetSupplierId || '', customerId: '', number: '',
    date: todayISO(), notes: '', items: [emptyItem()],
    discountType: 'amount', discount: '', taxType: 'none', tax: '', printedTotal: '',
  };
}

function computeDraft(d) {
  const items = d.items.map((it) => {
    const qty = parseQty(it.qty);
    const unitPrice = parseAmount(it.price);
    const total = it.totalTouched ? parseAmount(it.total) : NaN;
    return {
      id: it.id, name: it.name,
      qty: Number.isFinite(qty) ? qty : 0,
      unitPrice: Number.isFinite(unitPrice) ? unitPrice : 0,
      totalEntered: it.totalTouched && Number.isFinite(total),
      total: Number.isFinite(total) ? total : 0,
    };
  });
  const inv = {
    items,
    discountType: d.discountType,
    discountValue: d.discountType === 'percent' ? (parsePct(d.discount) || 0) : (parseAmount(d.discount) || 0),
    taxType: d.taxType,
    taxValue: d.taxType === 'percent' ? (parsePct(d.tax) || 0) : d.taxType === 'amount' ? (parseAmount(d.tax) || 0) : 0,
    printedTotal: d.printedTotal.trim() === '' ? null : parseAmount(d.printedTotal),
  };
  const totals = computeTotals(inv);
  return { inv, totals };
}

function readDraft(root) {
  const form = root.querySelector('#inv-form');
  if (!form) return;
  draft.supplierId = form.querySelector('[name=supplierId]').value;
  draft.number = form.querySelector('[name=number]').value;
  draft.date = form.querySelector('[name=date]').value;
  draft.customerId = form.querySelector('[name=customerId]').value;
  draft.notes = form.querySelector('[name=notes]').value;
  draft.discountType = form.querySelector('[name=discountType]').value;
  draft.discount = form.querySelector('[name=discount]').value;
  draft.taxType = form.querySelector('[name=taxType]').value;
  draft.tax = form.querySelector('[name=tax]').value;
  draft.printedTotal = form.querySelector('[name=printedTotal]').value;
  form.querySelectorAll('[data-item]').forEach((el) => {
    const idx = Number(el.getAttribute('data-idx'));
    if (!draft.items[idx]) return;
    draft.items[idx].name = el.querySelector('[data-f=name]').value;
    draft.items[idx].qty = el.querySelector('[data-f=qty]').value;
    draft.items[idx].price = el.querySelector('[data-f=price]').value;
    draft.items[idx].total = el.querySelector('[data-f=total]').value;
  });
}

function updateLive(root) {
  const { totals } = computeDraft(draft);
  const form = root.querySelector('#inv-form');
  form.querySelectorAll('[data-item]').forEach((el) => {
    const idx = Number(el.getAttribute('data-idx'));
    const it = draft.items[idx];
    if (!it) return;
    const calc = el.querySelector('[data-calc]');
    const qty = parseQty(it.qty);
    const price = parseAmount(it.price);
    const computed = Number.isFinite(qty) && Number.isFinite(price) ? Math.round((qty * price) / 1000) : 0;
    if (calc) calc.innerHTML = `المحسوب: ${moneyHTML(computed)}`;
    const totalInput = el.querySelector('[data-f=total]');
    if (totalInput && !it.totalTouched) totalInput.value = computed ? amountText(computed) : '';
  });
  const set = (sel, html) => { const el = root.querySelector(sel); if (el) el.innerHTML = html; };
  set('#sum-items', moneyHTML(totals.itemsTotal));
  set('#sum-discount', moneyHTML(totals.discountAmount, { sign: '−' }));
  set('#sum-tax', moneyHTML(totals.taxAmount, { sign: '+' }));
  set('#sum-total', moneyHTML(totals.total));
  const printed = parseAmount(draft.printedTotal);
  const diffEl = root.querySelector('#sum-diff');
  if (diffEl) {
    if (draft.printedTotal.trim() === '') {
      diffEl.innerHTML = `<span style="color:var(--muted)">أدخل الإجمالي المكتوب لمطابقته</span>`;
    } else if (!Number.isFinite(printed)) {
      diffEl.innerHTML = `<span style="color:var(--danger)">الإجمالي المكتوب غير صالح</span>`;
    } else if (printed === totals.total) {
      diffEl.innerHTML = `<span class="chip chip--ok">${icon('check')} مطابق للإجمالي المكتوب</span>`;
    } else {
      const d = totals.total - printed;
      diffEl.innerHTML = `<span class="chip chip--danger">فرق ${moneyHTML(Math.abs(d))} ${d > 0 ? '(المحسوب أكبر)' : '(المكتوب أكبر)'}</span>`;
    }
  }
  const bar = root.querySelector('#bar-total');
  if (bar) bar.innerHTML = moneyHTML(totals.total);
}

function itemRowHtml(it, idx, suggestions) {
  const qty = parseQty(it.qty);
  const price = parseAmount(it.price);
  const computed = Number.isFinite(qty) && Number.isFinite(price) ? Math.round((qty * price) / 1000) : 0;
  return `
    <div class="item-card" data-item data-idx="${idx}">
      <div class="item-card__head">
        <span class="item-card__no">بند ${idx + 1}</span>
        <button type="button" class="btn btn--sm btn--ghost" data-del="${idx}" style="min-height:34px;font-size:12px;padding:0 10px">${icon('trash')} حذف</button>
      </div>
      <div class="field">
        <label class="field__label">اسم الصنف <span class="req">*</span></label>
        <input class="input" data-f="name" value="${esc(it.name)}" list="item-names" autocomplete="off" placeholder="مثال: قماش قطن أبيض">
      </div>
      <div class="field--row">
        <div class="field">
          <label class="field__label">الكمية</label>
          <input class="input" data-f="qty" value="${esc(it.qty)}" inputmode="decimal" autocomplete="off" placeholder="0">
        </div>
        <div class="field">
          <label class="field__label">سعر الوحدة (ج.م)</label>
          <input class="input" data-f="price" value="${esc(it.price)}" inputmode="decimal" autocomplete="off" placeholder="0.00">
        </div>
      </div>
      <div class="field" style="margin-bottom:0">
        <label class="field__label">إجمالي البند كما في الفاتورة</label>
        <input class="input" data-f="total" value="${esc(it.total)}" inputmode="decimal" autocomplete="off" placeholder="0.00">
        <div class="field__hint" data-calc>المحسوب: ${moneyHTML(computed)}</div>
      </div>
    </div>
    ${idx === 0 ? `<datalist id="item-names">${suggestions.map((s) => `<option value="${esc(s.name)}">${s.lastPrice != null ? esc(amountText(s.lastPrice)) : ''}</option>`).join('')}</datalist>` : ''}`;
}

export async function renderInvoiceForm(params = {}) {
  const suppliers = await db.listSuppliers({ status: 'active' });
  if (!suppliers.length) {
    return {
      title: 'فاتورة جديدة', back: '/invoices',
      html: `<div class="card"><div class="empty"><div class="empty__icon">${icon('truck')}</div><h3>محتاج مورد أول</h3><p>الفاتورة بتتسجل على مورد. أضف موردًا الأول.</p><button class="btn btn--primary" data-goto="/suppliers?new=1">إضافة مورد</button></div></div>`,
      mount(root) { root.querySelectorAll('[data-goto]').forEach((el) => el.addEventListener('click', () => go(el.getAttribute('data-goto')))); },
    };
  }

  const isEdit = Boolean(params.id);
  if (isEdit) {
    if (!draft || draft.id !== params.id) {
      const inv = await db.getInvoice(params.id);
      if (!inv) return { title: 'فاتورة غير موجودة', back: '/invoices', html: '<div class="card"><div class="empty"><h3>الفاتورة غير موجودة</h3></div></div>' };
      if (inv.status !== 'draft') {
        return { title: 'لا يمكن التعديل', back: `/invoice/${inv.id}`, html: `<div class="card"><div class="empty"><h3>الفاتورة ${INVOICE_STATUS[inv.status]}</h3><p>الفاتورة المعتمدة لا تُعدَّل. الغِها وسجّل واحدة جديدة، والإلغاء محفوظ في السجل.</p><button class="btn btn--primary" data-goto="/invoice/${inv.id}">رجوع للفاتورة</button></div></div>`,
          mount(root) { root.querySelectorAll('[data-goto]').forEach((el) => el.addEventListener('click', () => go(el.getAttribute('data-goto')))); } };
      }
      draft = draftFromInvoice(inv);
    }
  } else if (!draft || draft.id || (params.presetSupplier && draft.supplierId !== params.presetSupplier)) {
    draft = newDraft(params.presetSupplier);
  }
  if (!draft.supplierId && suppliers.length === 1) draft.supplierId = suppliers[0].id;

  const customers = await db.listCustomers({ status: 'active' });
  const ctx = draft.supplierId ? await db.invoiceContext(draft.supplierId) : { suggestions: [] };
  const suggestions = ctx.suggestions || [];
  const d = draft;

  const supplierOptions = suppliers.map((s) => `<option value="${s.id}" ${s.id === d.supplierId ? 'selected' : ''}>${esc(s.name)} — ${esc(s.code)}</option>`).join('');
  const customerOptions = customers.map((c) => `<option value="${c.id}" ${c.id === d.customerId ? 'selected' : ''}>${esc(c.name)}</option>`).join('');

  const html = `
    <form id="inv-form" autocomplete="off">
      <div class="card">
        <div class="card__head"><div class="card__title">بيانات الفاتورة</div></div>
        <div class="field">
          <label class="field__label">المورد <span class="req">*</span></label>
          <select class="input" name="supplierId">
            <option value="">— اختر المورد —</option>
            ${supplierOptions}
          </select>
          <div class="field__error" data-error-for="supplier" hidden></div>
        </div>
        <div class="field--row">
          <div class="field">
            <label class="field__label">رقم الفاتورة</label>
            <input class="input" name="number" value="${esc(d.number)}" placeholder="مثال: 4821">
          </div>
          <div class="field">
            <label class="field__label">التاريخ</label>
            <input class="input" type="date" name="date" value="${esc(d.date)}">
          </div>
        </div>
        <div class="field">
          <label class="field__label">العميل (اختياري)</label>
          <div style="display:flex;gap:8px">
            <select class="input" name="customerId" style="flex:1">
              <option value="">بدون عميل — على حساب المورد</option>
              ${customerOptions}
            </select>
            <button type="button" class="btn btn--ghost" id="add-customer" style="flex:0 0 auto;padding:0 14px">${icon('plus')}</button>
          </div>
        </div>
        <div class="field" style="margin-bottom:0">
          <label class="field__label">ملاحظات</label>
          <input class="input" name="notes" value="${esc(d.notes)}" placeholder="اختياري">
        </div>
      </div>

      <div class="section-title"><h2>الأصناف</h2><span class="chip chip--muted">${count(d.items.length)}</span></div>
      <div id="items">${d.items.map((it, i) => itemRowHtml(it, i, suggestions)).join('')}</div>
      <button type="button" class="btn btn--ghost btn--block" id="add-item" style="margin-bottom:14px">${icon('plus')} إضافة صنف</button>

      <div class="card">
        <div class="card__head"><div class="card__title">الخصم والضريبة</div></div>
        <div class="field--row">
          <div class="field">
            <label class="field__label">الخصم</label>
            <select class="input" name="discountType">
              <option value="amount" ${d.discountType === 'amount' ? 'selected' : ''}>مبلغ (ج.م)</option>
              <option value="percent" ${d.discountType === 'percent' ? 'selected' : ''}>نسبة %</option>
            </select>
          </div>
          <div class="field">
            <label class="field__label">&nbsp;</label>
            <input class="input" name="discount" value="${esc(d.discount)}" inputmode="decimal" placeholder="0">
          </div>
        </div>
        <div class="field--row" style="margin-bottom:0">
          <div class="field">
            <label class="field__label">الضريبة</label>
            <select class="input" name="taxType">
              <option value="none" ${d.taxType === 'none' ? 'selected' : ''}>بدون</option>
              <option value="percent" ${d.taxType === 'percent' ? 'selected' : ''}>نسبة %</option>
              <option value="amount" ${d.taxType === 'amount' ? 'selected' : ''}>مبلغ (ج.م)</option>
            </select>
          </div>
          <div class="field">
            <label class="field__label">&nbsp;</label>
            <input class="input" name="tax" value="${esc(d.tax)}" inputmode="decimal" placeholder="0">
          </div>
        </div>
        <div class="field__hint" style="margin-top:8px">الضريبة تُحسب على (إجمالي الأصناف − الخصم).</div>
      </div>

      <div class="card">
        <div class="card__head"><div class="card__title">الإجمالي والمطابقة</div></div>
        <div class="field">
          <label class="field__label">الإجمالي المكتوب على الفاتورة الورقية (ج.م)</label>
          <input class="input" name="printedTotal" value="${esc(d.printedTotal)}" inputmode="decimal" placeholder="اكتب الرقم اللي مكتوب في الفاتورة">
          <div class="field__hint">النظام يحسب الإجمالي بنفسه ويطابقه بالرقم المكتوب — أي فرق يظهر كخطأ أحمر.</div>
        </div>
        <dl class="dl" style="margin-top:6px">
          <dt>إجمالي الأصناف</dt><dd id="sum-items">—</dd>
          <dt>الخصم</dt><dd id="sum-discount">—</dd>
          <dt>الضريبة</dt><dd id="sum-tax">—</dd>
          <dt>الإجمالي المحسوب</dt><dd id="sum-total">—</dd>
          <dt>المطابقة</dt><dd id="sum-diff">—</dd>
        </dl>
      </div>
    </form>
    <div class="formbar">
      <div class="formbar__total"><span>الإجمالي المحسوب</span><strong id="bar-total">—</strong></div>
      <button class="btn btn--primary" id="go-review">${icon('shield')} مراجعة الفاتورة</button>
    </div>
  `;

  return {
    title: isEdit ? 'تعديل الفاتورة' : 'فاتورة جديدة',
    sub: 'البنود والخصم والضريبة',
    back: isEdit ? `/invoice/${params.id}` : '/invoices',
    withBar: true,
    html,
    mount(root) {
      const form = root.querySelector('#inv-form');
      const rerenderItems = () => {
        const itemsEl = root.querySelector('#items');
        itemsEl.innerHTML = draft.items.map((it, i) => itemRowHtml(it, i, suggestions)).join('');
        updateLive(root);
      };
      form.addEventListener('input', (e) => {
        const target = e.target;
        if (target.matches('[data-f=total]')) {
          const el = target.closest('[data-item]');
          const idx = Number(el.getAttribute('data-idx'));
          if (draft.items[idx]) draft.items[idx].totalTouched = target.value.trim() !== '';
        }
        readDraft(root);
        if (target.matches('[data-f=qty],[data-f=price]')) {
          const el = target.closest('[data-item]');
          const idx = Number(el.getAttribute('data-idx'));
          if (draft.items[idx]) draft.items[idx].totalTouched = false;
        }
        updateLive(root);
      });
      form.addEventListener('change', (e) => {
        if (e.target.matches('[name=supplierId]')) {
          draft.supplierId = e.target.value;
          draft.items.forEach((it) => { it.name = it.name; });
          refresh();
          return;
        }
        readDraft(root);
        updateLive(root);
      });
      root.querySelector('#add-item').onclick = () => {
        readDraft(root);
        draft.items.push(emptyItem());
        rerenderItems();
      };
      root.querySelector('#items').addEventListener('click', (e) => {
        const del = e.target.closest('[data-del]');
        if (!del) return;
        readDraft(root);
        const idx = Number(del.getAttribute('data-del'));
        draft.items.splice(idx, 1);
        if (!draft.items.length) draft.items.push(emptyItem());
        rerenderItems();
      });
      root.querySelector('#add-customer').onclick = () => openCustomerForm();
      root.querySelector('#go-review').onclick = async () => {
        readDraft(root);
        setFieldError(root, 'supplier', '');
        if (!draft.supplierId) {
          setFieldError(root, 'supplier', 'اختر المورد');
          toast('اختر المورد أولًا', 'err');
          return;
        }
        const btn = root.querySelector('#go-review');
        btn.disabled = true;
        try {
          const { inv } = computeDraft(draft);
          const payload = {
            supplierId: draft.supplierId, customerId: draft.customerId || null,
            number: draft.number, date: draft.date, notes: draft.notes,
            items: inv.items, discountType: inv.discountType, discountValue: inv.discountValue,
            taxType: inv.taxType, taxValue: inv.taxValue, printedTotal: inv.printedTotal,
          };
          const saved = draft.id ? await db.updateInvoice(draft.id, payload) : await db.createInvoice(payload);
          draft = null;
          go(`/invoice/${saved.id}/review`);
        } catch (err) {
          btn.disabled = false;
          toast(err.message || 'تعذّر حفظ الفاتورة', 'err');
        }
      };
      updateLive(root);
    },
  };
}

/* ============================ شاشة المراجعة ============================ */

function findingRow(f, invoiceId) {
  const dot = f.severity === SEV.RED ? 'var(--danger)' : f.severity === SEV.YELLOW ? 'var(--warn)' : 'var(--muted)';
  const chip = f.resolved
    ? `<span class="chip chip--ok">${icon('check')} مقبول</span>`
    : `<span class="chip ${f.severity === SEV.RED ? 'chip--danger' : f.severity === SEV.YELLOW ? 'chip--warn' : 'chip--muted'}">${f.severity === SEV.RED ? 'خطأ' : f.severity === SEV.YELLOW ? 'مراجعة' : 'ملاحظة'}</span>`;
  return `
    <div class="finding" style="border-inline-start:3px solid ${dot}">
      <div class="finding__head">${chip}<span class="finding__code">${esc(FINDING_TEXT[f.code] || f.code)}</span></div>
      <div class="finding__msg">${esc(f.message)}</div>
      ${f.resolved ? `<div class="finding__res">السبب المسجَّل: ${esc(f.resolutionReason)}</div>`
        : (f.severity !== SEV.INFO ? `<button class="btn btn--sm btn--ghost" data-resolve="${esc(f.key)}" style="margin-top:8px">قبول الاختلاف بسبب…</button>` : '')}
    </div>`;
}

export async function renderInvoiceReview(id) {
  const inv = await db.getInvoice(id);
  if (!inv) return { title: 'فاتورة غير موجودة', back: '/invoices', html: '<div class="card"><div class="empty"><h3>الفاتورة غير موجودة</h3></div></div>' };
  const audit = await db.auditInvoiceById(inv);
  const supplier = await db.getOne('suppliers', inv.supplierId);
  const customer = inv.customerId ? await db.getOne('customers', inv.customerId) : null;
  const t = audit.totals;

  const reds = audit.findings.filter((f) => f.severity === SEV.RED);
  const yellows = audit.findings.filter((f) => f.severity === SEV.YELLOW);
  const infos = audit.findings.filter((f) => f.severity === SEV.INFO);

  const html = `
    <div class="audit-hero audit-hero--${audit.status}">
      <div class="audit-hero__icon">${icon(audit.status === 'green' ? 'check' : audit.status === 'yellow' ? 'alert' : 'close')}</div>
      <div>
        <div class="audit-hero__title">${esc(STATUS_LABEL[audit.status])}</div>
        <div class="audit-hero__sub">${audit.status === 'green'
          ? 'كل الأرقام مطابقة — جاهزة للاعتماد'
          : audit.canApprove
            ? `فيها ${reds.filter((f) => f.resolved).length + yellows.filter((f) => !f.resolved).length} ملاحظة مسجَّلة، والأخطاء الحسابية محسومة`
            : `${audit.counts.red} خطأ حسابي لازم يتحسم قبل الاعتماد`}</div>
      </div>
    </div>

    ${inv.imageId ? `<div class="alert alert--warn">${icon('spark')}<div>الفاتورة دي اتقرأت من صورة بالذكاء الاصطناعي — راجع كل رقم بعينك قبل الاعتماد. محرك التدقيق بيحاسبها زي أي فاتورة.</div></div>` : ''}
    <div class="card">
      <div class="card__head"><div class="card__title">ملخص الفاتورة</div><span class="chip chip--muted">${esc(INVOICE_STATUS[inv.status] || inv.status)}</span></div>
      <dl class="dl">
        <dt>المورد</dt><dd>${esc(supplier ? supplier.name : '—')}</dd>
        <dt>رقم الفاتورة</dt><dd>${esc(inv.number || '—')}</dd>
        <dt>التاريخ</dt><dd>${esc(fmtDate(inv.date))}</dd>
        <dt>العميل</dt><dd>${customer ? esc(customer.name) : 'بدون عميل'}</dd>
        <dt>عدد الأصناف</dt><dd>${count((inv.items || []).length)}</dd>
      </dl>
      <div style="margin-top:12px" class="rows">
        ${(inv.items || []).map((it) => `
          <div class="tx" style="padding:10px 12px">
            <div class="tx__body">
              <div class="tx__title">${esc(it.name)}</div>
              <div class="tx__meta">${esc(qtyText(it.qty))} × ${moneyHTML(it.unitPrice)}</div>
            </div>
            <div class="tx__amount">${moneyHTML(it.total)}</div>
          </div>`).join('')}
      </div>
      <dl class="dl" style="margin-top:12px">
        <dt>إجمالي الأصناف</dt><dd>${moneyHTML(t.itemsTotal)}</dd>
        <dt>الخصم</dt><dd>${moneyHTML(t.discountAmount, { sign: '−' })}</dd>
        <dt>الضريبة</dt><dd>${moneyHTML(t.taxAmount, { sign: '+' })}</dd>
        <dt style="color:var(--ink);font-weight:700">الإجمالي المحسوب</dt><dd style="font-size:16px">${moneyHTML(t.total)}</dd>
        <dt>المكتوب على الفاتورة</dt><dd>${Number.isInteger(inv.printedTotal) ? moneyHTML(inv.printedTotal) : '—'}</dd>
      </dl>
    </div>

    <div class="card">
      <div class="card__head"><div class="card__title">${icon('shield')} نتيجة التدقيق الحسابي</div><span class="chip ${STATUS_CHIP[audit.status]}">${esc(STATUS_LABEL[audit.status])}</span></div>
      ${reds.length ? `<div class="card__hint" style="margin-bottom:6px">أخطاء (${reds.length})</div>${reds.map((f) => findingRow(f, id)).join('')}` : ''}
      ${yellows.length ? `<div class="card__hint" style="margin:10px 0 6px">تحتاج مراجعة (${yellows.length})</div>${yellows.map((f) => findingRow(f, id)).join('')}` : ''}
      ${infos.length ? `<div class="card__hint" style="margin:10px 0 6px">ملاحظات (${infos.length})</div>${infos.map((f) => findingRow(f, id)).join('')}` : ''}
      ${!audit.findings.length ? `<div class="empty" style="padding:18px"><p style="margin:0">مفيش أي ملاحظات — الحسابات سليمة.</p></div>` : ''}
    </div>

    <div class="actions">
      <button class="btn btn--ghost" data-act="edit">${icon('edit')} رجوع للتعديل</button>
      <button class="btn btn--primary" data-act="approve" ${audit.canApprove ? '' : 'disabled'}>${icon('check')} اعتماد الفاتورة</button>
    </div>
    ${audit.canApprove ? '' : `<div class="alert alert--danger">${icon('alert')}<div>الاعتماد مقفول لحد ما تتحسم الأخطاء الحمراء: صلّح البيانات، أو اقبل الاختلاف بسبب مكتوب.</div></div>`}
  `;

  return {
    title: 'مراجعة الفاتورة',
    sub: inv.number ? `رقم ${inv.number}` : 'بدون رقم',
    back: `/invoice/${id}`,
    html,
    mount(root) {
      root.querySelectorAll('[data-resolve]').forEach((btn) => {
        btn.onclick = () => {
          const key = btn.getAttribute('data-resolve');
          const f = audit.findings.find((x) => x.key === key);
          openSheet(`
            <div class="sheet__head"><div class="sheet__title">قبول الاختلاف</div></div>
            <div class="sheet__body">
              <p style="font-size:13px;color:var(--ink-2);line-height:1.7;margin-bottom:12px">${esc(f ? f.message : '')}</p>
              <div class="field">
                <label class="field__label">سبب القبول <span class="req">*</span></label>
                <input class="input" id="res-reason" placeholder="مثال: السعر الجديد متفق عليه مع المورد" autocomplete="off">
                <div class="field__hint">السبب بيتسجل في سجل التدقيق مع اسمك ووقت القرار.</div>
                <div class="field__error" data-error-for="reason" hidden></div>
              </div>
            </div>
            <div class="sheet__foot">
              <button class="btn btn--ghost" data-act="no">إلغاء</button>
              <button class="btn btn--primary" data-act="yes">تسجيل القبول</button>
            </div>`, {
            onMount(d) {
              d.querySelector('[data-act=no]').onclick = () => d.close();
              d.querySelector('[data-act=yes]').onclick = async () => {
                try {
                  await db.resolveFinding(id, key, d.querySelector('#res-reason').value);
                  d.close(); toast('تم تسجيل القبول', 'ok'); refresh();
                } catch (err) { setFieldError(d, 'reason', err.message); }
              };
            },
          });
        };
      });
      root.querySelector('[data-act=edit]').onclick = () => {
        draft = null;
        go(`/invoice/${id}/edit`);
      };
      const approveBtn = root.querySelector('[data-act=approve]');
      approveBtn.onclick = async () => {
        const ok = await confirmSheet({
          title: 'اعتماد الفاتورة',
          body: `هيتم تسجيل الفاتورة كمشتريات على حساب <strong>${esc(supplier ? supplier.name : '')}</strong> بمبلغ <strong>${amountText(t.total)} ج.م</strong>، وتظهر في مديونية المورد. بعد الاعتماد مينفعش تتعدل — لازم تتلغي وتتسجل من جديد.`,
          confirmText: 'اعتماد',
        });
        if (!ok) return;
        approveBtn.disabled = true;
        try {
          await db.approveInvoice(id);
          toast('تم اعتماد الفاتورة وتسجيلها في حساب المورد', 'ok');
          go(`/invoice/${id}`);
        } catch (err) {
          approveBtn.disabled = false;
          toast(err.message || 'تعذّر الاعتماد', 'err');
        }
      };
    },
  };
}

/* ============================ تفاصيل الفاتورة ============================ */

export async function renderInvoiceDetail(id) {
  const inv = await db.getInvoice(id);
  if (!inv) return { title: 'فاتورة غير موجودة', back: '/invoices', html: '<div class="card"><div class="empty"><h3>الفاتورة غير موجودة</h3></div></div>' };
  const audit = await db.auditInvoiceById(inv);
  const supplier = await db.getOne('suppliers', inv.supplierId);
  const customer = inv.customerId ? await db.getOne('customers', inv.customerId) : null;
  const t = audit.totals;
  const findings = audit.findings.filter((f) => f.severity !== SEV.INFO || f.resolved);
  const image = await db.getInvoiceImage(id);
  const imageUrl = image && image.blob ? URL.createObjectURL(image.blob) : null;

  const html = `
    <div class="audit-hero audit-hero--${inv.status === 'void' ? 'void' : inv.auditStatus}">
      <div class="audit-hero__icon">${icon(inv.status === 'void' ? 'close' : inv.status === 'approved' ? 'check' : 'file')}</div>
      <div>
        <div class="audit-hero__title">${inv.status === 'void' ? 'فاتورة ملغاة' : inv.status === 'approved' ? 'فاتورة معتمدة' : 'مسودة — محتاجة اعتماد'}</div>
        <div class="audit-hero__sub">${esc(STATUS_LABEL[inv.auditStatus] || '')} · ${count((inv.items || []).length)} صنف · ${moneyHTML(t.total)}</div>
      </div>
    </div>

    <div class="card">
      <dl class="dl">
        <dt>المورد</dt><dd><a href="#/supplier/${esc(inv.supplierId)}">${esc(supplier ? supplier.name : '—')}</a></dd>
        <dt>رقم الفاتورة</dt><dd>${esc(inv.number || '—')}</dd>
        <dt>التاريخ</dt><dd>${esc(fmtDate(inv.date))}</dd>
        <dt>العميل</dt><dd>${customer ? esc(customer.name) : 'بدون عميل'}</dd>
        <dt>الإجمالي</dt><dd style="font-size:16px">${moneyHTML(t.total)}</dd>
        <dt>المكتوب على الفاتورة</dt><dd>${Number.isInteger(inv.printedTotal) ? moneyHTML(inv.printedTotal) : '—'}</dd>
        ${inv.status === 'void' ? `<dt>سبب الإلغاء</dt><dd>${esc(inv.voidReason || '')}</dd>` : ''}
        ${inv.notes ? `<dt>ملاحظات</dt><dd>${esc(inv.notes)}</dd>` : ''}
      </dl>
      <div style="margin-top:12px" class="rows">
        ${(inv.items || []).map((it) => `
          <div class="tx" style="padding:10px 12px">
            <div class="tx__body">
              <div class="tx__title">${esc(it.name)}</div>
              <div class="tx__meta">${esc(qtyText(it.qty))} × ${moneyHTML(it.unitPrice)}${it.totalEntered ? ' · إجمالي مكتوب' : ''}</div>
            </div>
            <div class="tx__amount">${moneyHTML(it.total)}</div>
          </div>`).join('')}
      </div>
      <dl class="dl" style="margin-top:12px">
        <dt>إجمالي الأصناف</dt><dd>${moneyHTML(t.itemsTotal)}</dd>
        <dt>الخصم</dt><dd>${moneyHTML(t.discountAmount, { sign: '−' })}</dd>
        <dt>الضريبة</dt><dd>${moneyHTML(t.taxAmount, { sign: '+' })}</dd>
      </dl>
    </div>

    ${imageUrl ? `<div class="card"><div class="card__head"><div class="card__title">${icon('camera')} صورة الفاتورة الأصلية</div></div>
      <img src="${imageUrl}" alt="صورة الفاتورة" class="receipt-full"></div>` : ''}
    <div class="card">
      <div class="card__head"><div class="card__title">${icon('shield')} التدقيق</div><span class="chip ${STATUS_CHIP[inv.auditStatus]}">${esc(STATUS_LABEL[inv.auditStatus] || '')}</span></div>
      ${findings.length ? findings.map((f) => findingRow(f, id)).join('') : `<div class="empty" style="padding:16px"><p style="margin:0">مفيش ملاحظات على الفاتورة دي.</p></div>`}
    </div>

    <div class="actions">
      ${inv.status === 'draft' ? `<button class="btn btn--primary" data-act="review">${icon('shield')} مراجعة واعتماد</button>` : ''}
      ${inv.status !== 'void' ? `<button class="btn btn--ghost" data-act="void">${icon('trash')} إلغاء الفاتورة</button>` : ''}
    </div>
    <p class="timeline" style="text-align:center;margin:14px 0 0">أُنشئت ${esc(fmtDateTime(inv.createdAt))}${inv.approvedAt ? ` · اعتُمدت ${esc(fmtDateTime(inv.approvedAt))}` : ''}</p>
  `;

  return {
    title: inv.number ? `فاتورة ${inv.number}` : 'فاتورة',
    sub: supplier ? supplier.name : '',
    back: '/invoices',
    html,
    mount(root) {
      const rev = root.querySelector('[data-act=review]');
      if (rev) rev.onclick = () => go(`/invoice/${id}/review`);
      const v = root.querySelector('[data-act=void]');
      if (v) v.onclick = () => {
        openSheet(`
          <div class="sheet__head"><div class="sheet__title">إلغاء الفاتورة</div></div>
          <div class="sheet__body">
            <div class="alert alert--warn">${icon('alert')}<div>الإلغاء بيخرج الفاتورة ومبلغها من حساب المورد، لكن الفاتورة تفضل محفوظة في السجل مع السبب. مفيش حذف نهائي.</div></div>
            <div class="field"><label class="field__label">سبب الإلغاء <span class="req">*</span></label><input class="input" id="void-reason" autocomplete="off"><div class="field__error" data-error-for="reason" hidden></div></div>
          </div>
          <div class="sheet__foot">
            <button class="btn btn--ghost" data-act="no">رجوع</button>
            <button class="btn btn--danger" data-act="yes">تأكيد الإلغاء</button>
          </div>`, {
          onMount(d) {
            d.querySelector('[data-act=no]').onclick = () => d.close();
            d.querySelector('[data-act=yes]').onclick = async () => {
              try {
                await db.voidInvoice(id, d.querySelector('#void-reason').value);
                d.close(); toast('تم إلغاء الفاتورة', 'ok'); refresh();
              } catch (err) { setFieldError(d, 'reason', err.message); }
            };
          },
        });
      };
    },
  };
}

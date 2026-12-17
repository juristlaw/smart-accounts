// js/views/suppliers.js — قائمة الموردين وملف المورد
import * as db from '../db.js';
import { icon, esc, toast, openSheet, confirmSheet, setFieldError } from '../ui.js';
import { money, moneyHTML, count, parseAmount, todayISO, fmtDate, fmtDateTime, amountText } from '../format.js';
import { go, refresh } from '../nav.js';

const TX_LABEL = { purchase: 'شراء', payment: 'دفعة', adjustment: 'تسوية' };

/* ------------------------------ نموذج المورد ------------------------------ */
export async function openSupplierForm({ supplier = null } = {}) {
  const isEdit = Boolean(supplier);
  const code = isEdit ? supplier.code : await db.nextSupplierCode();
  const types = db.SUPPLIER_TYPES.map((t) => `<option value="${esc(t)}" ${supplier && supplier.type === t ? 'selected' : ''}>${esc(t)}</option>`).join('');
  const dlg = openSheet(`
    <div class="sheet__head">
      <div class="sheet__title">${isEdit ? 'تعديل بيانات المورد' : 'مورد جديد'}</div>
      <button class="iconbtn" style="background:#eef2f6;color:#334155" data-act="close">${icon('close')}</button>
    </div>
    <div class="sheet__body">
      <div class="field--row">
        <div class="field">
          <label class="field__label" for="f-code">كود المورد <span class="req">*</span></label>
          <input class="input" id="f-code" name="code" value="${esc(code)}" autocomplete="off" inputmode="text">
          <div class="field__error" data-error-for="code" hidden></div>
        </div>
        <div class="field">
          <label class="field__label" for="f-type">نوع المورد</label>
          <select class="input" id="f-type" name="type">${types}</select>
        </div>
      </div>
      <div class="field">
        <label class="field__label" for="f-name">اسم التاجر أو المورد <span class="req">*</span></label>
        <input class="input" id="f-name" name="name" value="${esc(supplier ? supplier.name : '')}" autocomplete="off">
        <div class="field__error" data-error-for="name" hidden></div>
      </div>
      <div class="field">
        <label class="field__label" for="f-phone">رقم الهاتف</label>
        <input class="input" id="f-phone" name="phone" value="${esc(supplier ? supplier.phone || '' : '')}" inputmode="tel" autocomplete="off" placeholder="01xxxxxxxxx">
      </div>
      <div class="field">
        <label class="field__label" for="f-address">العنوان</label>
        <input class="input" id="f-address" name="address" value="${esc(supplier ? supplier.address || '' : '')}" autocomplete="off">
      </div>
      <div class="field">
        <label class="field__label" for="f-opening">الرصيد الافتتاحي (ج.م)</label>
        <input class="input" id="f-opening" name="opening" value="${supplier && supplier.openingBalance ? amountText(supplier.openingBalance) : ''}" inputmode="decimal" placeholder="0.00" autocomplete="off">
        <div class="field__hint">المبلغ اللي عليك للمورد قبل بداية التسجيل. لو ليك عنده رصيد، اكتبه بالسالب (−).</div>
        <div class="field__error" data-error-for="opening" hidden></div>
      </div>
      <div class="field">
        <label class="field__label" for="f-notes">ملاحظات</label>
        <textarea class="input" id="f-notes" name="notes" rows="2">${esc(supplier ? supplier.notes || '' : '')}</textarea>
      </div>
    </div>
    <div class="sheet__foot">
      <button class="btn btn--ghost" data-act="close">إلغاء</button>
      <button class="btn btn--primary" data-act="save">${isEdit ? 'حفظ التعديل' : 'إضافة المورد'}</button>
    </div>`, {
    onMount(d) {
      d.querySelectorAll('[data-act=close]').forEach((b) => { b.onclick = () => d.close(); });
      const save = d.querySelector('[data-act=save]');
      save.onclick = async () => {
        const codeVal = d.querySelector('#f-code').value;
        const nameVal = d.querySelector('#f-name').value;
        const openingRaw = d.querySelector('#f-opening').value.trim();
        const opening = openingRaw ? parseAmount(openingRaw) : 0;
        setFieldError(d, 'code', '');
        setFieldError(d, 'name', '');
        setFieldError(d, 'opening', '');
        if (Number.isNaN(opening)) { setFieldError(d, 'opening', 'الرصيد غير صالح'); return; }
        const payload = {
          code: codeVal, name: nameVal,
          phone: d.querySelector('#f-phone').value,
          address: d.querySelector('#f-address').value,
          type: d.querySelector('#f-type').value,
          openingBalance: opening,
          notes: d.querySelector('#f-notes').value,
        };
        save.disabled = true;
        try {
          const rec = isEdit ? await db.updateSupplier(supplier.id, payload) : await db.createSupplier(payload);
          d.close();
          toast(isEdit ? 'تم حفظ التعديل' : 'تمت إضافة المورد', 'ok');
          if (!isEdit) go(`/supplier/${rec.id}`); else refresh();
        } catch (err) {
          save.disabled = false;
          const field = err.code === 'SUP_CODE_DUP' || err.code === 'SUP_CODE_BAD' || err.code === 'SUP_CODE_REQ' ? 'code' : err.code === 'SUP_NAME_REQ' ? 'name' : null;
          if (field) setFieldError(d, field, err.message); else toast(err.message || 'تعذّر الحفظ', 'err');
        }
      };
    },
  });
  return dlg;
}

/* ------------------------------ قائمة الموردين ------------------------------ */
export async function renderSuppliers() {
  const rows = await db.suppliersWithStats({ status: 'active' });
  const totalDebt = rows.reduce((a, s) => a + (s.debt > 0 ? s.debt : 0), 0);

  const listHtml = rows.length
    ? `<div class="rows" id="sup-rows">
        ${rows.map((s) => `
          <button class="row" data-goto="/supplier/${s.id}" data-search="${esc((s.code + ' ' + s.name + ' ' + (s.phone || '') + ' ' + (s.type || '')).toLowerCase())}">
            <div class="avatar">${esc((s.name || '؟').trim().charAt(0))}</div>
            <div class="row__main">
              <div class="row__title">${esc(s.name)}</div>
              <div class="row__meta">
                <span class="chip chip--muted">${esc(s.code)}</span>
                <span>${esc(s.type || '—')}</span>
                ${s.phone ? `<span dir="ltr">${esc(s.phone)}</span>` : ''}
              </div>
            </div>
            <div class="row__value" style="color:${s.debt > 0 ? 'var(--danger)' : s.debt < 0 ? 'var(--brand)' : 'var(--muted)'}">
              ${moneyHTML(Math.abs(s.debt))}<small>${s.debt > 0 ? 'مديونية' : s.debt < 0 ? 'رصيد لنا' : 'مسدَّد'}</small>
            </div>
          </button>`).join('')}
      </div>`
    : `<div class="card"><div class="empty">
        <div class="empty__icon">${icon('truck')}</div>
        <h3>لا يوجد موردون بعد</h3>
        <p>أضف أول مورد أو تاجر تتعامل معه، وبعدها سجّل فواتيره ودفعاته.</p>
        <button class="btn btn--primary btn--block" data-act="add">${icon('plus')} إضافة مورد</button>
      </div></div>`;

  const html = `
    <div class="search">
      ${icon('search')}
      <input class="input" id="sup-search" placeholder="ابحث بالاسم أو الكود أو الهاتف" autocomplete="off">
    </div>
    ${rows.length ? `<div class="stats" style="margin-bottom:12px">
      <div class="stat"><div class="stat__label">${icon('truck')} الموردون</div><div class="stat__value">${count(rows.length)}</div></div>
      <div class="stat stat--danger"><div class="stat__label">${icon('wallet')} إجمالي المديونيات</div><div class="stat__value">${moneyHTML(totalDebt)}</div></div>
    </div>` : ''}
    ${listHtml}
  `;

  return {
    title: 'الموردون والتجار',
    sub: `${count(rows.length)} مورد نشط`,
    actions: [{ id: 'add', icon: 'plus', label: 'مورد جديد' }],
    async onAction(id) {
      if (id === 'add') openSupplierForm();
    },
    html,
    mount(root) {
      root.querySelectorAll('[data-goto]').forEach((el) => el.addEventListener('click', () => go(el.getAttribute('data-goto'))));
      const addBtn = root.querySelector('[data-act=add]');
      if (addBtn) addBtn.onclick = () => openSupplierForm();
      const search = root.querySelector('#sup-search');
      if (search) {
        search.oninput = () => {
          const term = search.value.trim().toLowerCase();
          root.querySelectorAll('#sup-rows .row').forEach((row) => {
            row.style.display = !term || row.getAttribute('data-search').includes(term) ? '' : 'none';
          });
        };
      }
    },
  };
}

/* ------------------------------ ملف المورد ------------------------------ */
export async function renderSupplier(id) {
  const stats = await db.supplierStats(id).catch(() => null);
  if (!stats) {
    return {
      title: 'مورد غير موجود',
      back: '/suppliers',
      html: `<div class="card"><div class="empty"><h3>المورد غير موجود</h3><p>ربما تم أرشفته أو حُذف من نسخة أخرى.</p><button class="btn btn--primary" data-goto="/suppliers">رجوع للموردين</button></div></div>`,
      mount(root) { root.querySelectorAll('[data-goto]').forEach((el) => el.addEventListener('click', () => go(el.getAttribute('data-goto')))); },
    };
  }
  const s = stats.supplier;
  const [txs, invoices] = await Promise.all([
    db.listTransactions({ supplierId: id }),
    db.listInvoices({ supplierId: id, limit: 50 }),
  ]);
  const debtClass = stats.debt > 0 ? '' : stats.debt < 0 ? 'is-credit' : 'is-clear';
  const debtLabel = stats.debt > 0 ? 'المديونية الحالية' : stats.debt < 0 ? 'رصيد لنا عنده' : 'الحساب مسدَّد';

  const ledger = `
    <div class="rows" style="box-shadow:none">
      <div class="tx">
        <div class="avatar avatar--alt">${icon('clock')}</div>
        <div class="tx__body">
          <div class="tx__title">الرصيد الافتتاحي</div>
          <div class="tx__meta">بداية التعامل مع المورد</div>
        </div>
        <div class="tx__amount">${moneyHTML(stats.opening)}</div>
      </div>
      ${txs.map((t) => `
        <div class="tx tx--${t.type} ${t.status === 'void' ? 'tx--void' : ''}">
          <div class="avatar ${t.type === 'payment' ? '' : 'avatar--amber'}">${icon(t.type === 'payment' ? 'wallet' : 'file')}</div>
          <div class="tx__body">
            <div class="tx__title">${TX_LABEL[t.type] || t.type}${t.status === 'void' ? ' (ملغاة)' : ''}</div>
            <div class="tx__meta">${esc(fmtDate(t.date))}${t.method ? ' · ' + esc(t.method) : ''}${t.notes ? ' · ' + esc(t.notes) : ''}${t.status === 'void' && t.voidReason ? ' · سبب الإلغاء: ' + esc(t.voidReason) : ''}</div>
          </div>
          <div style="display:flex;flex-direction:column;align-items:flex-end;gap:6px">
            <div class="tx__amount">${moneyHTML(t.amount, { sign: t.type === 'payment' ? '−' : '+' })}</div>
            ${t.status === 'void' ? '' : `<button class="btn btn--sm btn--ghost" data-void="${t.id}" style="min-height:32px;font-size:11px;padding:0 10px">إلغاء</button>`}
          </div>
        </div>`).join('')}
      ${txs.length === 0 ? `<div class="empty" style="padding:22px"><p style="margin:0">لا توجد حركات مسجلة بعد. سجّل أول شراء أو دفعة.</p></div>` : ''}
    </div>`;

  const html = `
    <div class="hero">
      <div class="hero__top">
        <div class="avatar" style="width:52px;height:52px;font-size:19px">${esc((s.name || '؟').trim().charAt(0))}</div>
        <div style="flex:1;min-width:0">
          <div class="hero__name">${esc(s.name)}</div>
          <div class="hero__meta">
            <span>كود: ${esc(s.code)} · ${esc(s.type || '—')}</span>
            ${s.phone ? `<span dir="ltr">${esc(s.phone)}</span>` : ''}
            ${s.address ? `<span>${esc(s.address)}</span>` : ''}
          </div>
        </div>
        <span class="chip ${s.status === 'active' ? 'chip--ok' : 'chip--muted'}">${s.status === 'active' ? 'نشط' : 'مؤرشف'}</span>
      </div>
      <div class="hero__debt ${debtClass}">
        <span>${debtLabel}</span>
        <strong>${moneyHTML(Math.abs(stats.debt))}</strong>
      </div>
      <div class="hero__grid">
        <div class="mini"><span>إجمالي المشتريات</span><strong>${moneyHTML(stats.purchases)}</strong></div>
        <div class="mini"><span>إجمالي المدفوعات</span><strong>${moneyHTML(stats.payments)}</strong></div>
        <div class="mini"><span>الرصيد الافتتاحي</span><strong>${moneyHTML(stats.opening)}</strong></div>
        <div class="mini"><span>عدد الحركات</span><strong>${count(stats.txCount)}</strong></div>
      </div>
      ${s.notes ? `<p style="margin-top:12px;font-size:13px;color:var(--ink-2)">${esc(s.notes)}</p>` : ''}
    </div>

    <div class="actions" style="grid-template-columns:1fr">
      <button class="btn btn--primary" data-act="new-invoice">${icon('plus')} فاتورة جديدة للمورد</button>
    </div>
    <div class="actions">
      <button class="btn btn--ghost" data-act="purchase">${icon('file')} قيد شراء يدوي</button>
      <button class="btn btn--ghost" data-act="payment">${icon('wallet')} تسجيل دفعة</button>
      <button class="btn btn--ghost" data-act="statement">${icon('file')} كشف حساب</button>
      <button class="btn btn--ghost" data-act="edit">${icon('edit')} تعديل البيانات</button>
      <button class="btn btn--ghost" data-act="archive">${icon('trash')} أرشفة المورد</button>
    </div>

    ${invoices.length ? `<div class="section-title"><h2>فواتير المورد</h2><span class="chip chip--muted">${count(invoices.length)}</span></div>
    <div class="rows" style="margin-bottom:14px">
      ${invoices.map((i) => `
        <button class="row" data-goto="/invoice/${i.id}">
          <div class="avatar">${icon('file')}</div>
          <div class="row__main">
            <div class="row__title">فاتورة ${esc(i.number || 'بدون رقم')}</div>
            <div class="row__meta">
              <span>${esc(fmtDate(i.date))}</span>
              <span class="chip ${i.auditStatus === 'green' ? 'chip--ok' : i.auditStatus === 'yellow' ? 'chip--warn' : 'chip--danger'}">${i.auditStatus === 'green' ? 'سليمة' : i.auditStatus === 'yellow' ? 'مراجعة' : 'خطأ'}</span>
              <span class="chip chip--muted">${i.status === 'approved' ? 'معتمدة' : i.status === 'void' ? 'ملغاة' : 'مسودة'}</span>
            </div>
          </div>
          <div class="row__value">${moneyHTML(i.total)}</div>
        </button>`).join('')}
    </div>` : ''}

    <div class="section-title"><h2>سجل المعاملات</h2><span class="chip chip--muted">${count(txs.length)} حركة</span></div>
    <div class="card" style="padding:0;overflow:hidden">${ledger}</div>
    <p class="timeline" style="text-align:center;margin:14px 0 0">أُنشئ في ${esc(fmtDateTime(s.createdAt))}${s.updatedAt !== s.createdAt ? ` · آخر تعديل ${esc(fmtDateTime(s.updatedAt))}` : ''}</p>
  `;

  return {
    title: s.name,
    sub: `كود ${s.code}`,
    back: '/suppliers',
    html,
    mount(root) {
      root.querySelector('[data-act=new-invoice]').onclick = () => go(`/invoice/new?supplier=${id}`);
      root.querySelector('[data-act=purchase]').onclick = () => openTxForm({ supplierId: id, type: 'purchase' });
      root.querySelector('[data-act=payment]').onclick = () => go(`/payment/new?supplier=${id}`);
      root.querySelector('[data-act=statement]').onclick = () => go(`/statement/${id}`);
      root.querySelector('[data-act=edit]').onclick = () => openSupplierForm({ supplier: s });
      root.querySelector('[data-act=archive]').onclick = async () => {
        const ok = await confirmSheet({
          title: 'أرشفة المورد',
          body: `سيتم إخفاء <strong>${esc(s.name)}</strong> من القوائم النشطة، مع الاحتفاظ بكل حركاته وسجله. تقدر ترجّعه في أي وقت.`,
          confirmText: 'أرشفة',
          danger: true,
        });
        if (!ok) return;
        await db.archiveSupplier(id, 'أرشفة من ملف المورد');
        toast('تمت الأرشفة', 'ok');
        go('/suppliers');
      };
      root.querySelectorAll('[data-void]').forEach((btn) => {
        btn.onclick = async () => {
          const txId = btn.getAttribute('data-void');
          const dlg = openSheet(`
            <div class="sheet__head"><div class="sheet__title">إلغاء العملية</div></div>
            <div class="sheet__body">
              <div class="alert alert--warn">${icon('alert')}<div>الإلغاء لا يمسح العملية: تفضل محفوظة في السجل مع سبب الإلغاء، وتخرج من حساب المديونية.</div></div>
              <div class="field">
                <label class="field__label">سبب الإلغاء <span class="req">*</span></label>
                <input class="input" id="void-reason" placeholder="مثال: مسجلة بالغلط مرتين" autocomplete="off">
                <div class="field__error" data-error-for="reason" hidden></div>
              </div>
            </div>
            <div class="sheet__foot">
              <button class="btn btn--ghost" data-act="no">رجوع</button>
              <button class="btn btn--danger" data-act="yes">تأكيد الإلغاء</button>
            </div>`, {
            onMount(d) {
              d.querySelector('[data-act=no]').onclick = () => d.close();
              d.querySelector('[data-act=yes]').onclick = async () => {
                const reason = d.querySelector('#void-reason').value;
                try {
                  await db.voidTransaction(txId, reason);
                  d.close(); toast('تم إلغاء العملية', 'ok'); refresh();
                } catch (err) {
                  setFieldError(d, 'reason', err.message);
                }
              };
            },
          });
          void dlg;
        };
      });
    },
  };
}

/* ------------------------------ نموذج قيد جديد ------------------------------ */
export function openTxForm({ supplierId, type = 'purchase' }) {
  const isPay = type === 'payment';
  openSheet(`
    <div class="sheet__head">
      <div class="sheet__title">${isPay ? 'تسجيل دفعة' : 'تسجيل شراء'}</div>
      <button class="iconbtn" style="background:#eef2f6;color:#334155" data-act="close">${icon('close')}</button>
    </div>
    <div class="sheet__body">
      <div class="field--row">
        <div class="field">
          <label class="field__label" for="t-type">نوع الحركة</label>
          <select class="input" id="t-type">
            <option value="purchase" ${isPay ? '' : 'selected'}>شراء (يزوّد المديونية)</option>
            <option value="payment" ${isPay ? 'selected' : ''}>دفعة (تقلّل المديونية)</option>
          </select>
        </div>
        <div class="field">
          <label class="field__label" for="t-date">التاريخ</label>
          <input class="input" type="date" id="t-date" value="${todayISO()}">
        </div>
      </div>
      <div class="field">
        <label class="field__label" for="t-amount">المبلغ (ج.م) <span class="req">*</span></label>
        <input class="input" id="t-amount" inputmode="decimal" placeholder="0.00" autocomplete="off">
        <div class="field__error" data-error-for="amount" hidden></div>
      </div>
      <div class="field">
        <label class="field__label" for="t-method">طريقة السداد</label>
        <select class="input" id="t-method">
          <option value="">—</option>
          <option>نقدي</option>
          <option>تحويل بنكي</option>
          <option>إنستاباي</option>
          <option>شيك</option>
        </select>
      </div>
      <div class="field">
        <label class="field__label" for="t-ref">رقم الإيصال / المرجع</label>
        <input class="input" id="t-ref" autocomplete="off">
      </div>
      <div class="field">
        <label class="field__label" for="t-notes">ملاحظات</label>
        <textarea class="input" id="t-notes" rows="2"></textarea>
      </div>
      <div class="alert alert--info">${icon('shield')}<div>القيد يُسجَّل فورًا في سجل المورد مع تاريخه، وأي تعديل أو إلغاء بيظهر في سجل التدقيق.</div></div>
    </div>
    <div class="sheet__foot">
      <button class="btn btn--ghost" data-act="close">إلغاء</button>
      <button class="btn btn--primary" data-act="save">حفظ القيد</button>
    </div>`, {
    onMount(d) {
      d.querySelectorAll('[data-act=close]').forEach((b) => { b.onclick = () => d.close(); });
      const save = d.querySelector('[data-act=save]');
      save.onclick = async () => {
        const amount = parseAmount(d.querySelector('#t-amount').value);
        setFieldError(d, 'amount', '');
        if (!Number.isInteger(amount) || amount <= 0) { setFieldError(d, 'amount', 'اكتب مبلغًا صحيحًا أكبر من صفر'); return; }
        save.disabled = true;
        try {
          await db.addTransaction({
            supplierId,
            type: d.querySelector('#t-type').value,
            amount,
            date: d.querySelector('#t-date').value || todayISO(),
            method: d.querySelector('#t-method').value,
            ref: d.querySelector('#t-ref').value,
            notes: d.querySelector('#t-notes').value,
          });
          d.close(); toast('تم حفظ القيد', 'ok'); refresh();
        } catch (err) {
          save.disabled = false;
          setFieldError(d, 'amount', err.message || 'تعذّر الحفظ');
        }
      };
    },
  });
}

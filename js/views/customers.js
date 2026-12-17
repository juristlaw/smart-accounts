// js/views/customers.js — قائمة العملاء وملف العميل
import * as db from '../db.js';
import { icon, esc, toast, openSheet, confirmSheet, setFieldError } from '../ui.js';
import { money, moneyHTML, count, fmtDate } from '../format.js';
import { go, refresh } from '../nav.js';

export async function openCustomerForm({ customer = null } = {}) {
  const isEdit = Boolean(customer);
  openSheet(`
    <div class="sheet__head">
      <div class="sheet__title">${isEdit ? 'تعديل بيانات العميل' : 'عميل جديد'}</div>
      <button class="iconbtn" style="background:#eef2f6;color:#334155" data-act="close">${icon('close')}</button>
    </div>
    <div class="sheet__body">
      <div class="field">
        <label class="field__label" for="c-name">اسم العميل <span class="req">*</span></label>
        <input class="input" id="c-name" value="${esc(customer ? customer.name : '')}" autocomplete="off">
        <div class="field__error" data-error-for="name" hidden></div>
      </div>
      <div class="field">
        <label class="field__label" for="c-phone">رقم الهاتف</label>
        <input class="input" id="c-phone" value="${esc(customer ? customer.phone || '' : '')}" inputmode="tel" autocomplete="off">
      </div>
      <div class="field">
        <label class="field__label" for="c-address">العنوان</label>
        <input class="input" id="c-address" value="${esc(customer ? customer.address || '' : '')}" autocomplete="off">
      </div>
      <div class="field">
        <label class="field__label" for="c-notes">ملاحظات</label>
        <textarea class="input" id="c-notes" rows="2">${esc(customer ? customer.notes || '' : '')}</textarea>
      </div>
    </div>
    <div class="sheet__foot">
      <button class="btn btn--ghost" data-act="close">إلغاء</button>
      <button class="btn btn--primary" data-act="save">${isEdit ? 'حفظ التعديل' : 'إضافة العميل'}</button>
    </div>`, {
    onMount(d) {
      d.querySelectorAll('[data-act=close]').forEach((b) => { b.onclick = () => d.close(); });
      const save = d.querySelector('[data-act=save]');
      save.onclick = async () => {
        const payload = {
          name: d.querySelector('#c-name').value,
          phone: d.querySelector('#c-phone').value,
          address: d.querySelector('#c-address').value,
          notes: d.querySelector('#c-notes').value,
        };
        setFieldError(d, 'name', '');
        save.disabled = true;
        try {
          const rec = isEdit ? await db.updateCustomer(customer.id, payload) : await db.createCustomer(payload);
          d.close();
          toast(isEdit ? 'تم حفظ التعديل' : 'تمت إضافة العميل', 'ok');
          if (!isEdit) go(`/customer/${rec.id}`); else refresh();
        } catch (err) {
          save.disabled = false;
          if (err.code === 'CUS_NAME_REQ') setFieldError(d, 'name', err.message);
          else toast(err.message || 'تعذّر الحفظ', 'err');
        }
      };
    },
  });
}

export async function renderCustomers() {
  const rows = (await db.customerTotals()).filter((c) => c.status === 'active');
  const totalPurchases = rows.reduce((a, c) => a + c.purchases, 0);

  const listHtml = rows.length
    ? `<div class="rows" id="cus-rows">
        ${rows.map((c) => `
          <button class="row" data-goto="/customer/${c.id}" data-search="${esc((c.name + ' ' + (c.phone || '')).toLowerCase())}">
            <div class="avatar avatar--alt">${esc((c.name || '؟').trim().charAt(0))}</div>
            <div class="row__main">
              <div class="row__title">${esc(c.name)}</div>
              <div class="row__meta">
                ${c.phone ? `<span dir="ltr">${esc(c.phone)}</span>` : '<span>بدون هاتف</span>'}
                <span>${c.invoiceCount ? `${count(c.invoiceCount)} فاتورة · ${count(c.supplierCount)} مورد` : 'لا فواتير بعد'}</span>
              </div>
            </div>
            <div class="row__value">${moneyHTML(c.purchases)}<small>إجمالي المشتريات</small></div>
          </button>`).join('')}
      </div>`
    : `<div class="card"><div class="empty">
        <div class="empty__icon">${icon('users')}</div>
        <h3>لا يوجد عملاء بعد</h3>
        <p>خانة العميل في الفاتورة اختيارية. سجّل عملاءك هنا، أو أضِف عميلًا جديدًا وأنت بتسجّل الفاتورة.</p>
        <button class="btn btn--primary btn--block" data-act="add">${icon('plus')} إضافة عميل</button>
      </div></div>`;

  const html = `
    <div class="search">
      ${icon('search')}
      <input class="input" id="cus-search" placeholder="ابحث بالاسم أو الهاتف" autocomplete="off">
    </div>
    ${rows.length ? `<div class="stats" style="margin-bottom:12px">
      <div class="stat"><div class="stat__label">${icon('users')} العملاء</div><div class="stat__value">${count(rows.length)}</div></div>
      <div class="stat stat--brand"><div class="stat__label">${icon('money')} مشتريات العملاء</div><div class="stat__value">${moneyHTML(totalPurchases)}</div><div class="stat__meta">من كل الموردين</div></div>
    </div>` : ''}
    ${listHtml}
    <div class="alert alert--info" style="margin-top:14px">${icon('file')}<div>إجمالي مشتريات العميل يُحسب تلقائيًا من الفواتير المرتبطة بيه. شاشة تسجيل الفواتير هي المرحلة القادمة، فالأرقام هنا هتفضل صفر لحد ما تبدأ تسجّل فواتير.</div></div>
  `;

  return {
    title: 'العملاء',
    sub: `${count(rows.length)} عميل`,
    actions: [{ id: 'add', icon: 'plus', label: 'عميل جديد' }],
    async onAction(id) { if (id === 'add') openCustomerForm(); },
    html,
    mount(root) {
      root.querySelectorAll('[data-goto]').forEach((el) => el.addEventListener('click', () => go(el.getAttribute('data-goto'))));
      const addBtn = root.querySelector('[data-act=add]');
      if (addBtn) addBtn.onclick = () => openCustomerForm();
      const search = root.querySelector('#cus-search');
      if (search) {
        search.oninput = () => {
          const term = search.value.trim().toLowerCase();
          root.querySelectorAll('#cus-rows .row').forEach((row) => {
            row.style.display = !term || row.getAttribute('data-search').includes(term) ? '' : 'none';
          });
        };
      }
    },
  };
}

export async function renderCustomer(id) {
  const all = await db.customerTotals();
  const c = all.find((x) => x.id === id);
  if (!c) {
    return {
      title: 'عميل غير موجود',
      back: '/customers',
      html: `<div class="card"><div class="empty"><h3>العميل غير موجود</h3><button class="btn btn--primary" data-goto="/customers">رجوع للعملاء</button></div></div>`,
      mount(root) { root.querySelectorAll('[data-goto]').forEach((el) => el.addEventListener('click', () => go(el.getAttribute('data-goto')))); },
    };
  }
  const html = `
    <div class="hero">
      <div class="hero__top">
        <div class="avatar avatar--alt" style="width:52px;height:52px;font-size:19px">${esc((c.name || '؟').trim().charAt(0))}</div>
        <div style="flex:1;min-width:0">
          <div class="hero__name">${esc(c.name)}</div>
          <div class="hero__meta">
            ${c.phone ? `<span dir="ltr">${esc(c.phone)}</span>` : '<span>بدون هاتف</span>'}
            ${c.address ? `<span>${esc(c.address)}</span>` : ''}
          </div>
        </div>
        <span class="chip ${c.status === 'active' ? 'chip--ok' : 'chip--muted'}">${c.status === 'active' ? 'نشط' : 'مؤرشف'}</span>
      </div>
      <div class="hero__grid">
        <div class="mini"><span>إجمالي المشتريات</span><strong>${moneyHTML(c.purchases)}</strong></div>
        <div class="mini"><span>عدد الفواتير</span><strong>${count(c.invoiceCount)}</strong></div>
        <div class="mini"><span>موردون مختلفون</span><strong>${count(c.supplierCount)}</strong></div>
        <div class="mini"><span>آخر تعامل</span><strong>${c.lastDate ? esc(fmtDate(c.lastDate)) : '—'}</strong></div>
      </div>
      ${c.notes ? `<p style="margin-top:12px;font-size:13px;color:var(--ink-2)">${esc(c.notes)}</p>` : ''}
    </div>
    <div class="actions">
      <button class="btn btn--ghost" data-act="edit">${icon('edit')} تعديل البيانات</button>
      <button class="btn btn--ghost" data-act="archive">${icon('trash')} أرشفة العميل</button>
    </div>
    <div class="card"><div class="empty" style="padding:22px">
      <div class="empty__icon" style="width:52px;height:52px">${icon('file')}</div>
      <h3>لا توجد فواتير مرتبطة</h3>
      <p style="margin:0">لما تسجّل فواتير وتختار العميل فيها، هتظهر هنا بإجمالي مشترياته من كل الموردين.</p>
    </div></div>
  `;
  return {
    title: c.name,
    sub: 'ملف العميل',
    back: '/customers',
    html,
    mount(root) {
      root.querySelector('[data-act=edit]').onclick = () => openCustomerForm({ customer: c });
      root.querySelector('[data-act=archive]').onclick = async () => {
        const ok = await confirmSheet({
          title: 'أرشفة العميل',
          body: `سيتم إخفاء <strong>${esc(c.name)}</strong> من قائمة العملاء النشطين مع الاحتفاظ ببياناته.`,
          confirmText: 'أرشفة', danger: true,
        });
        if (!ok) return;
        await db.archiveCustomer(id, 'أرشفة من ملف العميل');
        toast('تمت الأرشفة', 'ok');
        go('/customers');
      };
    },
  };
}

// js/views/payments.js — المدفوعات بالإيصالات + كشوف الحساب
import * as db from '../db.js';
import { icon, esc, toast, openSheet, confirmSheet, setFieldError } from '../ui.js';
import { money, moneyHTML, count, parseAmount, todayISO, fmtDate, fmtDateTime, amountText, isoDate } from '../format.js';
import { go, refresh } from '../nav.js';
import { buildXlsx } from '../xlsx.js';

const STATUS = { draft: 'بانتظار الاعتماد', approved: 'معتمدة', void: 'ملغاة' };
const CHIP = { draft: 'chip--warn', approved: 'chip--ok', void: 'chip--muted' };

/* ------------------------------ قائمة المدفوعات ------------------------------ */

export async function renderPayments() {
  const [payments, suppliers] = await Promise.all([
    db.listPayments({ limit: 200 }),
    db.listSuppliers({ status: 'all' }),
  ]);
  const nameOf = new Map(suppliers.map((s) => [s.id, s.name]));
  const drafts = payments.filter((p) => p.status === 'draft');
  const approvedTotal = payments.filter((p) => p.status === 'approved').reduce((a, p) => a + p.amount, 0);

  const rowsHtml = payments.length
    ? `<div class="rows" id="pay-rows">
        ${payments.map((p) => `
          <button class="row" data-goto="/payment/${p.id}">
            <div class="avatar ${p.status === 'draft' ? 'avatar--amber' : ''}">${icon('wallet')}</div>
            <div class="row__main">
              <div class="row__title">${esc(nameOf.get(p.supplierId) || 'مورد محذوف')}</div>
              <div class="row__meta">
                <span>${esc(fmtDate(p.date))}</span>
                ${p.method ? `<span>${esc(p.method)}</span>` : ''}
                ${p.receiptId ? `<span class="chip chip--brand">${icon('file')} إيصال</span>` : ''}
                <span class="chip ${CHIP[p.status]}">${esc(STATUS[p.status])}</span>
              </div>
            </div>
            <div class="row__value">${moneyHTML(p.amount, { sign: '−' })}</div>
          </button>`).join('')}
      </div>`
    : `<div class="card"><div class="empty">
        <div class="empty__icon">${icon('wallet')}</div>
        <h3>لا توجد مدفوعات بعد</h3>
        <p>سجّل دفعة لمورد، وصوّر الإيصال لو حبيت. الدفعة بتخصم من المديونية بعد اعتمادها.</p>
        <button class="btn btn--primary btn--block" data-act="new">${icon('plus')} دفعة جديدة</button>
      </div></div>`;

  return {
    title: 'المدفوعات',
    sub: `${count(drafts.length)} بانتظار الاعتماد · ${money(approvedTotal)} معتمدة`,
    actions: [{ id: 'new', icon: 'plus', label: 'دفعة جديدة' }],
    async onAction(id) { if (id === 'new') go('/payment/new'); },
    html: `
      <div class="stats" style="margin-bottom:12px">
        <div class="stat stat--ok"><div class="stat__label">${icon('check')} إجمالي المدفوعات المعتمدة</div><div class="stat__value">${moneyHTML(approvedTotal)}</div><div class="stat__meta">${count(payments.filter((p) => p.status === 'approved').length)} دفعة</div></div>
        <div class="stat stat--wide"><div class="stat__label">${icon('clock')} بانتظار الاعتماد</div><div class="stat__value">${count(drafts.length)}</div><div class="stat__meta">مش بتخصم من المديونية لحد ما تعتمدها</div></div>
      </div>
      ${rowsHtml}`,
    mount(root) {
      root.querySelectorAll('[data-goto]').forEach((el) => el.addEventListener('click', () => go(el.getAttribute('data-goto'))));
      const b = root.querySelector('[data-act=new]');
      if (b) b.onclick = () => go('/payment/new');
    },
  };
}

/* ------------------------------ دفعة جديدة ------------------------------ */

let payDraft = null;

export async function renderPaymentForm(params = {}) {
  const suppliers = await db.listSuppliers({ status: 'active' });
  if (!suppliers.length) {
    return {
      title: 'دفعة جديدة', back: '/payments',
      html: `<div class="card"><div class="empty"><div class="empty__icon">${icon('truck')}</div><h3>محتاج مورد أول</h3><p>الدفعة بتتسجل لمورد.</p><button class="btn btn--primary" data-goto="/suppliers?new=1">إضافة مورد</button></div></div>`,
      mount(root) { root.querySelectorAll('[data-goto]').forEach((el) => el.addEventListener('click', () => go(el.getAttribute('data-goto')))); },
    };
  }
  if (!payDraft || (params.presetSupplier && payDraft.supplierId !== params.presetSupplier)) {
    payDraft = { supplierId: params.presetSupplier || (suppliers.length === 1 ? suppliers[0].id : ''), date: todayISO(), amount: '', method: 'نقدي', ref: '', notes: '', receipt: null };
  }
  const d = payDraft;
  const options = suppliers.map((s) => `<option value="${s.id}" ${s.id === d.supplierId ? 'selected' : ''}>${esc(s.name)} — ${esc(s.code)}</option>`).join('');

  return {
    title: 'دفعة جديدة',
    sub: 'بتتخصم بعد الاعتماد',
    back: '/payments',
    html: `
      <div class="card">
        <div class="field">
          <label class="field__label">المورد <span class="req">*</span></label>
          <select class="input" name="supplierId"><option value="">— اختر المورد —</option>${options}</select>
          <div class="field__error" data-error-for="supplier" hidden></div>
        </div>
        <div class="field--row">
          <div class="field">
            <label class="field__label">المبلغ (ج.م) <span class="req">*</span></label>
            <input class="input" name="amount" value="${esc(d.amount)}" inputmode="decimal" placeholder="0.00">
            <div class="field__error" data-error-for="amount" hidden></div>
          </div>
          <div class="field">
            <label class="field__label">التاريخ</label>
            <input class="input" type="date" name="date" value="${esc(d.date)}">
          </div>
        </div>
        <div class="field--row">
          <div class="field">
            <label class="field__label">طريقة الدفع</label>
            <select class="input" name="method">
              ${db.PAYMENT_METHODS.map((m) => `<option ${m === d.method ? 'selected' : ''}>${esc(m)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label class="field__label">رقم الإيصال</label>
            <input class="input" name="ref" value="${esc(d.ref)}" placeholder="اختياري">
          </div>
        </div>
        <div class="field">
          <label class="field__label">ملاحظات</label>
          <input class="input" name="notes" value="${esc(d.notes)}" placeholder="اختياري">
        </div>
        <div class="field" style="margin-bottom:0">
          <label class="field__label">صورة الإيصال (اختياري)</label>
          <input type="file" accept="image/*" id="receipt-input" hidden>
          <div id="receipt-box" class="receipt-box">
            ${d.receipt ? `<img src="${d.receipt.preview}" alt="الإيصال" class="receipt-thumb"><button type="button" class="btn btn--sm btn--danger" id="receipt-del">حذف الصورة</button>`
              : `<button type="button" class="btn btn--ghost btn--block" id="receipt-pick">${icon('file')} اختيار صورة الإيصال</button>`}
          </div>
          <div class="field__hint">الصورة بتتحفظ على الجهاز جوه التطبيق، وبتدخل مع النسخة الاحتياطية.</div>
        </div>
      </div>
      <div class="alert alert--info">${icon('shield')}<div>الدفعة تُسجَّل كمسودة الأول. مش بتخصم من مديونية المورد غير بعد ما تعتمدها من صفحتها.</div></div>
      <button class="btn btn--primary btn--block" id="save-payment">${icon('check')} حفظ الدفعة</button>
    `,
    mount(root) {
      // نحفظ ما كتبه المستخدم قبل أي إعادة رسم (مثل إرفاق صورة)
      const capture = () => {
        payDraft.supplierId = root.querySelector('[name=supplierId]').value;
        payDraft.amount = root.querySelector('[name=amount]').value;
        payDraft.date = root.querySelector('[name=date]').value;
        payDraft.method = root.querySelector('[name=method]').value;
        payDraft.ref = root.querySelector('[name=ref]').value;
        payDraft.notes = root.querySelector('[name=notes]').value;
      };
      const fileInput = root.querySelector('#receipt-input');
      const pick = root.querySelector('#receipt-pick');
      if (pick) pick.onclick = () => fileInput.click();
      const del = root.querySelector('#receipt-del');
      if (del) del.onclick = () => { capture(); payDraft.receipt = null; refresh(); };
      fileInput.onchange = async () => {
        const file = fileInput.files && fileInput.files[0];
        if (!file) return;
        capture();
        try {
          const blob = await shrinkImage(file, 1400, 0.75);
          const preview = await new Promise((res) => {
            const fr = new FileReader();
            fr.onload = () => res(String(fr.result));
            fr.readAsDataURL(blob);
          });
          payDraft.receipt = { blob, mime: blob.type, name: file.name || 'receipt.jpg', preview };
          refresh();
        } catch (err) {
          toast('تعذّر قراءة الصورة', 'err');
        }
      };
      root.querySelector('#save-payment').onclick = async () => {
        capture();
        const supplierId = root.querySelector('[name=supplierId]').value;
        const amount = parseAmount(root.querySelector('[name=amount]').value);
        setFieldError(root, 'supplier', '');
        setFieldError(root, 'amount', '');
        if (!supplierId) { setFieldError(root, 'supplier', 'اختر المورد'); return; }
        if (!Number.isInteger(amount) || amount <= 0) { setFieldError(root, 'amount', 'اكتب مبلغًا أكبر من صفر'); return; }
        const btn = root.querySelector('#save-payment');
        btn.disabled = true;
        try {
          const rec = await db.createPayment({
            supplierId, amount,
            date: root.querySelector('[name=date]').value || todayISO(),
            method: root.querySelector('[name=method]').value,
            ref: root.querySelector('[name=ref]').value,
            notes: root.querySelector('[name=notes]').value,
            receipt: payDraft.receipt,
          });
          payDraft = null;
          toast('تم حفظ الدفعة — بانتظار الاعتماد', 'ok');
          go(`/payment/${rec.id}`);
        } catch (err) {
          btn.disabled = false;
          toast(err.message || 'تعذّر الحفظ', 'err');
        }
      };
    },
  };
}

/** تصغير الصورة قبل الحفظ (توفير مساحة + سرعة) */
function shrinkImage(file, maxSide, quality) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w; canvas.height = h;
      canvas.getContext('2d').drawImage(img, 0, 0, w, h);
      canvas.toBlob((blob) => {
        URL.revokeObjectURL(url);
        if (blob) resolve(blob); else reject(new Error('toBlob failed'));
      }, 'image/jpeg', quality);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image load failed')); };
    img.src = url;
  });
}

/* ------------------------------ صفحة الدفعة ------------------------------ */

export async function renderPaymentDetail(id) {
  const tx = await db.getOne('transactions', id);
  if (!tx) return { title: 'دفعة غير موجودة', back: '/payments', html: '<div class="card"><div class="empty"><h3>الدفعة غير موجودة</h3></div></div>' };
  const supplier = await db.getOne('suppliers', tx.supplierId);
  const receipt = tx.receiptId ? await db.getReceipt(tx.id) : null;
  let receiptUrl = null;
  if (receipt && receipt.blob) receiptUrl = URL.createObjectURL(receipt.blob);

  return {
    title: 'دفعة',
    sub: supplier ? supplier.name : '',
    back: '/payments',
    html: `
      <div class="audit-hero audit-hero--${tx.status === 'approved' ? 'green' : tx.status === 'void' ? 'void' : 'yellow'}">
        <div class="audit-hero__icon">${icon(tx.status === 'approved' ? 'check' : tx.status === 'void' ? 'close' : 'clock')}</div>
        <div>
          <div class="audit-hero__title">${esc(STATUS[tx.status] || tx.status)}</div>
          <div class="audit-hero__sub">${moneyHTML(tx.amount, { sign: '−' })} · ${esc(fmtDate(tx.date))}</div>
        </div>
      </div>
      <div class="card">
        <dl class="dl">
          <dt>المورد</dt><dd><a href="#/supplier/${esc(tx.supplierId)}">${esc(supplier ? supplier.name : '—')}</a></dd>
          <dt>المبلغ</dt><dd>${moneyHTML(tx.amount)}</dd>
          <dt>التاريخ</dt><dd>${esc(fmtDate(tx.date))}</dd>
          <dt>طريقة الدفع</dt><dd>${esc(tx.method || '—')}</dd>
          <dt>رقم الإيصال</dt><dd>${esc(tx.ref || '—')}</dd>
          ${tx.notes ? `<dt>ملاحظات</dt><dd>${esc(tx.notes)}</dd>` : ''}
          ${tx.voidReason ? `<dt>سبب الإلغاء</dt><dd>${esc(tx.voidReason)}</dd>` : ''}
        </dl>
        ${receiptUrl ? `<div style="margin-top:14px"><div class="card__hint" style="margin-bottom:6px">صورة الإيصال</div><img src="${receiptUrl}" alt="إيصال الدفع" class="receipt-full"></div>` : '<p class="field__hint" style="margin-top:12px">لا توجد صورة إيصال مرفقة.</p>'}
      </div>
      <div class="actions">
        ${tx.status === 'draft' ? `<button class="btn btn--primary" data-act="approve">${icon('check')} اعتماد الدفعة</button>
        <button class="btn btn--ghost" data-act="void">${icon('trash')} إلغاء</button>` : ''}
        <button class="btn btn--ghost" data-act="statement">${icon('file')} كشف حساب المورد</button>
      </div>
      <p class="timeline" style="text-align:center;margin:14px 0 0">سُجّلت ${esc(fmtDateTime(tx.createdAt))}${tx.approvedAt ? ` · اعتُمدت ${esc(fmtDateTime(tx.approvedAt))}` : ''}</p>
    `,
    mount(root) {
      const ap = root.querySelector('[data-act=approve]');
      if (ap) ap.onclick = async () => {
        const ok = await confirmSheet({
          title: 'اعتماد الدفعة',
          body: `هيتم خصم <strong>${amountText(tx.amount)} ج.م</strong> من مديونية <strong>${esc(supplier ? supplier.name : '')}</strong>.`,
          confirmText: 'اعتماد',
        });
        if (!ok) return;
        try {
          await db.approvePayment(id);
          toast('تم اعتماد الدفعة وخصمها من المديونية', 'ok');
          refresh();
        } catch (err) { toast(err.message || 'تعذّر الاعتماد', 'err'); }
      };
      const vd = root.querySelector('[data-act=void]');
      if (vd) vd.onclick = async () => {
        const ok = await confirmSheet({ title: 'إلغاء الدفعة', body: 'هتتلغى وتفضل محفوظة في السجل بسبب الإلغاء.', confirmText: 'إلغاء الدفعة', danger: true, requireText: 'إلغاء' });
        if (!ok) return;
        try { await db.voidTransaction(id, 'إلغاء دفعة قبل الاعتماد'); toast('تم الإلغاء', 'ok'); refresh(); }
        catch (err) { toast(err.message, 'err'); }
      };
      root.querySelector('[data-act=statement]').onclick = () => go(`/statement/${tx.supplierId}`);
    },
  };
}

/* ------------------------------ كشف الحساب ------------------------------ */

function monthStart() {
  const d = new Date();
  return isoDate(new Date(d.getFullYear(), d.getMonth() - 2, 1));
}

export async function renderStatement(params = {}) {
  const supplierId = params.id;
  const supplier = await db.getOne('suppliers', supplierId);
  if (!supplier) return { title: 'مورد غير موجود', back: '/suppliers', html: '<div class="card"><div class="empty"><h3>المورد غير موجود</h3></div></div>' };
  const from = params.from || monthStart();
  const to = params.to || todayISO();
  const st = await db.statement({ supplierId, from, to });

  const rowsHtml = st.rows.length
    ? st.rows.map((r) => `
      <tr class="st-row st-row--${r.kind}">
        <td class="st-date">${esc(fmtDate(r.date))}</td>
        <td class="st-desc">${esc(r.label)}${r.ref ? ` <span class="st-ref">(${esc(r.ref)})</span>` : ''}</td>
        <td class="st-num">${r.debit ? amountText(r.debit) : '—'}</td>
        <td class="st-num">${r.credit ? amountText(r.credit) : '—'}</td>
        <td class="st-num st-bal">${amountText(r.balance)}</td>
      </tr>`).join('')
    : `<tr><td colspan="5" class="st-empty">لا توجد حركات في الفترة المحددة</td></tr>`;

  return {
    title: 'كشف حساب',
    sub: supplier.name,
    back: `/supplier/${supplierId}`,
    html: `
      <div class="card no-print">
        <div class="field--row">
          <div class="field"><label class="field__label">من تاريخ</label><input class="input" type="date" id="st-from" value="${esc(from)}"></div>
          <div class="field" style="margin-bottom:0"><label class="field__label">إلى تاريخ</label><input class="input" type="date" id="st-to" value="${esc(to)}"></div>
        </div>
        <button class="btn btn--primary btn--block" id="st-apply">عرض الفترة</button>
      </div>

      <div id="statement-print">
        <div class="st-head">
          <div>
            <div class="st-title">كشف حساب مورد</div>
            <div class="st-sub">${esc(supplier.name)} · كود ${esc(supplier.code)}${supplier.phone ? ' · ' + esc(supplier.phone) : ''}</div>
            <div class="st-sub">الفترة من ${esc(fmtDate(from))} إلى ${esc(fmtDate(to))}</div>
          </div>
          <div class="st-brand">الحسابات الذكية</div>
        </div>
        <table class="st-table">
          <thead>
            <tr><th>التاريخ</th><th>البيان</th><th>مدين (علينا)</th><th>دائن (دفعنا)</th><th>الرصيد</th></tr>
          </thead>
          <tbody>
            <tr class="st-opening">
              <td>${esc(fmtDate(from))}</td>
              <td><strong>الرصيد الافتتاحي للفترة</strong></td>
              <td class="st-num">—</td><td class="st-num">—</td>
              <td class="st-num st-bal">${amountText(st.opening)}</td>
            </tr>
            ${rowsHtml}
            <tr class="st-total">
              <td colspan="2">الإجماليات</td>
              <td class="st-num">${amountText(st.totals.debit)}</td>
              <td class="st-num">${amountText(st.totals.credit)}</td>
              <td class="st-num st-bal">${amountText(st.closing)}</td>
            </tr>
          </tbody>
        </table>
        <div class="st-foot">
          <div>الرصيد النهائي: <strong>${amountText(st.closing)} ج.م</strong> — ${st.closing > 0 ? 'مديونية عليك للمورد' : st.closing < 0 ? 'رصيد لك عند المورد' : 'الحساب مسدَّد'}</div>
          <div>عدد الفواتير: ${count(st.counts.invoices)} · عدد الدفعات: ${count(st.counts.payments)} · تاريخ الطباعة: ${esc(fmtDate(todayISO()))}</div>
        </div>
      </div>

      <div class="actions no-print">
        <button class="btn btn--primary" data-act="pdf">${icon('file')} PDF / طباعة</button>
        <button class="btn btn--ghost" data-act="excel">${icon('download')} Excel</button>
      </div>
      <p class="field__hint no-print" style="text-align:center;margin-top:8px">PDF بيتعمل من نافذة الطباعة في المتصفح: اختار «حفظ كـ PDF». العربي بيطلع مظبوط لأنه من محرّك المتصفح نفسه.</p>
    `,
    mount(root) {
      root.querySelector('#st-apply').onclick = () => {
        const f = root.querySelector('#st-from').value;
        const t2 = root.querySelector('#st-to').value;
        go(`/statement/${supplierId}?from=${f}&to=${t2}`);
      };
      root.querySelector('[data-act=pdf]').onclick = () => {
        window.print();
      };
      root.querySelector('[data-act=excel]').onclick = () => {
        try {
          const rows = [
            [{ v: `كشف حساب مورد — ${supplier.name}`, bold: true }],
            [{ v: `كود ${supplier.code}${supplier.phone ? ' · ' + supplier.phone : ''}` }],
            [{ v: `الفترة من ${fmtDate(from)} إلى ${fmtDate(to)}` }],
            [],
            [{ v: 'التاريخ', bold: true }, { v: 'البيان', bold: true }, { v: 'مدين (علينا)', bold: true }, { v: 'دائن (دفعنا)', bold: true }, { v: 'الرصيد', bold: true }],
            [{ v: fmtDate(from) }, { v: 'الرصيد الافتتاحي للفترة', bold: true }, { v: '' }, { v: '' }, { v: st.opening / 100 }],
            ...st.rows.map((r) => [
              { v: fmtDate(r.date) },
              { v: r.label + (r.ref ? ` (${r.ref})` : '') },
              { v: r.debit ? r.debit / 100 : '' },
              { v: r.credit ? r.credit / 100 : '' },
              { v: r.balance / 100 },
            ]),
            [{ v: 'الإجماليات', bold: true }, { v: '', bold: true }, { v: st.totals.debit / 100, bold: true }, { v: st.totals.credit / 100, bold: true }, { v: st.closing / 100, bold: true }],
          ];
          const blob = buildXlsx({ sheetName: 'كشف حساب', rows, widths: [14, 38, 15, 15, 15], rtl: true });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          // اسم لاتيني آمن عشان الملف ينزل بامتداده على أي جهاز
          a.download = `statement-${String(supplier.code || 'supplier').replace(/[^\w-]/g, '')}-${from}_${to}.xlsx`;
          document.body.appendChild(a);
          a.click();
          setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1500);
          toast('تم تنزيل ملف Excel', 'ok');
        } catch (err) {
          toast('تعذّر إنشاء ملف Excel', 'err');
        }
      };
    },
  };
}

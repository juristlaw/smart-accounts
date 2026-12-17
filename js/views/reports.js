// js/views/reports.js — التقارير الأسبوعية (لكل مورد + تقرير إجمالي)
import * as db from '../db.js';
import { icon, esc, toast, openSheet } from '../ui.js';
import { moneyHTML, count, amountText, fmtDate, todayISO, qtyText } from '../format.js';
import { go } from '../nav.js';
import { buildXlsx } from '../xlsx.js';

function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1500);
}

/** مشاركة عبر مشاركة النظام، ولو مش متاحة ننسخ النص */
async function shareReport({ title, text, blob, filename }) {
  try {
    const file = blob ? new File([blob], filename, { type: blob.type }) : null;
    if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ title, text, files: [file] });
      return 'shared-file';
    }
    if (navigator.share) {
      await navigator.share({ title, text });
      return 'shared-text';
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return 'cancelled';
  }
  try {
    await navigator.clipboard.writeText(text);
    return 'copied';
  } catch (_) {}
  openSheet(`
    <div class="sheet__head"><div class="sheet__title">نسخ التقرير</div></div>
    <div class="sheet__body"><p style="font-size:13px;color:var(--muted);margin-bottom:8px">المشاركة مش متاحة على الجهاز ده — انسخ النص وابعته بنفسك.</p>
    <textarea class="input" rows="10" readonly>${esc(text)}</textarea></div>
    <div class="sheet__foot"><button class="btn btn--ghost" data-act="close">إغلاق</button></div>`, {
    onMount(d) { d.querySelector('[data-act=close]').onclick = () => d.close(); },
  });
  return 'manual';
}

function weekLabel(from, to) {
  return `${fmtDate(from)} — ${fmtDate(to)}`;
}

function shiftWeek(from, weeks) {
  const d = new Date(`${from}T00:00:00`);
  d.setDate(d.getDate() + weeks * 7);
  const { from: f, to: t } = db.weekRange(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`);
  return { from: f, to: t };
}

/* ============================ التقرير الإجمالي ============================ */

export async function renderReports(params = {}) {
  const base = params.from && params.to ? { from: params.from, to: params.to } : db.weekRange(todayISO());
  const from = base.from;
  const to = base.to;
  const s = await db.weeklySummary(from, to);
  const thisWeek = db.weekRange(todayISO());

  const rowsHtml = s.perSupplier.length
    ? s.perSupplier
      .filter((r) => r.purchases || r.payments || r.drafts || r.issues || r.closing)
      .sort((a, b) => b.purchases - a.purchases)
      .map((r) => `
        <button class="row" data-goto="/report/${r.id}?from=${from}&to=${to}">
          <div class="avatar">${esc((r.name || '؟').trim().charAt(0))}</div>
          <div class="row__main">
            <div class="row__title">${esc(r.name)}</div>
            <div class="row__meta">
              <span>${count(r.invoices)} فاتورة</span>
              <span>مدفوعات ${amountText(r.payments)}</span>
              ${r.drafts ? `<span class="chip chip--warn">${count(r.drafts)} مسودة</span>` : ''}
              ${r.issues ? `<span class="chip chip--danger">${count(r.issues)} ملاحظة تدقيق</span>` : ''}
            </div>
          </div>
          <div class="row__value">${moneyHTML(r.purchases)}<small>مشتريات الأسبوع</small></div>
        </button>`).join('')
    : '';

  const issuesHtml = s.issueList.length
    ? `<div class="card"><div class="card__head"><div class="card__title">${icon('alert')} فواتير فيها ملاحظات تدقيق</div><span class="card__hint">${count(s.issueList.length)}</span></div>
        <div class="rows" style="box-shadow:none">
          ${s.issueList.slice(0, 8).map((i) => `
            <button class="row" data-goto="/invoice/${i.id}">
              <div class="avatar avatar--amber">${icon('file')}</div>
              <div class="row__main">
                <div class="row__title">فاتورة ${esc(i.number || 'بدون رقم')}</div>
                <div class="row__meta"><span>${esc(fmtDate(i.date))}</span>
                  <span class="chip ${i.auditStatus === 'red' ? 'chip--danger' : 'chip--warn'}">${i.auditStatus === 'red' ? 'خطأ' : 'مراجعة'}</span></div>
              </div>
              <div class="row__value">${moneyHTML(i.total)}</div>
            </button>`).join('')}
        </div></div>`
    : '';

  return {
    title: 'التقرير الأسبوعي',
    sub: weekLabel(from, to),
    html: `
      <div class="card no-print">
        <div class="card__head"><div class="card__title">الأسبوع</div>
          <span class="chip ${from === thisWeek.from ? 'chip--brand' : 'chip--muted'}">${from === thisWeek.from ? 'الأسبوع الحالي' : 'أسبوع سابق'}</span></div>
        <div class="toolbar" style="margin-bottom:10px">
          <div class="seg" id="week-seg">
            <button data-w="-2">قبل أسبوعين</button>
            <button data-w="-1">الأسبوع السابق</button>
            <button data-w="0" class="${from === thisWeek.from ? 'is-active' : ''}">الحالي</button>
          </div>
        </div>
        <div class="field--row" style="margin-bottom:10px">
          <div class="field"><label class="field__label">من</label><input class="input" type="date" id="rp-from" value="${esc(from)}"></div>
          <div class="field" style="margin-bottom:0"><label class="field__label">إلى</label><input class="input" type="date" id="rp-to" value="${esc(to)}"></div>
        </div>
        <button class="btn btn--ghost btn--block" id="rp-apply">عرض الفترة</button>
      </div>

      <div id="report-print">
        <div class="st-head">
          <div>
            <div class="st-title">تقرير أسبوعي — كل الموردين</div>
            <div class="st-sub">من ${esc(fmtDate(from))} إلى ${esc(fmtDate(to))}</div>
          </div>
          <div class="st-brand">الحسابات الذكية</div>
        </div>

        <div class="stats" style="margin-bottom:12px">
          <div class="stat stat--brand"><div class="stat__label">${icon('money')} مشتريات الأسبوع</div><div class="stat__value">${moneyHTML(s.totals.purchases)}</div><div class="stat__meta">${count(s.totals.invoices)} فاتورة معتمدة</div></div>
          <div class="stat stat--ok"><div class="stat__label">${icon('check')} مدفوعات الأسبوع</div><div class="stat__value">${moneyHTML(s.totals.payments)}</div><div class="stat__meta">${count(s.perSupplier.filter((r) => r.payments > 0).length)} مورد</div></div>
          <div class="stat stat--danger"><div class="stat__label">${icon('wallet')} إجمالي المديونيات</div><div class="stat__value">${moneyHTML(s.totals.closing)}</div><div class="stat__meta">كان ${amountText(s.totals.opening)} قبل الأسبوع</div></div>
          <div class="stat ${s.totals.issues ? 'stat--danger' : ''}"><div class="stat__label">${icon('shield')} ملاحظات تدقيق</div><div class="stat__value">${count(s.totals.issues)}</div><div class="stat__meta">${count(s.totals.drafts)} مسودة غير معتمدة</div></div>
        </div>

        ${s.hasData ? `
          <div class="section-title"><h2>الموردون</h2><span class="chip chip--muted">${count(s.perSupplier.filter((r) => r.purchases || r.payments).length)}</span></div>
          <div class="rows">${rowsHtml}</div>

          ${s.top.length ? `<div class="section-title"><h2>أكثر الموردين مشتريات</h2></div>
          <div class="rows">${s.top.map((r, i) => `
            <div class="row" style="cursor:default">
              <div class="avatar">${esc(String(i + 1))}</div>
              <div class="row__main"><div class="row__title">${esc(r.name)}</div><div class="row__meta"><span>${count(r.invoices)} فاتورة</span></div></div>
              <div class="row__value">${moneyHTML(r.purchases)}</div>
            </div>`).join('')}</div>` : ''}

          ${s.risers.length ? `<div class="section-title"><h2>مديونيات زادت خلال الأسبوع</h2></div>
          <div class="rows">${s.risers.map((r) => `
            <div class="row" style="cursor:default">
              <div class="avatar avatar--amber">${icon('alert')}</div>
              <div class="row__main"><div class="row__title">${esc(r.name)}</div><div class="row__meta"><span>من ${amountText(r.opening)} إلى ${amountText(r.closing)}</span></div></div>
              <div class="row__value" style="color:var(--danger)">+${moneyHTML(r.delta)}</div>
            </div>`).join('')}</div>` : ''}
          ${issuesHtml}
        ` : `<div class="card"><div class="empty"><div class="empty__icon">${icon('chart')}</div><h3>مفيش حركة في الأسبوع ده</h3><p>لا فواتير ولا مدفوعات مسجَّلة من ${esc(fmtDate(from))} إلى ${esc(fmtDate(to))}. الأرقام بتظهر أول ما تسجّل.</p></div></div>`}
      </div>

      <div class="actions no-print">
        <button class="btn btn--primary" data-act="pdf">${icon('file')} PDF / طباعة</button>
        <button class="btn btn--ghost" data-act="excel">${icon('download')} Excel</button>
        <button class="btn btn--ghost" data-act="share">${icon('upload')} مشاركة</button>
      </div>
    `,
    mount(root) {
      root.querySelectorAll('#week-seg button').forEach((b) => {
        b.onclick = () => {
          const w = Number(b.getAttribute('data-w'));
          const r = shiftWeek(thisWeek.from, w);
          go(`/reports?from=${r.from}&to=${r.to}`);
        };
      });
      root.querySelector('#rp-apply').onclick = () => {
        const f = root.querySelector('#rp-from').value;
        const t = root.querySelector('#rp-to').value;
        if (!f || !t || f > t) { toast('راجع تواريخ الفترة', 'err'); return; }
        go(`/reports?from=${f}&to=${t}`);
      };
      root.querySelector('[data-act=pdf]').onclick = () => window.print();
      root.querySelector('[data-act=excel]').onclick = () => {
        try {
          const rows = [
            [{ v: 'تقرير أسبوعي — كل الموردين', bold: true }],
            [{ v: `من ${fmtDate(from)} إلى ${fmtDate(to)}` }],
            [],
            [{ v: 'المورد', bold: true }, { v: 'كود', bold: true }, { v: 'مشتريات الأسبوع', bold: true }, { v: 'مدفوعات الأسبوع', bold: true }, { v: 'مديونية قبل', bold: true }, { v: 'مديونية بعد', bold: true }, { v: 'فواتير', bold: true }, { v: 'مسودات', bold: true }, { v: 'ملاحظات تدقيق', bold: true }],
            ...s.perSupplier.filter((r) => r.purchases || r.payments || r.drafts || r.issues || r.closing).map((r) => [
              { v: r.name }, { v: r.code },
              { v: r.purchases / 100 }, { v: r.payments / 100 }, { v: r.opening / 100 }, { v: r.closing / 100 },
              { v: r.invoices }, { v: r.drafts }, { v: r.issues },
            ]),
            [{ v: 'الإجماليات', bold: true }, { v: '', bold: true },
              { v: s.totals.purchases / 100, bold: true }, { v: s.totals.payments / 100, bold: true },
              { v: s.totals.opening / 100, bold: true }, { v: s.totals.closing / 100, bold: true },
              { v: s.totals.invoices, bold: true }, { v: s.totals.drafts, bold: true }, { v: s.totals.issues, bold: true }],
          ];
          const blob = buildXlsx({ sheetName: 'تقرير أسبوعي', rows, widths: [26, 8, 15, 15, 14, 14, 9, 9, 13], rtl: true });
          download(blob, `weekly-report-${from}_${to}.xlsx`);
          toast('تم تنزيل التقرير', 'ok');
        } catch (e) { toast('تعذّر إنشاء الملف', 'err'); }
      };
      root.querySelector('[data-act=share]').onclick = async () => {
        const text = [
          `تقرير أسبوعي — ${fmtDate(from)} إلى ${fmtDate(to)}`,
          `مشتريات: ${amountText(s.totals.purchases)} ج.م · مدفوعات: ${amountText(s.totals.payments)} ج.م`,
          `المديونيات: ${amountText(s.totals.opening)} ← ${amountText(s.totals.closing)} ج.م`,
          `فواتير معتمدة: ${s.totals.invoices} · مسودات: ${s.totals.drafts} · ملاحظات تدقيق: ${s.totals.issues}`,
          s.top.length ? `أكثر الموردين: ${s.top.map((r) => `${r.name} (${amountText(r.purchases)})`).join('، ')}` : '',
        ].filter(Boolean).join('\n');
        const res = await shareReport({ title: 'التقرير الأسبوعي', text });
        if (res === 'shared-file' || res === 'shared-text') toast('تمت المشاركة', 'ok');
        else if (res === 'copied') toast('اتنسخ التقرير — الصقه في واتساب أو أي مكان', 'ok');
      };
    },
  };
}

/* ============================ تقرير مورد ============================ */

export async function renderSupplierReport(params = {}) {
  const base = params.from && params.to ? { from: params.from, to: params.to } : db.weekRange(todayISO());
  const from = base.from;
  const to = base.to;
  const r = await db.weeklySupplierReport(params.id, from, to).catch(() => null);
  if (!r) return { title: 'مورد غير موجود', back: '/reports', html: '<div class="card"><div class="empty"><h3>المورد غير موجود</h3></div></div>' };

  const pricesHtml = r.priceChanges.length
    ? `<div class="rows">${r.priceChanges.slice(0, 8).map((p) => `
        <div class="row" style="cursor:default">
          <div class="avatar ${p.changeBp > 0 ? 'avatar--amber' : ''}">${icon('money')}</div>
          <div class="row__main">
            <div class="row__title">${esc(p.name)}</div>
            <div class="row__meta">
              <span>${esc(qtyText(p.qty))} وحدة</span>
              ${p.prevPrice != null ? `<span>كان ${amountText(p.prevPrice)} (${esc(fmtDate(p.prevDate))})</span>` : '<span>أول مرة</span>'}
            </div>
          </div>
          <div class="row__value">${moneyHTML(p.avgPrice)}<small>${p.changeBp == null ? 'جديد' : `${p.changeBp > 0 ? '+' : ''}${(p.changeBp / 100).toFixed(1)}%`}</small></div>
        </div>`).join('')}</div>`
    : '';

  return {
    title: 'تقرير أسبوعي',
    sub: r.supplier.name,
    back: `/reports?from=${from}&to=${to}`,
    html: `
      <div id="report-print">
        <div class="st-head">
          <div>
            <div class="st-title">تقرير أسبوعي — ${esc(r.supplier.name)}</div>
            <div class="st-sub">كود ${esc(r.supplier.code)}${r.supplier.phone ? ' · ' + esc(r.supplier.phone) : ''}</div>
            <div class="st-sub">من ${esc(fmtDate(from))} إلى ${esc(fmtDate(to))}</div>
          </div>
          <div class="st-brand">الحسابات الذكية</div>
        </div>

        ${r.hasData ? `
        <div class="stats" style="margin-bottom:12px">
          <div class="stat stat--brand"><div class="stat__label">${icon('money')} مشتريات الأسبوع</div><div class="stat__value">${moneyHTML(r.purchases)}</div><div class="stat__meta">${count(r.counts.invoices)} فاتورة · ${count(r.counts.items)} بند</div></div>
          <div class="stat stat--ok"><div class="stat__label">${icon('check')} مدفوعات الأسبوع</div><div class="stat__value">${moneyHTML(r.payments)}</div></div>
          <div class="stat ${r.delta > 0 ? 'stat--danger' : 'stat--ok'}"><div class="stat__label">${icon('wallet')} المديونية</div><div class="stat__value">${moneyHTML(r.closing)}</div><div class="stat__meta">كان ${amountText(r.opening)} · ${r.delta > 0 ? '+' : ''}${amountText(r.delta)}</div></div>
          <div class="stat ${r.counts.issues ? 'stat--danger' : ''}"><div class="stat__label">${icon('shield')} ملاحظات التدقيق</div><div class="stat__value">${count(r.counts.issues)}</div><div class="stat__meta">${count(r.counts.drafts)} مسودة</div></div>
        </div>

        <table class="st-table" style="margin-bottom:12px">
          <thead><tr><th>البيان</th><th>القيمة</th></tr></thead>
          <tbody>
            <tr><td>المديونية قبل الأسبوع</td><td class="st-num">${amountText(r.opening)}</td></tr>
            <tr><td>مشتريات الأسبوع</td><td class="st-num">${amountText(r.purchases)}</td></tr>
            <tr><td>مدفوعات الأسبوع</td><td class="st-num">${amountText(r.payments)}</td></tr>
            <tr class="st-total"><td>المديونية بعد الأسبوع</td><td class="st-num">${amountText(r.closing)}</td></tr>
            <tr><td>فواتير معتمدة / مسودات</td><td class="st-num">${count(r.counts.invoices)} / ${count(r.counts.drafts)}</td></tr>
            <tr><td>قيمة المسودات غير المعتمدة</td><td class="st-num">${amountText(r.counts.draftValue)}</td></tr>
            <tr><td>أصناف مختلفة</td><td class="st-num">${count(r.counts.distinctItems)}</td></tr>
          </tbody>
        </table>

        ${r.topItems.length ? `<div class="section-title"><h2>أعلى الأصناف قيمة</h2></div>${pricesHtml ? '' : ''}
          <div class="rows" style="margin-bottom:12px">${r.topItems.map((p) => `
            <div class="row" style="cursor:default">
              <div class="avatar">${icon('file')}</div>
              <div class="row__main"><div class="row__title">${esc(p.name)}</div><div class="row__meta"><span>${esc(qtyText(p.qty))} × ${amountText(p.avgPrice)}</span></div></div>
              <div class="row__value">${moneyHTML(p.value)}</div>
            </div>`).join('')}</div>` : ''}

        ${r.priceChanges.length ? `<div class="section-title"><h2>مقارنة الأسعار بالفترات السابقة</h2><span class="chip chip--muted">${count(r.priceChanges.length)} صنف</span></div>${pricesHtml}` : ''}

        ${r.issues.length ? `<div class="section-title"><h2>فواتير فيها ملاحظات تدقيق</h2></div>
        <div class="rows" style="margin-bottom:12px">${r.issues.map((i) => `
          <button class="row" data-goto="/invoice/${i.id}">
            <div class="avatar avatar--amber">${icon('alert')}</div>
            <div class="row__main"><div class="row__title">فاتورة ${esc(i.number || 'بدون رقم')}</div>
              <div class="row__meta"><span>${esc(fmtDate(i.date))}</span><span class="chip ${i.auditStatus === 'red' ? 'chip--danger' : 'chip--warn'}">${i.auditStatus === 'red' ? 'خطأ' : 'مراجعة'}</span></div></div>
            <div class="row__value">${moneyHTML(i.total)}</div>
          </button>`).join('')}</div>` : ''}

        ${r.drafts.length ? `<div class="section-title"><h2>فواتير غير معتمدة</h2></div>
        <div class="rows" style="margin-bottom:12px">${r.drafts.map((i) => `
          <button class="row" data-goto="/invoice/${i.id}">
            <div class="avatar">${icon('file')}</div>
            <div class="row__main"><div class="row__title">فاتورة ${esc(i.number || 'بدون رقم')}</div>
              <div class="row__meta"><span>${esc(fmtDate(i.date))}</span><span class="chip chip--muted">مسودة</span></div></div>
            <div class="row__value">${moneyHTML(i.total)}</div>
          </button>`).join('')}</div>` : ''}
        ` : `<div class="card"><div class="empty"><div class="empty__icon">${icon('chart')}</div><h3>مفيش حركة للمورد ده في الأسبوع</h3><p>لا فواتير ولا مدفوعات من ${esc(fmtDate(from))} إلى ${esc(fmtDate(to))}.</p></div></div>`}
      </div>

      <div class="actions no-print">
        <button class="btn btn--primary" data-act="pdf">${icon('file')} PDF / طباعة</button>
        <button class="btn btn--ghost" data-act="excel">${icon('download')} Excel</button>
        <button class="btn btn--ghost" data-act="share">${icon('upload')} مشاركة</button>
      </div>
    `,
    mount(root) {
      root.querySelectorAll('[data-goto]').forEach((el) => el.addEventListener('click', () => go(el.getAttribute('data-goto'))));
      root.querySelector('[data-act=pdf]').onclick = () => window.print();
      const buildFile = () => {
        const rows = [
          [{ v: `تقرير أسبوعي — ${r.supplier.name}`, bold: true }],
          [{ v: `كود ${r.supplier.code}` }],
          [{ v: `من ${fmtDate(from)} إلى ${fmtDate(to)}` }],
          [],
          [{ v: 'البيان', bold: true }, { v: 'القيمة', bold: true }],
          [{ v: 'المديونية قبل الأسبوع' }, { v: r.opening / 100 }],
          [{ v: 'مشتريات الأسبوع' }, { v: r.purchases / 100 }],
          [{ v: 'مدفوعات الأسبوع' }, { v: r.payments / 100 }],
          [{ v: 'المديونية بعد الأسبوع', bold: true }, { v: r.closing / 100, bold: true }],
          [{ v: 'فواتير معتمدة' }, { v: r.counts.invoices }],
          [{ v: 'مسودات غير معتمدة' }, { v: r.counts.drafts }],
          [{ v: 'قيمة المسودات' }, { v: r.counts.draftValue / 100 }],
          [{ v: 'ملاحظات تدقيق' }, { v: r.counts.issues }],
          [],
          [{ v: 'الصنف', bold: true }, { v: 'الكمية', bold: true }, { v: 'متوسط السعر', bold: true }, { v: 'السعر السابق', bold: true }, { v: 'التغيير %', bold: true }, { v: 'القيمة', bold: true }],
          ...r.priceChanges.map((p) => [
            { v: p.name }, { v: p.qty / 1000 }, { v: p.avgPrice / 100 },
            { v: p.prevPrice != null ? p.prevPrice / 100 : '' },
            { v: p.changeBp != null ? p.changeBp / 100 : '' },
            { v: p.value / 100 },
          ]),
        ];
        return buildXlsx({ sheetName: 'تقرير مورد', rows, widths: [34, 14, 15, 15, 12, 15], rtl: true });
      };
      root.querySelector('[data-act=excel]').onclick = () => {
        try { download(buildFile(), `weekly-${String(r.supplier.code || 'supplier').replace(/[^\w-]/g, '')}-${from}_${to}.xlsx`); toast('تم تنزيل التقرير', 'ok'); }
        catch (e) { toast('تعذّر إنشاء الملف', 'err'); }
      };
      root.querySelector('[data-act=share]').onclick = async () => {
        const text = [
          `تقرير أسبوعي — ${r.supplier.name}`,
          `${fmtDate(from)} إلى ${fmtDate(to)}`,
          `مشتريات: ${amountText(r.purchases)} ج.م (${r.counts.invoices} فاتورة)`,
          `مدفوعات: ${amountText(r.payments)} ج.م`,
          `المديونية: ${amountText(r.opening)} ← ${amountText(r.closing)} ج.م`,
          r.counts.drafts ? `فواتير غير معتمدة: ${r.counts.drafts} بقيمة ${amountText(r.counts.draftValue)} ج.م` : '',
          r.counts.issues ? `فواتير فيها ملاحظات تدقيق: ${r.counts.issues}` : '',
          r.priceChanges.filter((p) => p.changeBp != null && Math.abs(p.changeBp) >= 1000).slice(0, 3)
            .map((p) => `تغير سعر ${p.name}: ${(p.changeBp / 100).toFixed(1)}%`).join('\n'),
        ].filter(Boolean).join('\n');
        const res = await shareReport({ title: `تقرير ${r.supplier.name}`, text, blob: buildFile(), filename: `weekly-${from}.xlsx` });
        if (res === 'shared-file' || res === 'shared-text') toast('تمت المشاركة', 'ok');
        else if (res === 'copied') toast('اتنسخ التقرير — الصقه في واتساب', 'ok');
      };
    },
  };
}

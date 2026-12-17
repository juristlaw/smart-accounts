// js/format.js — تنسيق الأرقام والتواريخ (كل المبالغ مخزنة بالقروش: عدد صحيح)

export const CURRENCY = 'ج.م';

const nf2 = new Intl.NumberFormat('en-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf0 = new Intl.NumberFormat('en-EG', { maximumFractionDigits: 0 });

/** مبلغ بالقروش -> نص "1,234.50 ج.م" */
export function money(piastres, opts = {}) {
  const v = Number(piastres || 0) / 100;
  const s = nf2.format(v);
  return opts.bare ? s : `${s} ${CURRENCY}`;
}

/**
 * مبلغ جاهز للعرض داخل HTML: الرقم داخل span باتجاه LTR والعملة منفصلة،
 * حتى تظهر الإشارة والأرقام والعملة في ترتيبها الصحيح داخل واجهة عربية RTL.
 */
export function moneyHTML(piastres, opts = {}) {
  const value = Number(piastres || 0);
  const sign = opts.sign != null ? opts.sign : (value < 0 ? '−' : '');
  return `<span class="money"><span class="amt" dir="ltr">${sign}${amountText(Math.abs(value))}</span><span class="cur">${CURRENCY}</span></span>`;
}

/** مبلغ بالقروش -> "1,234.50" بدون عملة */
export function amountText(piastres) {
  return nf2.format(Number(piastres || 0) / 100);
}

/** رقم صحيح -> نص بفواصل */
export function count(n) {
  return nf0.format(Number(n || 0));
}

const AR_DIGITS = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9', '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4', '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9' };

/** يحوّل الأرقام العربية-الهندية إلى لاتينية */
export function latinDigits(str) {
  return String(str == null ? '' : str).replace(/[٠-٩۰-۹]/g, (d) => AR_DIGITS[d] || d);
}

/**
 * يحوّل مدخل المستخدم إلى قروش (عدد صحيح).
 * يقبل: "1,250.75" و "١٢٥٠٫٧٥" و "1250" و " 1 250 " و "-50".
 * يرجع NaN لو المدخل غير صالح.
 */
export function parseAmount(input) {
  if (input == null) return NaN;
  let s = latinDigits(String(input)).trim();
  if (!s) return NaN;
  s = s.replace(/[٬،\s\u00a0]/g, '').replace(/٫/g, '.').replace(/,/g, '.');
  // لو فيه أكتر من نقطة واحدة بعد التنظيف، خُد آخر جزء عشري فقط
  const parts = s.split('.');
  if (parts.length > 2) s = parts.slice(0, -1).join('') + '.' + parts[parts.length - 1];
  if (!/^-?\d*(\.\d{0,3})?$/.test(s)) return NaN;
  const v = Number(s);
  if (!isFinite(v)) return NaN;
  return Math.round(v * 100);
}

/** كمية كألف (thousandths) -> نص بدون أصفار زائدة */
export function qtyText(thousandths) {
  const v = Number(thousandths || 0) / 1000;
  return Number.isInteger(v) ? String(v) : String(v).replace(/0+$/, '').replace(/\.$/, '');
}

/** مدخل كمية -> جزء من ألف (عدد صحيح)، أو NaN */
export function parseQty(input) {
  if (input == null) return NaN;
  let s = latinDigits(String(input)).trim();
  if (!s) return NaN;
  s = s.replace(/[\u066c\u060c\s\u00a0]/g, '').replace(/\u066b/g, '.').replace(/,/g, '.');
  if (!/^-?\d*(\.\d{0,3})?$/.test(s)) return NaN;
  const v = Number(s);
  if (!isFinite(v)) return NaN;
  return Math.round(v * 1000);
}

/** نسبة مئوية كنقاط أساس -> نص */
export function pctText(bp) {
  const v = Number(bp || 0) / 100;
  return Number.isInteger(v) ? String(v) : String(v).replace(/0+$/, '').replace(/\.$/, '');
}

/** مدخل نسبة -> نقاط أساس */
export function parsePct(input) {
  if (input == null) return NaN;
  let s = latinDigits(String(input)).trim();
  if (!s) return NaN;
  s = s.replace(/[\u066c\u060c\s\u00a0]/g, '').replace(/\u066b/g, '.').replace(/,/g, '.').replace(/%/g, '');
  if (!/^-?\d*(\.\d{0,2})?$/.test(s)) return NaN;
  const v = Number(s);
  if (!isFinite(v)) return NaN;
  return Math.round(v * 100);
}

/** تاريخ اليوم بصيغة YYYY-MM-DD بالتوقيت المحلي */
export function todayISO() {
  const d = new Date();
  return isoDate(d);
}

export function isoDate(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const dateFmt = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' });
const dateShortFmt = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { day: 'numeric', month: 'short' });
const timeFmt = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { hour: '2-digit', minute: '2-digit' });

/** "2026-12-17" -> "17 ديسمبر 2026" */
export function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(`${iso}T00:00:00`);
  if (isNaN(d)) return iso;
  return dateFmt.format(d);
}

export function fmtDateShort(iso) {
  if (!iso) return '—';
  const d = new Date(`${iso}T00:00:00`);
  if (isNaN(d)) return iso;
  return dateShortFmt.format(d);
}

/** طابع زمني ISO -> "17 ديسمبر 2026، 9:31 ص" */
export function fmtDateTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  if (isNaN(d)) return ts;
  return `${dateFmt.format(d)}، ${timeFmt.format(d)}`;
}

/** فرق زمني مقروء */
export function relTime(ts) {
  if (!ts) return '';
  const diff = Date.now() - new Date(ts).getTime();
  const m = Math.round(diff / 60000);
  if (m < 1) return 'الآن';
  if (m < 60) return `قبل ${m} دقيقة`;
  const h = Math.round(m / 60);
  if (h < 24) return `قبل ${h} ساعة`;
  const d = Math.round(h / 24);
  if (d < 30) return `قبل ${d} يوم`;
  return fmtDateTime(ts);
}

/** تاريخ مقروء للعرض في حقل date */
export function fmtDateInput(iso) {
  return iso || todayISO();
}

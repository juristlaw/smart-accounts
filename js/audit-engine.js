// js/audit-engine.js — محرك التدقيق الحسابي: معادلات برمجية دقيقة، بدون أي ذكاء اصطناعي.
// كل المبالغ بالقروش (عدد صحيح) والكميات بأجزاء الألف (عدد صحيح).

export const PRICE_JUMP_PCT = 15; // نسبة تغيّر السعر التي تستدعي مراجعة
export const OLD_INVOICE_DAYS = 365;

export const SEV = { RED: 'red', YELLOW: 'yellow', INFO: 'info' };

export const FINDING_TEXT = {
  NO_ITEMS: 'الفاتورة بدون أصناف',
  ITEM_NAME: 'اسم الصنف ناقص',
  ITEM_QTY: 'كمية غير صالحة',
  ITEM_PRICE: 'سعر وحدة غير صالح',
  LINE_MATH: 'حاصل ضرب الكمية × السعر لا يساوي إجمالي البند',
  DISCOUNT_RANGE: 'قيمة الخصم غير منطقية',
  TAX_RANGE: 'قيمة الضريبة غير منطقية',
  TOTAL_MISMATCH: 'الإجمالي المحسوب لا يساوي الإجمالي المكتوب على الفاتورة',
  TOTAL_MISSING: 'الإجمالي المكتوب على الفاتورة غير مُدخل',
  DUP_NUMBER: 'رقم فاتورة مكرر لنفس المورد',
  DUP_SIMILAR: 'فاتورة مشابهة مسجلة بالفعل لنفس المورد',
  PRICE_JUMP: 'سعر الصنف تغيّر كثيرًا عن آخر فاتورة',
  PRICE_DIFF: 'سعر الصنف مختلف عن آخر فاتورة',
  NEW_ITEM: 'أول مرة يُسجَّل هذا الصنف لهذا المورد',
  ITEM_DUP: 'الصنف مكرر مرتين في نفس الفاتورة',
  DATE_FUTURE: 'تاريخ الفاتورة في المستقبل',
  DATE_OLD: 'تاريخ الفاتورة قديم',
  NUMBER_MISSING: 'رقم الفاتورة غير مُدخل',
};

/** إجمالي بند = الكمية × سعر الوحدة */
export function lineTotal(qtyThousandths, unitPricePiastres) {
  const q = Number(qtyThousandths || 0);
  const p = Number(unitPricePiastres || 0);
  return Math.round((q * p) / 1000);
}

function discountAmountOf(inv, itemsTotal) {
  const type = inv.discountType === 'percent' ? 'percent' : 'amount';
  const v = Number(inv.discountValue || 0);
  if (!v) return 0;
  return type === 'percent' ? Math.round((itemsTotal * v) / 10000) : Math.round(v);
}

function taxAmountOf(inv, base) {
  const type = inv.taxType || 'none';
  const v = Number(inv.taxValue || 0);
  if (type === 'none' || !v) return 0;
  return type === 'percent' ? Math.round((base * v) / 10000) : Math.round(v);
}

/** الحساب الكامل للفاتورة */
export function computeTotals(inv) {
  const items = (inv.items || []).map((it) => {
    const computed = lineTotal(it.qty, it.unitPrice);
    const entered = it.totalEntered && Number.isInteger(it.total);
    return { ...it, computed, enteredTotal: entered, effective: entered ? it.total : computed };
  });
  const itemsTotal = items.reduce((a, it) => a + it.effective, 0);
  const itemsComputed = items.reduce((a, it) => a + it.computed, 0);
  const discountAmount = discountAmountOf(inv, itemsTotal);
  const taxBase = itemsTotal - discountAmount;
  const taxAmount = taxAmountOf(inv, taxBase);
  const total = itemsTotal - discountAmount + taxAmount;
  return { items, itemsTotal, itemsComputed, discountAmount, taxAmount, taxBase, total };
}

export function nameKey(name) {
  return String(name || '')
    .replace(/[\u0640]/g, '')
    .replace(/[\u064b-\u0652]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .toLowerCase();
}

export function normalizeInvoiceNumber(num) {
  return String(num || '').replace(/[\s\-#\/]/g, '').toLowerCase();
}

export function findingKey(f) {
  return [f.code, f.itemId || '', f.expected == null ? '' : f.expected, f.actual == null ? '' : f.actual].join('|');
}

/**
 * تدقيق فاتورة.
 * @param inv  { items, discountType, discountValue, taxType, taxValue, printedTotal, number, date, supplierId, id }
 * @param ctx  { supplierInvoices, priceHistory: Map<nameKey,{lastPrice,lastDate,count,min,max}>, today }
 * @param resolutions قائمة القرارات المحفوظة [{key, reason, at}]
 */
export function auditInvoice(inv, ctx = {}, resolutions = []) {
  const findings = [];
  const push = (f) => findings.push(f);
  const totals = computeTotals(inv);
  const today = ctx.today || new Date().toISOString().slice(0, 10);
  const items = inv.items || [];

  // 1) الأصناف: اسم، كمية، سعر
  if (!items.length) {
    push({ code: 'NO_ITEMS', severity: SEV.RED, message: 'الفاتورة لازم يكون فيها صنف واحد على الأقل' });
  }
  items.forEach((it, i) => {
    const label = it.name ? `«${it.name}»` : `بند ${i + 1}`;
    if (!String(it.name || '').trim()) {
      push({ code: 'ITEM_NAME', severity: SEV.RED, itemId: it.id, message: `بند ${i + 1}: اسم الصنف مطلوب` });
    }
    if (!Number.isInteger(it.qty) || it.qty <= 0) {
      push({ code: 'ITEM_QTY', severity: SEV.RED, itemId: it.id, message: `${label}: الكمية لازم تكون أكبر من صفر`, actual: it.qty });
    }
    if (!Number.isInteger(it.unitPrice) || it.unitPrice < 0) {
      push({ code: 'ITEM_PRICE', severity: SEV.RED, itemId: it.id, message: `${label}: سعر الوحدة غير صالح`, actual: it.unitPrice });
    }
    // 2) مراجعة حاصل ضرب الكمية × سعر الوحدة
    const lineComputed = totals.items[i] ? totals.items[i].computed : lineTotal(it.qty, it.unitPrice);
    const lineValid = Number.isInteger(it.qty) && it.qty > 0 && Number.isInteger(it.unitPrice) && it.unitPrice >= 0;
    if (lineValid && it.totalEntered && Number.isInteger(it.total) && it.total !== lineComputed) {
      push({
        code: 'LINE_MATH', severity: SEV.RED, itemId: it.id,
        message: `${label}: ${it.qty / 1000} × ${(it.unitPrice / 100).toFixed(2)} = ${(lineComputed / 100).toFixed(2)}، لكن مكتوب في الفاتورة ${(it.total / 100).toFixed(2)}`,
        expected: lineComputed, actual: it.total,
      });
    }
  });

  // 3) الأصناف المكررة داخل نفس الفاتورة
  const seen = new Map();
  for (const it of items) {
    const k = nameKey(it.name);
    if (!k) continue;
    if (seen.has(k)) {
      push({ code: 'ITEM_DUP', severity: SEV.YELLOW, itemId: it.id, message: `الصنف «${it.name}» مكرر في نفس الفاتورة` });
    } else seen.set(k, it.id);
  }

  // 4) الخصم والضريبة
  const dv = Number(inv.discountValue || 0);
  if (inv.discountType === 'percent') {
    if (dv < 0 || dv > 10000) push({ code: 'DISCOUNT_RANGE', severity: SEV.RED, message: 'نسبة الخصم لازم تكون بين 0% و 100%', actual: dv });
  } else if (dv < 0) {
    push({ code: 'DISCOUNT_RANGE', severity: SEV.RED, message: 'قيمة الخصم لا تكون بالسالب', actual: dv });
  } else if (dv > totals.itemsTotal && totals.itemsTotal > 0) {
    push({ code: 'DISCOUNT_RANGE', severity: SEV.RED, message: `الخصم (${(dv / 100).toFixed(2)}) أكبر من إجمالي الأصناف (${(totals.itemsTotal / 100).toFixed(2)})`, actual: dv });
  }
  const tv = Number(inv.taxValue || 0);
  if (inv.taxType === 'percent') {
    if (tv < 0 || tv > 10000) push({ code: 'TAX_RANGE', severity: SEV.RED, message: 'نسبة الضريبة لازم تكون بين 0% و 100%', actual: tv });
  } else if (inv.taxType === 'amount' && tv < 0) {
    push({ code: 'TAX_RANGE', severity: SEV.RED, message: 'قيمة الضريبة لا تكون بالسالب', actual: tv });
  }

  // 5) مطابقة الإجمالي المحسوب بالإجمالي المكتوب
  const printed = Number.isInteger(inv.printedTotal) ? inv.printedTotal : null;
  if (printed == null) {
    push({ code: 'TOTAL_MISSING', severity: SEV.YELLOW, message: 'أدخل الإجمالي المكتوب على الفاتورة الورقية عشان النظام يطابقه بالحساب' });
  } else if (printed !== totals.total) {
    const diff = totals.total - printed;
    push({
      code: 'TOTAL_MISMATCH', severity: SEV.RED,
      message: `الإجمالي المحسوب ${(totals.total / 100).toFixed(2)} والمكتوب على الفاتورة ${(printed / 100).toFixed(2)} — الفرق ${(Math.abs(diff) / 100).toFixed(2)} ${diff > 0 ? '(المحسوب أكبر)' : '(المكتوب أكبر)'}`,
      expected: totals.total, actual: printed,
    });
  }

  // 6) رقم الفاتورة
  const numKey = normalizeInvoiceNumber(inv.number);
  if (!numKey) {
    push({ code: 'NUMBER_MISSING', severity: SEV.YELLOW, message: 'رقم الفاتورة غير مُدخل — بيسهّل اكتشاف التكرار' });
  }
  const others = (ctx.supplierInvoices || []).filter((x) => x.id !== inv.id);
  if (numKey) {
    const dup = others.find((x) => normalizeInvoiceNumber(x.number) === numKey);
    if (dup) {
      push({
        code: 'DUP_NUMBER', severity: SEV.RED,
        message: `رقم الفاتورة ${inv.number} مسجَّل قبل كده لنفس المورد بتاريخ ${dup.date}`,
        actual: dup.id,
      });
    }
  }
  // 7) فاتورة مشابهة (نفس المورد، نفس التاريخ، نفس الإجمالي، نفس عدد الأصناف)
  if (printed != null || totals.total > 0) {
    const similar = others.find((x) =>
      x.date === inv.date &&
      x.total === totals.total &&
      (x.itemCount || 0) === items.length &&
      totals.total > 0);
    if (similar && !(numKey && normalizeInvoiceNumber(similar.number) === numKey)) {
      push({
        code: 'DUP_SIMILAR', severity: SEV.YELLOW,
        message: `في فاتورة مسجلة بنفس التاريخ والإجمالي وعدد الأصناف (رقم ${similar.number || 'بدون رقم'}) — تأكد إنها مش مكررة`,
        actual: similar.id,
      });
    }
  }

  // 8) مقارنة أسعار الأصناف بفواتير المورد السابقة
  const history = ctx.priceHistory || new Map();
  const reported = new Set();
  for (const it of items) {
    const k = nameKey(it.name);
    if (!k || !Number.isInteger(it.unitPrice)) continue;
    if (reported.has(k)) continue;
    reported.add(k);
    const prev = history.get(k);
    if (!prev) {
      push({ code: 'NEW_ITEM', severity: SEV.INFO, itemId: it.id, message: `«${it.name}»: أول فاتورة للصنف من المورد ده` });
      continue;
    }
    if (prev.lastPrice === it.unitPrice) continue;
    const diffBp = prev.lastPrice ? Math.round(((it.unitPrice - prev.lastPrice) / prev.lastPrice) * 10000) : 0;
    const pct = diffBp / 100;
    const dir = pct > 0 ? 'زيادة' : 'نقص';
    if (Math.abs(pct) >= PRICE_JUMP_PCT) {
      push({
        code: 'PRICE_JUMP', severity: SEV.YELLOW, itemId: it.id,
        message: `«${it.name}»: السعر ${(it.unitPrice / 100).toFixed(2)} مقابل ${(prev.lastPrice / 100).toFixed(2)} آخر فاتورة (${dir} ${Math.abs(pct).toFixed(1)}%) — بتاريخ ${prev.lastDate}`,
        expected: prev.lastPrice, actual: it.unitPrice,
      });
    } else {
      push({
        code: 'PRICE_DIFF', severity: SEV.INFO, itemId: it.id,
        message: `«${it.name}»: السعر ${(it.unitPrice / 100).toFixed(2)} مقابل ${(prev.lastPrice / 100).toFixed(2)} (${dir} ${Math.abs(pct).toFixed(1)}%)`,
        expected: prev.lastPrice, actual: it.unitPrice,
      });
    }
  }

  // 9) التاريخ
  if (inv.date) {
    if (inv.date > today) push({ code: 'DATE_FUTURE', severity: SEV.YELLOW, message: 'تاريخ الفاتورة في المستقبل', actual: inv.date });
    const days = Math.round((new Date(today) - new Date(inv.date)) / 86400000);
    if (days > OLD_INVOICE_DAYS) push({ code: 'DATE_OLD', severity: SEV.INFO, message: `تاريخ الفاتورة أقدم من سنة (${days} يوم)`, actual: inv.date });
  }

  // قرارات المستخدم: مفتاح كل ملاحظة = الكود + البند + القيم، فأي تغيير في الأرقام يرجّعها مفتوحة
  const resMap = new Map((resolutions || []).map((r) => [r.key, r]));
  for (const f of findings) {
    f.key = findingKey(f);
    const r = resMap.get(f.key);
    f.resolved = Boolean(r);
    f.resolutionReason = r ? r.reason : '';
    f.resolvedAt = r ? r.at : null;
    f.blocking = f.severity === SEV.RED && !f.resolved;
  }

  const unresolved = findings.filter((f) => !f.resolved);
  const hasBlockingRed = findings.some((f) => f.blocking);
  const hasRed = findings.some((f) => f.severity === SEV.RED);
  const hasYellow = findings.some((f) => f.severity === SEV.YELLOW);
  const status = hasBlockingRed ? 'red' : (hasRed || hasYellow) ? 'yellow' : 'green';

  return {
    status,
    canApprove: !hasBlockingRed,
    findings,
    counts: {
      red: findings.filter((f) => f.severity === SEV.RED && !f.resolved).length,
      yellow: findings.filter((f) => f.severity === SEV.YELLOW && !f.resolved).length,
      info: findings.filter((f) => f.severity === SEV.INFO).length,
      resolved: findings.filter((f) => f.resolved).length,
    },
    totals,
  };
}

export const STATUS_LABEL = { green: 'سليمة', yellow: 'تحتاج مراجعة', red: 'فيها خطأ' };

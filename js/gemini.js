// js/gemini.js — قراءة الفواتير بالذكاء الاصطناعي (Google Gemini) بمفتاح المستخدم نفسه
// المفتاح بيتخزن على الجهاز بس وبيتبعت لجوجل في هيدر الطلب — مش في الكود ولا في أي مكان تاني.

export const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
export const MAX_INLINE_BYTES = 8 * 1024 * 1024; // حد آمن لإرسال الملف داخل الطلب

export class GeminiError extends Error {
  constructor(code, message, { status = null, raw = '' } = {}) {
    super(message || code);
    this.code = code;
    this.status = status;
    this.raw = raw;
  }
}

const PROMPT = `أنت تقرأ صورة أو ملف فاتورة مشتريات (مورد/تاجر) مكتوبة بالعربي أو الإنجليزي، مطبوعة أو بخط اليد.
استخرج البيانات كما هي مكتوبة حرفيًا، وأعد JSON فقط بدون أي كلام إضافي.

قواعد صارمة:
- لا تحسب أي شيء بنفسك (لا تضرب ولا تجمع ولا تطرح). انقل الأرقام كما تظهر في الفاتورة فقط.
- لو خانة غير موجودة أو غير مقروءة، اتركها null. لا تخترع أرقامًا.
- الكمية كرقم عشري عادي (مثال 2.5). سعر الوحدة وإجمالي البند كأرقام بدون فواصل آلاف وبدون رمز عملة (مثال 1250.75).
- التاريخ بصيغة YYYY-MM-DD. لو مش واضح اتركه null.
- اسم المورد كما هو مكتوب أعلى الفاتورة (وليس اسم العميل).
- الإجمالي النهائي المكتوب على الفاتورة هو printed_total.
- "confidence" رقم من 0 إلى 1 يعبّر عن مدى وضوح القراءة.

الشكل المطلوب بالضبط:
{
  "supplier_name": string|null,
  "customer_name": string|null,
  "invoice_number": string|null,
  "date": "YYYY-MM-DD"|null,
  "currency": string|null,
  "items": [{"name": string, "qty": number|null, "unit_price": number|null, "total": number|null}],
  "discount": {"type": "amount"|"percent"|null, "value": number|null},
  "tax": {"type": "amount"|"percent"|null, "value": number|null},
  "printed_total": number|null,
  "notes": string|null,
  "confidence": number
}`;

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
    fr.onerror = () => reject(fr.error);
    fr.readAsDataURL(blob);
  });
}

function stripFences(text) {
  let s = String(text || '').trim();
  const fence = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) s = fence[1].trim();
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start >= 0 && end > start) s = s.slice(start, end + 1);
  return s;
}

/** يحوّل مخرجات النموذج إلى الشكل اللي التطبيق بيفهمه (قروش وأجزاء الألف) */
export function normalizeExtraction(raw, { parseAmount, parseQty, parsePct } = {}) {
  const digits = (s) => String(s)
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0))
    .replace(/\u066B/g, '.')
    .replace(/\u066C/g, ',');
  const num = (v) => {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number') return v;
    const cleaned = digits(v).replace(/[^\d.,-]/g, '').replace(/,(?=\d{3}\b)/g, '');
    const n = Number(cleaned.replace(',', '.'));
    return isFinite(n) ? n : null;
  };
  const money = (v) => {
    const n = num(v);
    return n === null ? null : Math.round(n * 100);
  };
  const qty = (v) => {
    const n = num(v);
    return n === null ? null : Math.round(n * 1000);
  };

  const items = Array.isArray(raw?.items) ? raw.items.map((it) => ({
    name: String(it?.name || '').trim(),
    qty: qty(it?.qty),
    unitPrice: money(it?.unit_price),
    total: money(it?.total),
    totalEntered: it?.total !== null && it?.total !== undefined && it?.total !== '',
  })).filter((it) => it.name || it.qty || it.unitPrice) : [];

  const dType = raw?.discount?.type === 'percent' ? 'percent' : raw?.discount?.type === 'amount' ? 'amount' : null;
  const dVal = raw?.discount?.value;
  const tType = raw?.tax?.type === 'percent' ? 'percent' : raw?.tax?.type === 'amount' ? 'amount' : null;
  const tVal = raw?.tax?.value;

  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(raw?.date || '')) ? String(raw.date) : null;

  return {
    supplierName: raw?.supplier_name ? String(raw.supplier_name).trim() : '',
    customerName: raw?.customer_name ? String(raw.customer_name).trim() : '',
    invoiceNumber: raw?.invoice_number ? String(raw.invoice_number).trim() : '',
    date,
    items,
    discountType: dType || 'amount',
    discountValue: dType === 'percent' ? Math.round((num(dVal) || 0) * 100) : (money(dVal) || 0),
    taxType: tType || 'none',
    taxValue: tType === 'percent' ? Math.round((num(tVal) || 0) * 100) : tType === 'amount' ? (money(tVal) || 0) : 0,
    printedTotal: money(raw?.printed_total),
    notes: raw?.notes ? String(raw.notes).trim() : '',
    confidence: typeof raw?.confidence === 'number' ? Math.max(0, Math.min(1, raw.confidence)) : null,
  };
}

/**
 * يرسل الصورة/الملف لجوجل ويرجع البيانات المستخرجة.
 * @returns {Promise<{raw:object, normalized:object}>}
 */
export async function extractInvoice({ blob, mime, apiKey, model = DEFAULT_MODEL, timeoutMs = 60000, parseAmount, parseQty, parsePct }) {
  if (!apiKey) throw new GeminiError('NO_KEY', 'مفيش مفتاح جوجل محفوظ');
  if (!blob) throw new GeminiError('NO_FILE', 'مفيش صورة أو ملف');
  if (blob.size > MAX_INLINE_BYTES) {
    throw new GeminiError('TOO_BIG', 'الملف أكبر من 8 ميجا. صوّر الفاتورة بجودة أقل أو قصّها.');
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new GeminiError('OFFLINE', 'مفيش إنترنت');
  }

  const base64 = await blobToBase64(blob);
  const body = {
    contents: [{
      role: 'user',
      parts: [
        { text: PROMPT },
        { inline_data: { mime_type: mime || blob.type || 'image/jpeg', data: base64 } },
      ],
    }],
    generationConfig: { temperature: 0, response_mime_type: 'application/json', maxOutputTokens: 2048 },
  };

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (err && err.name === 'AbortError') throw new GeminiError('TIMEOUT', 'الخدمة اتأخرت في الرد');
    throw new GeminiError('NETWORK', 'تعذّر الاتصال بجوجل');
  }
  clearTimeout(timer);

  let data = null;
  try { data = await res.json(); } catch (_) {}

  if (!res.ok) {
    const msg = data?.error?.message || `HTTP ${res.status}`;
    const reason = data?.error?.details?.find?.((d) => d.reason)?.reason || '';
    let code = 'HTTP';
    if (res.status === 400 && /API key/i.test(msg)) code = 'BAD_KEY';
    else if (res.status === 403) code = 'BAD_KEY';
    else if (res.status === 404) code = 'BAD_MODEL';
    else if (res.status === 429) code = 'QUOTA';
    else if (res.status >= 500) code = 'SERVER';
    throw new GeminiError(code, msg, { status: res.status, raw: reason });
  }

  const text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim();
  if (!text) {
    const blockReason = data?.promptFeedback?.blockReason;
    throw new GeminiError('EMPTY', blockReason ? `جوجل رفضت قراءة الصورة (${blockReason})` : 'مفيش نتيجة من الخدمة');
  }
  let raw;
  try {
    raw = JSON.parse(stripFences(text));
  } catch (_) {
    throw new GeminiError('BAD_JSON', 'القراءة مش واضحة', { raw: text.slice(0, 400) });
  }
  return { raw, normalized: normalizeExtraction(raw, { parseAmount, parseQty, parsePct }) };
}

/** رسالة عربية واضحة لكل حالة خطأ */
export function errorMessage(err, model) {
  switch (err && err.code) {
    case 'NO_KEY': return 'محتاج مفتاح جوجل الأول: الإعدادات ← قراءة الفواتير بالذكاء الاصطناعي. الإدخال اليدوي شغال عادي.';
    case 'NO_FILE': return 'اختار صورة أو ملف الفاتورة الأول.';
    case 'TOO_BIG': return 'الملف أكبر من 8 ميجا — صوّر الفاتورة بجودة أقل أو قصّها.';
    case 'OFFLINE': return 'مفيش إنترنت — القراءة محتاجة اتصال. تقدر تسجّل الفاتورة يدوي عادي.';
    case 'NETWORK': return 'تعذّر الوصول لجوجل. راجع الاتصال وجرّب تاني، أو سجّل يدوي.';
    case 'TIMEOUT': return 'جوجل اتأخرت في الرد. جرّب تاني بصورة أصغر.';
    case 'BAD_KEY': return 'جوجل رفضت المفتاح. راجع المفتاح في الإعدادات (أو اعمله جديد من aistudio.google.com).';
    case 'BAD_MODEL': return `اسم الطراز «${model}» مش موجود عند جوجل. غيّره من الإعدادات (مثال: gemini-3.5-flash-lite).`;
    case 'QUOTA': return 'وصلت لحد الاستخدام المجاني (15 طلب في الدقيقة أو 500 في اليوم). استنى دقيقة وجرّب تاني، ولو لسه واقف يبقى الحصة اليومية خلصت وهترجع تاني يوم. الإدخال اليدوي شغال عادي.';
    case 'SERVER': return 'خدمة جوجل فيها مشكلة مؤقتة. جرّب بعد شوية أو سجّل يدوي.';
    case 'BAD_JSON': return 'قرأت الصورة بس الأرقام مش واضحة. جرّب صورة أوضح، أو كمّل يدوي.';
    case 'EMPTY': return err.message || 'مفيش نتيجة من الخدمة. جرّب صورة أوضح.';
    default: return (err && err.message) || 'حصل خطأ في القراءة. جرّب تاني أو سجّل يدوي.';
  }
}

/** اختبار سريع للمفتاح والطراز (طلب نصي صغير) */
export async function testGemini({ apiKey, model = DEFAULT_MODEL, timeoutMs = 25000 }) {
  if (!apiKey) throw new GeminiError('NO_KEY', 'مفيش مفتاح');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'اكتب كلمة: تم' }] }], generationConfig: { maxOutputTokens: 8, temperature: 0 } }),
      signal: ctrl.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    throw new GeminiError(err && err.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK', 'تعذّر الاتصال');
  }
  clearTimeout(timer);
  let data = null;
  try { data = await res.json(); } catch (_) {}
  if (!res.ok) {
    const msg = data?.error?.message || `HTTP ${res.status}`;
    const code = res.status === 400 || res.status === 403 ? 'BAD_KEY' : res.status === 404 ? 'BAD_MODEL' : res.status === 429 ? 'QUOTA' : 'HTTP';
    throw new GeminiError(code, msg, { status: res.status });
  }
  return { ok: true, text: (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('').trim() };
}

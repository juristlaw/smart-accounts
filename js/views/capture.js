// js/views/capture.js — قراءة فاتورة من صورة/PDF بالذكاء الاصطناعي ثم تمريرها للمراجعة
import * as db from '../db.js';
import { icon, esc, toast, openSheet, setFieldError } from '../ui.js';
import { moneyHTML, count, qtyText, todayISO, fmtDate, parseAmount, parseQty, parsePct } from '../format.js';
import { go } from '../nav.js';
import { extractInvoice, errorMessage, DEFAULT_MODEL } from '../gemini.js';
import { nameKey } from '../audit-engine.js';

function shrinkForAi(file, maxSide = 1600, quality = 0.82) {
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
      canvas.toBlob((blob) => { URL.revokeObjectURL(url); if (blob) resolve(blob); else reject(new Error('toBlob')); }, 'image/jpeg', quality);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('image')); };
    img.src = url;
  });
}

function matchSupplier(suppliers, name) {
  if (!name) return null;
  const k = nameKey(name);
  if (!k) return null;
  const exact = suppliers.find((s) => nameKey(s.name) === k);
  if (exact) return exact;
  return suppliers.find((s) => nameKey(s.name).includes(k) || k.includes(nameKey(s.name))) || null;
}

export async function openCaptureSheet() {
  const [suppliers, apiKey, settings] = await Promise.all([
    db.listSuppliers({ status: 'active' }),
    db.getSecret('gemini-key'),
    db.getSettings(),
  ]);
  const model = settings.geminiModel || DEFAULT_MODEL;
  let picked = null;
  let extracted = null;
  let busy = false;
  let errText = '';

  const dlg = openSheet(`
    <div class="sheet__head"><div class="sheet__title">قراءة فاتورة من صورة</div>
      <button class="iconbtn" style="background:#eef2f6;color:#334155" data-act="close">${icon('close')}</button></div>
    <div class="sheet__body" id="cap-body"></div>
    <div class="sheet__foot" id="cap-foot"></div>`, {
    onMount(d) {
      d.querySelector('[data-act=close]').onclick = () => d.close();
      paint(d);
    },
  });

  function paint(root) {
    const host = root || dlg;
    const body = host.querySelector('#cap-body');
    const foot = host.querySelector('#cap-foot');

    if (!apiKey) {
      body.innerHTML = `
        <div class="alert alert--warn">${icon('alert')}<div>قراءة الفواتير محتاجة مفتاح جوجل مجاني. المفتاح بيتحفظ على جهازك بس.</div></div>
        <p style="font-size:13px;color:var(--ink-2);line-height:1.7">افتح <strong>الإعدادات ← قراءة الفواتير بالذكاء الاصطناعي</strong> والصق المفتاح، وبعدها ارجع هنا. الإدخال اليدوي شغال عادي في أي وقت.</p>`;
      foot.innerHTML = `<button class="btn btn--ghost" data-act="close">تمام</button><button class="btn btn--primary" data-act="settings">الإعدادات</button>`;
      foot.querySelector('[data-act=close]').onclick = () => dlg.close();
      foot.querySelector('[data-act=settings]').onclick = () => { dlg.close(); go('/settings'); };
      return;
    }

    if (!picked) {
      body.innerHTML = `
        <div class="alert alert--danger">${icon('alert')}<div><strong>قبل ما ترفع أي صورة اقرأ ده:</strong> الصورة بتتبعت لخدمة جوجل على الإنترنت — <strong>القراءة مش بتحصل على الموبايل</strong>. في الطبقة المجانية، جوجل ممكن تستخدم البيانات لتحسين خدماتها وممكن تراجعها بشريًا. الأفضل متبعتش فواتير فيها بيانات حساسة (أرقام حسابات، أسعار سرية، بيانات عملاء).</div></div>
        <p style="font-size:13px;color:var(--ink-2);line-height:1.7;margin-bottom:10px">الأسهل والأضمن إنك تسجّل الفاتورة يدوي — مفيش أي حاجة بتطلع من جهازك.</p>
        <button class="btn btn--primary btn--block" data-act="manual">${icon('edit')} إدخال يدوي (الأسهل)</button>
        <div class="actions" style="grid-template-columns:1fr;margin:10px 0 0">
          <button class="btn btn--ghost" data-act="camera">${icon('camera')} تصوير الفاتورة وقراءتها بجوجل</button>
          <button class="btn btn--ghost" data-act="file">${icon('file')} صورة أو PDF من الجهاز</button>
        </div>
        <input type="file" accept="image/*" capture="environment" id="cap-cam" hidden>
        <input type="file" accept="image/*,application/pdf" id="cap-file" hidden>
        ${errText ? `<div class="alert alert--danger" style="margin-top:12px">${icon('alert')}<div>${esc(errText)}</div></div>` : ''}`;
      const cam = body.querySelector('#cap-cam');
      const file = body.querySelector('#cap-file');
      body.querySelector('[data-act=manual]').onclick = () => { dlg.close(); go('/invoice/new'); };
      body.querySelector('[data-act=camera]').onclick = () => cam.click();
      body.querySelector('[data-act=file]').onclick = () => file.click();
      const onPick = async (input) => {
        const f = input.files && input.files[0];
        if (!f) return;
        busy = true; errText = ''; paint();
        try {
          const isPdf = f.type === 'application/pdf';
          const blob = isPdf ? f : await shrinkForAi(f);
          const preview = isPdf ? null : await new Promise((res) => {
            const fr = new FileReader();
            fr.onload = () => res(String(fr.result));
            fr.readAsDataURL(blob);
          });
          picked = { blob, mime: isPdf ? 'application/pdf' : 'image/jpeg', name: f.name || (isPdf ? 'invoice.pdf' : 'invoice.jpg'), preview, isPdf };
        } catch (e) {
          errText = 'تعذّر قراءة الملف. جرّب صورة تانية.';
        }
        busy = false;
        paint();
      };
      cam.onchange = () => onPick(cam);
      file.onchange = () => onPick(file);
      foot.innerHTML = '';
      return;
    }

    if (!extracted) {
      body.innerHTML = `
        ${picked.isPdf
          ? `<div class="alert alert--info">${icon('file')}<div>ملف PDF: ${esc(picked.name)}</div></div>`
          : `<img src="${picked.preview}" alt="الفاتورة" class="receipt-full" style="max-height:260px;object-fit:contain;margin-bottom:10px">`}
        ${busy ? `<div class="alert alert--info">${icon('clock')}<div>بقرأ الفاتورة… ممكن تاخد ثواني.</div></div>` : ''}
        ${errText ? `<div class="alert alert--danger">${icon('alert')}<div>${esc(errText)}</div></div>` : ''}
        <p class="field__hint">القراءة بتحصل على سيرفرات جوجل. <strong>لسه مبعتناش حاجة</strong> — الصورة مش هتتبعت غير لما تدوس «ابعت واقرأ».</p>`;
      foot.innerHTML = busy
        ? '<button class="btn btn--ghost" disabled>لحظة…</button>'
        : `<button class="btn btn--ghost" data-act="reset">تغيير الصورة</button>
           <button class="btn btn--primary" data-act="read">${icon('spark')} ابعت واقرأ</button>`;
      if (!busy) {
        foot.querySelector('[data-act=reset]').onclick = () => { picked = null; extracted = null; errText = ''; paint(); };
        foot.querySelector('[data-act=read]').onclick = async () => {
          busy = true; errText = ''; paint();
          try {
            const { normalized } = await extractInvoice({ blob: picked.blob, mime: picked.mime, apiKey, model, parseAmount, parseQty, parsePct });
            if (!normalized.items.length && normalized.printedTotal == null) {
              errText = 'قرأت الصورة بس مفيش بنود واضحة. جرّب صورة أوضح أو أدخل يدوي.';
            } else {
              extracted = normalized;
            }
          } catch (err) {
            errText = errorMessage(err, model);
          }
          busy = false;
          paint();
        };
      }
      return;
    }

    const guessed = matchSupplier(suppliers, extracted.supplierName);
    const itemRows = extracted.items.slice(0, 6).map((it) => `
      <div class="tx" style="padding:8px 10px">
        <div class="tx__body"><div class="tx__title">${esc(it.name || 'صنف بدون اسم')}</div>
          <div class="tx__meta">${it.qty != null ? esc(qtyText(it.qty)) : '؟'} × ${it.unitPrice != null ? moneyHTML(it.unitPrice) : '؟'}</div></div>
        <div class="tx__amount">${it.total != null ? moneyHTML(it.total) : '—'}</div>
      </div>`).join('');
    body.innerHTML = `
      <div class="alert alert--info">${icon('spark')}<div>دي قراءة مبدئية من الصورة — مش هتتسجل غير بعد ما تراجعها في شاشة المراجعة، ومحرك التدقيق هيحاسب كل رقم.</div></div>
      ${extracted.confidence != null ? `<p class="field__hint">درجة وضوح القراءة: ${Math.round(extracted.confidence * 100)}%</p>` : ''}
      <div class="field">
        <label class="field__label">المورد <span class="req">*</span></label>
        <select class="input" id="cap-supplier">
          <option value="">— اختر المورد —</option>
          ${suppliers.map((s) => `<option value="${s.id}" ${guessed && guessed.id === s.id ? 'selected' : ''}>${esc(s.name)} — ${esc(s.code)}</option>`).join('')}
        </select>
        ${extracted.supplierName ? `<div class="field__hint">الاسم المقروء على الفاتورة: ${esc(extracted.supplierName)}${guessed ? ' — طابقناه' : ' — مش لاقيينه في موردينك، اختار الصح'}</div>` : ''}
        <div class="field__error" data-error-for="sup" hidden></div>
      </div>
      <dl class="dl" style="margin-bottom:10px">
        <dt>رقم الفاتورة</dt><dd>${esc(extracted.invoiceNumber || '—')}</dd>
        <dt>التاريخ</dt><dd>${esc(extracted.date ? fmtDate(extracted.date) : '—')}</dd>
        <dt>الإجمالي المكتوب</dt><dd>${extracted.printedTotal != null ? moneyHTML(extracted.printedTotal) : '—'}</dd>
        <dt>عدد البنود</dt><dd>${count(extracted.items.length)}</dd>
      </dl>
      <div class="rows">${itemRows || '<div class="empty" style="padding:14px"><p style="margin:0">مفيش بنود مقروءة</p></div>'}</div>`;
    foot.innerHTML = `<button class="btn btn--ghost" data-act="back">رجوع</button>
      <button class="btn btn--primary" data-act="go">${icon('shield')} للمراجعة</button>`;
    foot.querySelector('[data-act=back]').onclick = () => { extracted = null; paint(); };
    foot.querySelector('[data-act=go]').onclick = async () => {
      const sel = body.querySelector('#cap-supplier');
      setFieldError(body, 'sup', '');
      if (!sel.value) { setFieldError(body, 'sup', 'اختار المورد عشان نكمل'); return; }
      const btn = foot.querySelector('[data-act=go]');
      btn.disabled = true;
      try {
        const inv = await db.createInvoice({
          supplierId: sel.value,
          number: extracted.invoiceNumber,
          date: extracted.date || todayISO(),
          notes: extracted.notes,
          items: extracted.items.map((it) => ({
            name: it.name,
            qty: it.qty || 0,
            unitPrice: it.unitPrice || 0,
            total: it.totalEntered ? it.total : undefined,
            totalEntered: it.totalEntered,
          })),
          discountType: extracted.discountType,
          discountValue: extracted.discountValue,
          taxType: extracted.taxType,
          taxValue: extracted.taxValue,
          printedTotal: extracted.printedTotal,
        });
        await db.attachInvoiceImage(inv.id, { blob: picked.blob, mime: picked.mime, name: picked.name });
        dlg.close();
        toast('تمت القراءة — راجع الأرقام قبل الاعتماد', 'ok');
        go(`/invoice/${inv.id}/review`);
      } catch (err) {
        btn.disabled = false;
        setFieldError(body, 'sup', err.message || 'تعذّر الحفظ');
      }
    };
  }
}

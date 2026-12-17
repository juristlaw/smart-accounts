// js/views/settings.js — الإعدادات والأمان والنسخ الاحتياطي
import * as db from '../db.js';
import * as auth from '../auth.js';
import { icon, esc, toast, openSheet, confirmSheet, setFieldError } from '../ui.js';
import { fmtDateTime, todayISO } from '../format.js';
import { testGemini, errorMessage, DEFAULT_MODEL } from '../gemini.js';
import { appState, refresh, go } from '../nav.js';

export const APP_VERSION = '1.0.0 — المرحلة 1';

function download(name, text) {
  const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1500);
}

export async function renderSettings() {
  const settings = await db.getSettings();
  const gemKey = await db.getSecret('gemini-key');
  const gemLast4 = gemKey ? String(gemKey).slice(-4) : '';
  const snapshots = await db.listSnapshots();
  const authRec = await auth.getAuthRecord();
  let storageText = '—';
  try {
    if (navigator.storage && navigator.storage.estimate) {
      const est = await navigator.storage.estimate();
      storageText = `${(est.usage / 1024 / 1024).toFixed(2)} م.ب مستخدمة`;
    }
  } catch (_) {}

  const html = `
    <div class="card">
      <div class="card__head"><div class="card__title">بيانات النشاط</div></div>
      <div class="field">
        <label class="field__label" for="s-business">اسم النشاط / المتجر</label>
        <input class="input" id="s-business" value="${esc(settings.businessName)}">
      </div>
      <div class="field">
        <label class="field__label" for="s-owner">اسم صاحب الحساب</label>
        <input class="input" id="s-owner" value="${esc(settings.ownerName || '')}" placeholder="اختياري">
      </div>
      <button class="btn btn--primary btn--block" data-act="save-business">حفظ</button>
    </div>

    <div class="card">
      <div class="card__head"><div class="card__title">${icon('spark')} قراءة الفواتير بالذكاء الاصطناعي</div>
        <span class="chip ${gemKey ? 'chip--ok' : 'chip--muted'}">${gemKey ? 'المفتاح محفوظ' : 'مفيش مفتاح'}</span></div>
      <p style="font-size:13px;color:var(--muted);margin-bottom:12px">بتستخدم الطبقة المجانية من جوجل (Gemini). المفتاح بيتخزن على جهازك بس، وبيتبعت لجوجل مع صورة الفاتورة وقت القراءة. مش بيظهر في النسخة الاحتياطية ولا في سجل التدقيق.</p>
      <div class="field">
        <label class="field__label">مفتاح جوجل (Gemini API key)</label>
        <input class="input" type="password" id="gem-key" placeholder="${gemKey ? 'محفوظ ينتهي بـ ' + esc(gemLast4) : 'AIza...'}" autocomplete="off">
        <div class="field__hint">من aistudio.google.com ← Get API key ← Create API key. مفيش بطاقة ولا دفع.</div>
        <div class="field__error" data-error-for="gem" hidden></div>
      </div>
      <div class="field">
        <label class="field__label">الطراز</label>
        <input class="input" id="gem-model" value="${esc(settings.geminiModel || DEFAULT_MODEL)}" autocomplete="off">
        <div class="field__hint">الافتراضي ${esc(DEFAULT_MODEL)} — رخيص وسريع وبيقرا صور وملفات PDF.</div>
      </div>
      <div class="actions" style="margin:0">
        <button class="btn btn--primary" data-act="save-key">حفظ</button>
        <button class="btn btn--ghost" data-act="test-key">اختبار الاتصال</button>
        ${gemKey ? '<button class="btn btn--danger" data-act="del-key">حذف المفتاح</button>' : ''}
      </div>
      <div id="gem-status" class="field__hint" style="margin-top:8px"></div>
    </div>

    <div class="card">
      <div class="card__head"><div class="card__title">${icon('lock')} الأمان</div></div>
      <div class="row" style="border:0;padding:0 0 12px">
        <div class="row__main">
          <div class="row__title">طلب كلمة السر عند الفتح</div>
          <div class="row__meta">لو مقفولة، التطبيق يفتح على طول</div>
        </div>
        <button class="btn btn--sm ${settings.lockOnOpen ? 'btn--primary' : 'btn--ghost'}" data-act="toggle-lock">${settings.lockOnOpen ? 'مفعّل' : 'مقفول'}</button>
      </div>
      <div class="row" style="border:0;padding:0 0 12px">
        <div class="row__main">
          <div class="row__title">المستخدم</div>
          <div class="row__meta">${esc(authRec ? authRec.username : '—')} · آخر دخول ${esc(authRec && authRec.lastLoginAt ? fmtDateTime(authRec.lastLoginAt) : '—')}</div>
        </div>
      </div>
      <div class="actions" style="margin:0">
        <button class="btn btn--ghost" data-act="change-pass">${icon('lock')} تغيير كلمة السر</button>
        <button class="btn btn--ghost" data-act="lock-now">${icon('close')} قفل التطبيق الآن</button>
      </div>
    </div>

    <div class="card">
      <div class="card__head"><div class="card__title">${icon('download')} النسخ الاحتياطي</div></div>
      <p style="font-size:13px;color:var(--muted);margin-bottom:12px">البيانات محفوظة على جهازك. خُد نسخة احتياطية بانتظام، وخصوصًا قبل أي تحديث أو تغيير موبايل.</p>
      <div class="actions" style="margin:0 0 12px">
        <button class="btn btn--primary" data-act="export">${icon('download')} تصدير نسخة</button>
        <button class="btn btn--ghost" data-act="import">${icon('upload')} استيراد نسخة</button>
      </div>
      <input type="file" id="import-file" accept="application/json,.json" hidden>
      <div class="card__head" style="margin-top:6px"><div class="card__title" style="font-size:13px">نسخ أمان داخلية (تلقائية)</div></div>
      ${snapshots.length ? `<div class="rows" style="box-shadow:none">
        ${snapshots.map((s) => `
          <div class="row" style="cursor:default">
            <div class="avatar avatar--alt">${icon('history')}</div>
            <div class="row__main">
              <div class="row__title">${esc(s.reason || 'تلقائي')}</div>
              <div class="row__meta"><span>${esc(fmtDateTime(s.ts))}</span>${s.counts ? `<span>${esc(String(s.counts.suppliers))} مورد · ${esc(String(s.counts.transactions))} حركة</span>` : ''}</div>
            </div>
            <button class="btn btn--sm btn--ghost" data-restore="${s.id}">استرجاع</button>
          </div>`).join('')}
      </div>` : `<p style="font-size:13px;color:var(--muted)">تُنشأ نسخة داخلية تلقائيًا مرة كل يوم عند فتح التطبيق.</p>`}
    </div>

    <div class="card">
      <div class="card__head"><div class="card__title">${icon('history')} سجل التدقيق</div></div>
      <p style="font-size:13px;color:var(--muted);margin-bottom:10px">كل إضافة وتعديل واعتماد وإلغاء في التطبيق مسجَّل بتاريخه وقيمه.</p>
      <button class="btn btn--ghost btn--block" data-act="audit">${icon('history')} فتح سجل التدقيق</button>
    </div>

    <div class="card">
      <div class="card__head"><div class="card__title">${icon('gear')} عن التطبيق</div></div>
      <dl class="dl">
        <dt>الإصدار</dt><dd>${esc(APP_VERSION)}</dd>
        <dt>التخزين</dt><dd>${esc(storageText)}</dd>
        <dt>العملة</dt><dd>الجنيه المصري (ج.م)</dd>
        <dt>قاعدة البيانات</dt><dd>IndexedDB على الجهاز</dd>
      </dl>
      <div class="alert alert--info" style="margin-top:12px">${icon('shield')}<div>كلمة السر تمنع فتح التطبيق على الجهاز، لكنها لا تشفّر قاعدة البيانات. سجّل كلمة السر في مكان آمن — لو ضاعت، الحل هو استرجاع نسخة احتياطية.</div></div>
    </div>
  `;

  return {
    title: 'الإعدادات',
    sub: 'الأمان والنسخ الاحتياطي',
    html,
    mount(root) {
      root.querySelector('[data-act=save-business]').onclick = async () => {
        await db.saveSettings({
          businessName: root.querySelector('#s-business').value.trim() || 'الحسابات الذكية',
          ownerName: root.querySelector('#s-owner').value.trim(),
        });
        toast('تم الحفظ', 'ok');
        refresh();
      };
      root.querySelector('[data-act=toggle-lock]').onclick = async () => {
        const cur = await db.getSettings();
        await db.saveSettings({ lockOnOpen: !cur.lockOnOpen });
        toast(!cur.lockOnOpen ? 'طلب كلمة السر مفعّل' : 'طلب كلمة السر مقفول', 'ok');
        refresh();
      };
      root.querySelector('[data-act=lock-now]').onclick = () => {
        appState.unlocked = false;
        go('/');
        refresh();
      };
      root.querySelector('[data-act=change-pass]').onclick = () => {
        openSheet(`
          <div class="sheet__head"><div class="sheet__title">تغيير كلمة السر</div></div>
          <div class="sheet__body">
            <div class="field"><label class="field__label">كلمة السر الحالية</label><input class="input" type="password" id="p-cur" autocomplete="current-password"><div class="field__error" data-error-for="cur" hidden></div></div>
            <div class="field"><label class="field__label">كلمة السر الجديدة</label><input class="input" type="password" id="p-new" autocomplete="new-password"><div class="hint field__hint">6 أحرف على الأقل.</div><div class="field__error" data-error-for="new" hidden></div></div>
            <div class="field"><label class="field__label">تأكيد كلمة السر الجديدة</label><input class="input" type="password" id="p-conf" autocomplete="new-password"><div class="field__error" data-error-for="conf" hidden></div></div>
          </div>
          <div class="sheet__foot">
            <button class="btn btn--ghost" data-act="close">إلغاء</button>
            <button class="btn btn--primary" data-act="save">حفظ</button>
          </div>`, {
          onMount(d) {
            d.querySelector('[data-act=close]').onclick = () => d.close();
            d.querySelector('[data-act=save]').onclick = async () => {
              const cur = d.querySelector('#p-cur').value;
              const nw = d.querySelector('#p-new').value;
              const cf = d.querySelector('#p-conf').value;
              ['cur', 'new', 'conf'].forEach((k) => setFieldError(d, k, ''));
              if (nw !== cf) { setFieldError(d, 'conf', 'التأكيد غير مطابق'); return; }
              try {
                await auth.changePassword({ current: cur, next: nw });
                d.close(); toast('تم تغيير كلمة السر', 'ok');
              } catch (err) {
                setFieldError(d, err.code === 'AUTH_BAD_CURRENT' ? 'cur' : 'new', err.message);
              }
            };
          },
        });
      };

      const gemStatus = root.querySelector('#gem-status');
      const keyInput = root.querySelector('#gem-key');
      const modelInput = root.querySelector('#gem-model');
      root.querySelector('[data-act=save-key]').onclick = async () => {
        const typed = keyInput.value.trim();
        const model = modelInput.value.trim() || DEFAULT_MODEL;
        try {
          if (typed) await db.setSecret('gemini-key', typed);
          await db.saveSettings({ geminiModel: model });
          toast(typed ? 'تم حفظ المفتاح على الجهاز' : 'تم حفظ الطراز', 'ok');
          refresh();
        } catch (err) { setFieldError(root, 'gem', err.message || 'تعذّر الحفظ'); }
      };
      root.querySelector('[data-act=test-key]').onclick = async () => {
        const key = keyInput.value.trim() || (await db.getSecret('gemini-key'));
        const model = modelInput.value.trim() || DEFAULT_MODEL;
        setFieldError(root, 'gem', '');
        if (!key) { setFieldError(root, 'gem', 'اكتب المفتاح الأول'); return; }
        gemStatus.textContent = 'بجرّب الاتصال بجوجل…';
        try {
          await testGemini({ apiKey: key, model });
          gemStatus.innerHTML = `<span class="chip chip--ok">${icon('check')} الاتصال شغال والطراز «${esc(model)}» متاح</span>`;
        } catch (err) {
          gemStatus.innerHTML = `<span class="chip chip--danger">${icon('alert')} ${esc(errorMessage(err, model))}</span>`;
        }
      };
      const delKey = root.querySelector('[data-act=del-key]');
      if (delKey) delKey.onclick = async () => {
        const ok = await confirmSheet({ title: 'حذف المفتاح', body: 'هيتحذف من الجهاز. قراءة الفواتير هتتوقف لحد ما تحط مفتاح جديد. باقي التطبيق شغال عادي.', confirmText: 'حذف', danger: true });
        if (!ok) return;
        await db.setSecret('gemini-key', null);
        toast('تم حذف المفتاح', 'ok');
        refresh();
      };

      const auditBtn = root.querySelector('[data-act=audit]');
      if (auditBtn) auditBtn.onclick = () => go('/audit');
      root.querySelector('[data-act=export]').onclick = async () => {
        const data = await db.exportData();
        download(`smart-accounts-backup-${todayISO()}.json`, JSON.stringify(data, null, 2));
        await db.putOne('meta', { key: 'lastExportAt', value: new Date().toISOString() });
        toast('تم تنزيل النسخة الاحتياطية', 'ok');
      };

      const fileInput = root.querySelector('#import-file');
      root.querySelector('[data-act=import]').onclick = () => fileInput.click();
      fileInput.onchange = async () => {
        const file = fileInput.files && fileInput.files[0];
        if (!file) return;
        try {
          const text = await file.text();
          let obj;
          try { obj = JSON.parse(text); } catch (_) { toast('الملف ليس JSON صالحًا', 'err'); return; }
          const problem = db.validateBackup(obj);
          if (problem) { toast(problem, 'err'); return; }
          const ok = await confirmSheet({
            title: 'استيراد نسخة احتياطية',
            body: `سيتم <strong>استبدال</strong> كل البيانات الحالية ببيانات النسخة (${esc(String((obj.data.suppliers || []).length))} مورد، ${esc(String((obj.data.transactions || []).length))} حركة). هتتاخد نسخة أمان داخلية قبل الاستبدال.`,
            confirmText: 'استبدال الآن', danger: true, requireText: 'استبدال',
          });
          if (!ok) return;
          await db.importData(obj);
          toast('تم استيراد النسخة', 'ok');
          refresh();
        } catch (err) {
          toast(err.message || 'تعذّر الاستيراد', 'err');
        } finally {
          fileInput.value = '';
        }
      };

      root.querySelectorAll('[data-restore]').forEach((btn) => {
        btn.onclick = async () => {
          const id = btn.getAttribute('data-restore');
          const snap = await db.readSnapshot(id);
          if (!snap) { toast('النسخة غير موجودة', 'err'); return; }
          const ok = await confirmSheet({
            title: 'استرجاع نسخة داخلية',
            body: `استرجاع بيانات ${esc(fmtDateTime(snap.ts))}؟ البيانات الحالية هتتستبدل، وهتتاخد نسخة أمان قبلها.`,
            confirmText: 'استرجاع', danger: true, requireText: 'استرجاع',
          });
          if (!ok) return;
          await db.importData(snap.payload);
          toast('تم الاسترجاع', 'ok');
          refresh();
        };
      });
    },
  };
}

// js/app.js — الهيكل العام: الدخول، التنقل، الشريط العلوي والسفلي
import * as db from './db.js';
import * as auth from './auth.js';
import { icon, esc, toast, openSheet, confirmSheet, setFieldError } from './ui.js';
import { appState, bindRerender, parseHash, go, refresh } from './nav.js';
import { renderHome } from './views/home.js';
import { renderSuppliers, renderSupplier, openSupplierForm } from './views/suppliers.js';
import { renderCustomers, renderCustomer } from './views/customers.js';
import { renderAudit } from './views/audit.js';
import { renderInvoices, renderInvoiceForm, renderInvoiceReview, renderInvoiceDetail } from './views/invoices.js';
import { renderPayments, renderPaymentForm, renderPaymentDetail, renderStatement } from './views/payments.js';
import { renderReports, renderSupplierReport } from './views/reports.js';
import { renderSettings } from './views/settings.js';

const TABS = [
  { path: '/', label: 'الرئيسية', icon: 'home', match: [''] },
  { path: '/invoices', label: 'الفواتير', icon: 'file', match: ['invoices', 'invoice'] },
  { path: '/payments', label: 'المدفوعات', icon: 'wallet', match: ['payments', 'payment'] },
  { path: '/suppliers', label: 'الموردون', icon: 'truck', match: ['suppliers', 'supplier'] },
  { path: '/customers', label: 'العملاء', icon: 'users', match: ['customers', 'customer'] },
];

const topbar = document.getElementById('topbar');
const view = document.getElementById('view');
const tabbar = document.getElementById('tabbar');

/* ------------------------------ شاشات الدخول ------------------------------ */

async function renderAuth() {
  const setup = !(await auth.isSetup());
  topbar.hidden = true;
  tabbar.hidden = true;
  view.className = 'view view--plain';
  view.style.padding = '0';

  if (setup) {
    view.innerHTML = `
      <div class="auth">
        <div class="auth__logo">${icon('shield')}</div>
        <h1 class="auth__title">الحسابات الذكية</h1>
        <p class="auth__sub">حسابات التجار والموردين — على جهازك</p>
        <div class="auth__card">
          <div class="field">
            <label class="field__label" for="a-user">اسمك</label>
            <input class="input" id="a-user" value="المدير" autocomplete="name">
          </div>
          <div class="field">
            <label class="field__label" for="a-pass">كلمة السر <span class="req">*</span></label>
            <input class="input" type="password" id="a-pass" autocomplete="new-password" placeholder="6 أحرف على الأقل">
            <div class="field__error" data-error-for="pass" hidden></div>
          </div>
          <div class="field">
            <label class="field__label" for="a-conf">تأكيد كلمة السر <span class="req">*</span></label>
            <input class="input" type="password" id="a-conf" autocomplete="new-password">
            <div class="field__error" data-error-for="conf" hidden></div>
          </div>
          <button class="btn btn--primary btn--block" id="a-go" style="margin-top:6px">إنشاء الحساب</button>
        </div>
        <p class="auth__foot">كلمة السر تقفل التطبيق على الجهاز.<br>مش بتشفّر البيانات، فاحفظها في مكان آمن وخُد نسخة احتياطية.</p>
      </div>`;

    const btn = view.querySelector('#a-go');
    btn.onclick = async () => {
      const username = view.querySelector('#a-user').value;
      const pass = view.querySelector('#a-pass').value;
      const conf = view.querySelector('#a-conf').value;
      setFieldError(view, 'pass', '');
      setFieldError(view, 'conf', '');
      if (pass !== conf) { setFieldError(view, 'conf', 'التأكيد غير مطابق'); return; }
      btn.disabled = true;
      try {
        await auth.setupAccount({ username, password: pass });
        await db.saveSettings({ ownerName: username.trim() });
        appState.unlocked = true;
        appState.username = username.trim();
        appState.settings = await db.getSettings();
        await db.maybeSnapshot({ reason: 'أول تشغيل' });
        toast('تم إنشاء الحساب', 'ok');
        go('/');
        render();
      } catch (err) {
        btn.disabled = false;
        setFieldError(view, 'pass', err.message || 'تعذّر إنشاء الحساب');
      }
    };
    return;
  }

  const rec = await auth.getAuthRecord();
  view.innerHTML = `
    <div class="auth">
      <div class="auth__logo">${icon('shield')}</div>
      <h1 class="auth__title">الحسابات الذكية</h1>
      <p class="auth__sub">أهلاً ${esc(rec && rec.username ? rec.username : '')} — اكتب كلمة السر للدخول</p>
      <div class="auth__card">
        <div class="field">
          <label class="field__label" for="a-pass">كلمة السر</label>
          <input class="input" type="password" id="a-pass" autocomplete="current-password">
          <div class="field__error" data-error-for="pass" hidden></div>
        </div>
        <button class="btn btn--primary btn--block" id="a-go">دخول</button>
        <button class="btn btn--ghost btn--block" id="a-forgot" style="margin-top:10px;font-size:13px;min-height:44px">نسيت كلمة السر؟</button>
      </div>
      <p class="auth__foot">البيانات محفوظة على هذا الجهاز فقط.</p>
    </div>`;

  const btn = view.querySelector('#a-go');
  const submit = async () => {
    const pass = view.querySelector('#a-pass').value;
    setFieldError(view, 'pass', '');
    btn.disabled = true;
    const res = await auth.login(pass);
    btn.disabled = false;
    if (!res.ok) { setFieldError(view, 'pass', res.error || 'تعذّر الدخول'); return; }
    appState.unlocked = true;
    appState.username = res.record.username;
    appState.settings = await db.getSettings();
    await db.maybeSnapshot();
    go('/');
    render();
  };
  btn.onclick = submit;
  view.querySelector('#a-pass').addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });

  view.querySelector('#a-forgot').onclick = () => {
    openSheet(`
      <div class="sheet__head"><div class="sheet__title">نسيت كلمة السر</div></div>
      <div class="sheet__body">
        <div class="alert alert--warn">${icon('alert')}<div>كلمة السر محفوظة على الجهاز بصيغة مشفّرة (PBKDF2) ومفيش طريقة لاستخراجها. البيانات نفسها مش مشفّرة بها، لكن من غير كلمة السر التطبيق مش هيفتح.</div></div>
        <p style="font-size:13px;color:var(--ink-2);line-height:1.7">الحل: استرجاع نسخة احتياطية. لكن الاسترجاع محتاج التطبيق مفتوح… فعمليًا الطريق هو إعادة ضبط التطبيق ثم استيراد النسخة الاحتياطية.</p>
        <p style="font-size:13px;color:var(--danger);font-weight:600;margin-top:10px">إعادة الضبط بتمسح كل البيانات الحالية على الجهاز (موردين، حركات، سجل). متعملها غير لو عندك نسخة احتياطية.</p>
      </div>
      <div class="sheet__foot">
        <button class="btn btn--ghost" data-act="close">إغلاق</button>
        <button class="btn btn--danger" data-act="reset">إعادة ضبط التطبيق</button>
      </div>`, {
      onMount(d) {
        d.querySelector('[data-act=close]').onclick = () => d.close();
        d.querySelector('[data-act=reset]').onclick = async () => {
          d.close();
          const ok = await confirmSheet({
            title: 'إعادة ضبط كاملة',
            body: 'هتتمسح <strong>كل</strong> البيانات على هذا الجهاز وترجع الشاشة الأولى. متكملش إلا لو عندك نسخة احتياطية.',
            confirmText: 'مسح كل البيانات', danger: true, requireText: 'مسح',
          });
          if (!ok) return;
          await db.clearAllData();
          appState.unlocked = false;
          toast('تمت إعادة الضبط', 'ok');
          render();
        };
      },
    });
  };
}

/* ------------------------------ الهيكل بعد الدخول ------------------------------ */

function tabbarHTML(seg0) {
  return TABS.map((t) => {
    const active = t.match.includes(seg0);
    return `<button class="tabbar__item ${active ? 'is-active' : ''}" data-path="${t.path}">${icon(t.icon)}<span>${esc(t.label)}</span></button>`;
  }).join('');
}

function topbarHTML(page) {
  const kicker = appState.settings.businessName || 'الحسابات الذكية';
  const actions = (page.actions || []).map((a) => `<button class="iconbtn" data-top="${esc(a.id)}" aria-label="${esc(a.label)}" title="${esc(a.label)}">${icon(a.icon)}</button>`).join('');
  const gear = `<button class="iconbtn" data-top="__settings" aria-label="الإعدادات" title="الإعدادات">${icon('gear')}</button>`;
  const back = page.back ? `<button class="iconbtn" data-back="${esc(page.back)}" aria-label="رجوع">${icon('back')}</button>` : '';
  return `<div class="topbar__row">
    ${back}
    <div class="topbar__titles">
      <div class="topbar__kicker">${esc(kicker)}</div>
      <div class="topbar__title">${esc(page.title || '')}</div>
      ${page.sub ? `<div class="topbar__sub">${esc(page.sub)}</div>` : ''}
    </div>
    ${actions}
    ${gear}
  </div>`;
}

async function render() {
  const { parts, query } = parseHash();

  if (!appState.unlocked) {
    if (appState.settings.lockOnOpen === false && (await auth.isSetup())) {
      appState.unlocked = true;
    } else {
      await renderAuth();
      return;
    }
  }

  appState.settings = await db.getSettings();
  view.style.padding = '';
  view.className = 'view';
  const seg0 = parts[0] || '';

  let page;
  try {
    if (!seg0) page = await renderHome();
    else if (seg0 === 'supplier' && parts[1]) page = await renderSupplier(parts[1]);
    else if (seg0 === 'invoice' && parts[1] === 'new') page = await renderInvoiceForm({ presetSupplier: query.get('supplier') || undefined });
    else if (seg0 === 'invoice' && parts[1] && parts[2] === 'review') page = await renderInvoiceReview(parts[1]);
    else if (seg0 === 'invoice' && parts[1] && parts[2] === 'edit') page = await renderInvoiceForm({ id: parts[1] });
    else if (seg0 === 'invoice' && parts[1]) page = await renderInvoiceDetail(parts[1]);
    else if (seg0 === 'invoices') page = await renderInvoices();
    else if (seg0 === 'payments') page = await renderPayments();
    else if (seg0 === 'payment' && parts[1] === 'new') page = await renderPaymentForm({ presetSupplier: query.get('supplier') || undefined });
    else if (seg0 === 'payment' && parts[1]) page = await renderPaymentDetail(parts[1]);
    else if (seg0 === 'reports') page = await renderReports({ from: query.get('from') || undefined, to: query.get('to') || undefined });
    else if (seg0 === 'report' && parts[1]) page = await renderSupplierReport({ id: parts[1], from: query.get('from') || undefined, to: query.get('to') || undefined });
    else if (seg0 === 'statement' && parts[1]) page = await renderStatement({ id: parts[1], from: query.get('from') || undefined, to: query.get('to') || undefined });
    else if (seg0 === 'suppliers' && parts[1]) page = await renderSupplier(parts[1]);
    else if (seg0 === 'suppliers') page = await renderSuppliers();
    else if (seg0 === 'customer' && parts[1]) page = await renderCustomer(parts[1]);
    else if (seg0 === 'customers' && parts[1]) page = await renderCustomer(parts[1]);
    else if (seg0 === 'customers') page = await renderCustomers();
    else if (seg0 === 'audit') page = await renderAudit();
    else if (seg0 === 'settings') page = await renderSettings();
    else page = {
      title: 'صفحة غير موجودة',
      html: `<div class="card"><div class="empty"><h3>الصفحة غير موجودة</h3><p>ارجع للوحة التحكم.</p><button class="btn btn--primary" data-goto="/">الرئيسية</button></div></div>`,
      mount(root) { root.querySelectorAll('[data-goto]').forEach((el) => el.addEventListener('click', () => go(el.getAttribute('data-goto')))); },
    };
  } catch (err) {
    console.error(err);
    page = {
      title: 'خطأ',
      html: `<div class="alert alert--danger">${icon('alert')}<div>${esc(err.message || 'حدث خطأ غير متوقع')}</div></div><button class="btn btn--primary" data-goto="/">رجوع</button>`,
      mount(root) { root.querySelectorAll('[data-goto]').forEach((el) => el.addEventListener('click', () => go(el.getAttribute('data-goto')))); },
    };
  }

  topbar.innerHTML = topbarHTML(page);
  topbar.hidden = false;
  view.className = 'view' + (page.withBar ? ' view--with-bar' : '');
  view.innerHTML = page.html;
  tabbar.innerHTML = tabbarHTML(seg0);
  tabbar.hidden = false;

  const backBtn = topbar.querySelector('[data-back]');
  if (backBtn) backBtn.onclick = () => go(backBtn.getAttribute('data-back'));
  topbar.querySelectorAll('[data-top]').forEach((b) => {
    b.onclick = () => {
      const id = b.getAttribute('data-top');
      if (id === '__settings') { go('/settings'); return; }
      if (page.onAction) page.onAction(id);
    };
  });
  tabbar.querySelectorAll('[data-path]').forEach((b) => {
    b.onclick = () => go(b.getAttribute('data-path'));
  });

  if (page.mount) page.mount(view);
  syncTabbarHeight();

  if (seg0 === 'suppliers' && query.get('new') === '1') {
    history.replaceState(null, '', '#/suppliers');
    openSupplierForm();
  }
  window.scrollTo(0, 0);
}

/* ------------------------------ التشغيل ------------------------------ */

bindRerender(render);
window.addEventListener('hashchange', render);
window.addEventListener('resize', () => syncTabbarHeight());

/** ارتفاع شريط التنقل يُمرَّر للـCSS عشان الأشرطة الثابتة تقف فوقه بالظبط */
function syncTabbarHeight() {
  const tb = document.getElementById('tabbar');
  const h = tb && !tb.hidden ? Math.round(tb.getBoundingClientRect().height) : 0;
  document.documentElement.style.setProperty('--tabbar-h', `${h}px`);
}

async function boot() {
  try {
    await db.openDB();
  } catch (err) {
    view.innerHTML = `<div class="alert alert--danger" style="margin:20px">تعذّر فتح قاعدة البيانات: ${esc(err.message || '')}</div>`;
    return;
  }
  appState.settings = await db.getSettings();
  if (!location.hash) history.replaceState(null, '', '#/');
  render();
}

if ('serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname))) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}

boot();

// للتشخيص من الاختبار الآلي
window.__app = { db, auth, appState, refresh };

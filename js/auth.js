// js/auth.js — قفل التطبيق بكلمة سر محلية (PBKDF2-SHA256 داخل المتصفح)
// ملاحظة صريحة: كلمة السر تمنع فتح التطبيق، لكنها لا تشفّر قاعدة البيانات نفسها.

import { getOne, putOne, AppError } from './db.js';

const ITERATIONS = 210000;
const RECORD_ID = 'main';

function b64(bytes) {
  let s = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) s += String.fromCharCode(arr[i]);
  return btoa(s);
}

function fromB64(str) {
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function derive(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, key, 256);
  return new Uint8Array(bits);
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function getAuthRecord() {
  return getOne('auth', RECORD_ID);
}

export async function isSetup() {
  return Boolean(await getAuthRecord());
}

export function passwordProblem(password) {
  const p = String(password || '');
  if (p.length < 6) return 'كلمة السر لازم 6 أحرف على الأقل';
  if (/^\d+$/.test(p) && p.length < 8) return 'لو أرقام بس، خليها 8 أرقام على الأقل';
  return null;
}

export async function setupAccount({ username, password }) {
  if (await isSetup()) throw new AppError('AUTH_EXISTS', 'الحساب موجود بالفعل');
  const problem = passwordProblem(password);
  if (problem) throw new AppError('AUTH_WEAK', problem);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(password, salt, ITERATIONS);
  const rec = {
    id: RECORD_ID,
    username: String(username || 'المدير').trim() || 'المدير',
    algo: 'PBKDF2-SHA256',
    iterations: ITERATIONS,
    salt: b64(salt),
    hash: b64(hash),
    createdAt: new Date().toISOString(),
    lastLoginAt: null,
    failed: 0,
    lockedUntil: null,
  };
  await putOne('auth', rec);
  return rec;
}

/** يحاول الدخول. يرجع {ok:true, record} أو {ok:false, error, waitSeconds} */
export async function login(password) {
  const rec = await getAuthRecord();
  if (!rec) return { ok: false, error: 'لا يوجد حساب على هذا الجهاز. أعد ضبط التطبيق.' };
  const now = Date.now();
  if (rec.lockedUntil && new Date(rec.lockedUntil).getTime() > now) {
    const wait = Math.ceil((new Date(rec.lockedUntil).getTime() - now) / 1000);
    return { ok: false, error: `محاولات كثيرة. جرّب بعد ${wait} ثانية`, waitSeconds: wait };
  }
  const hash = await derive(password, fromB64(rec.salt), rec.iterations || ITERATIONS);
  const ok = safeEqual(hash, fromB64(rec.hash));
  if (!ok) {
    const failed = (rec.failed || 0) + 1;
    const lockMinutes = failed >= 10 ? 5 : failed >= 5 ? 1 : 0;
    const next = { ...rec, failed, lockedUntil: lockMinutes ? new Date(now + lockMinutes * 60000).toISOString() : null };
    await putOne('auth', next);
    return { ok: false, error: failed >= 5 ? `كلمة السر غلط (${failed} محاولات). محاولة أخرى بعد دقيقة` : 'كلمة السر غير صحيحة' };
  }
  const next = { ...rec, failed: 0, lockedUntil: null, lastLoginAt: new Date().toISOString() };
  await putOne('auth', next);
  try {
    await putOne('audit', {
      id: crypto.randomUUID(),
      ts: new Date().toISOString(),
      action: 'login', entity: 'auth', entityId: 'main',
      before: null, after: null,
      note: `دخول إلى التطبيق: ${next.username}`,
    });
  } catch (_) {}
  return { ok: true, record: next };
}

export async function changePassword({ current, next: nextPassword }) {
  const check = await login(current);
  if (!check.ok) throw new AppError('AUTH_BAD_CURRENT', check.error || 'كلمة السر الحالية غير صحيحة');
  const problem = passwordProblem(nextPassword);
  if (problem) throw new AppError('AUTH_WEAK', problem);
  const rec = await getAuthRecord();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(nextPassword, salt, ITERATIONS);
  const updated = {
    ...rec,
    salt: b64(salt), hash: b64(hash), iterations: ITERATIONS,
    updatedAt: new Date().toISOString(), failed: 0, lockedUntil: null,
  };
  await putOne('auth', updated);
  return updated;
}

export async function setUsername(username) {
  const rec = await getAuthRecord();
  if (!rec) throw new AppError('AUTH_NONE', 'لا يوجد حساب');
  const name = String(username || '').trim();
  if (!name) throw new AppError('AUTH_NAME', 'الاسم مطلوب');
  await putOne('auth', { ...rec, username: name, updatedAt: new Date().toISOString() });
}

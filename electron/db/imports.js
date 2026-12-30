// الاستيراد: الآيبان من ملف التشفير (CSV). نفس قواعد المطابقة في البرنامج السابق حرفياً
const Dm = require('./domain');
let L;
const lib = () => (L = L || Dm.lib());
// رمز المصرف = أول 6 أحرف (4 للمصرف + IQ للدولة)؛ الحرفان 7-8 رمز الموقع ويختلفان بين الملفات (RAFBIQBA / RAFBIQB1)، وآخر 3 رقم الفرع
const IQB = Object.fromEntries(Object.entries(require('./iq_banks')).map(([k, v]) => [k.slice(0, 6), v]));
const K = bic => String(bic).toUpperCase().slice(0, 6);
const BIC_RE = /^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/;

// توحيد الاسم والرقم الوظيفي للمقارنة فقط (الاسم الأصلي لا يتغير)
function rcNorm(s) {
  return String(s == null ? '' : s)
    .replace(/[​-‏‪-‮⁦-⁩﻿ ]/g, ' ')
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 1632)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 1776))
    .replace(/[ً-ٰٟـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/[ىیۍې]/g, 'ي').replace(/[ةۀ]/g, 'ه').replace(/ھ/g, 'ه').replace(/ک/g, 'ك')
    .replace(/[()（）\-_:،,.]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
}
function rcNoKey(n) {
  let x = String(n == null ? '' : n).replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 1632)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 1776)).replace(/\s+/g, '').trim();
  if (/^\d+(\.0+)?$/.test(x)) x = x.replace(/\.0+$/, '').replace(/^0+(?=\d)/, '');
  return x.toLowerCase();
}
const ibanRaw = s => String(s == null ? '' : s).replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x660)).replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x6F0)).replace(/[^A-Za-z0-9]/g, '').toUpperCase();
const tokens = s => rcNorm(s).split(' ').filter(Boolean);
// الاسم الأقصر يجب أن يكون متتالية (بالترتيب) من الأطول وبدايتهما واحدة، مع حدّ أدنى اسمان
function namesCompatible(a, b) {
  let x = tokens(a), y = tokens(b); if (x.length > y.length) [x, y] = [y, x];
  if (x.length < 2 || x[0] !== y[0]) return false;
  let j = 0; for (const w of x) { while (j < y.length && y[j] !== w) j++; if (j >= y.length) return false; j++; }
  return true;
}
function nameScore(a, b) {
  const x = tokens(a), y = tokens(b); if (!x.length || !y.length) return 0;
  const sy = new Set(y); let c = 0; x.forEach(w => { if (sy.has(w)) c++; });
  return c < 2 ? 0 : c / Math.min(x.length, y.length);
}
function parseDelimited(text) {
  text = String(text || '').replace(/^﻿/, '');
  const lines = text.split(/\r?\n/).filter(l => l.trim());
  if (!lines.length) return [];
  const h = lines[0], cnt = d => h.split(d).length, d = ['|', '\t', ';', ','].sort((a, b) => cnt(b) - cnt(a))[0];
  return lines.map(l => { const out = []; let cur = '', q = false; for (let i = 0; i < l.length; i++) { const c = l[i]; if (c === '"') { if (q && l[i + 1] === '"') { cur += '"'; i++; } else q = !q; } else if (c === d && !q) { out.push(cur); cur = ''; } else cur += c; } out.push(cur); return out.map(x => x.trim()); });
}

const domAccs = () => lib().getAll('bank_accounts').filter(a => a.is_domiciliation && a.receiver_bic);
// حساب التوطين المطابق: نفس أول 8 أحرف؛ عند التعدد يُفضَّل BIC كاملاً مطابقاً ثم رقم الفرع ثم الأقدم
function pickAcc(accs, bic) {
  const s = accs.filter(a => K(a.receiver_bic) === K(bic)); if (!s.length) return null;
  return s.find(a => String(a.receiver_bic).toUpperCase() === bic) || s.find(a => bic.length > 8 && String(a.branch_no || '') === bic.slice(8)) || s.sort((a, b) => a.id - b.id)[0];
}
const canImport = () => lib().can('payroll', 'add');

// المعاينة: تصنيف صفوف الملف دون أي حفظ
function ibanPreview({ text }) {
  if (!canImport()) lib().fail('لا تملك صلاحية لهذا الإجراء');
  const rows = parseDelimited(text);
  if (rows.length < 2) lib().fail('لا توجد بيانات في الملف');
  const hd = rows[0].map(x => x.toLowerCase());
  const find = (...res) => hd.findIndex(x => res.some(r => r.test(x)));
  const cName = find(/beneficiary name/, /اسم المستفيد/, /^name$/, /الاسم/), cIban = find(/beneficiary account/, /iban/, /حساب المستفيد/, /الايبان|الآيبان/), cRef = find(/reference/, /الرقم الوظيفي/, /employee.?no/, /المرجع/), cBic = find(/receiver bic/, /swift/, /^bic$/);
  if (cName < 0 || cIban < 0) lib().fail('لم يُعثر على عمودَي اسم المستفيد وحساب المستفيد في الملف');
  const jobs = lib().getAll('employee_job_data'), accs = domAccs();
  const bankName = id => { const a = accs.find(x => x.id === Number(id)); return a ? a.bank_name : ''; };
  const byNo = new Map(jobs.map(j => [rcNoKey(j.employee_no), j]));
  // مصرف التوطين: يُطابَق بأول 6 أحرف من BIC؛ عند التعدد يُفضَّل المطابق كاملاً
  const bankOf = (r, jd) => { const bic = cBic >= 0 ? ibanRaw(r[cBic] || '') : ''; if (!BIC_RE.test(bic)) return {}; const a = pickAcc(accs, bic); return { bic, bkey: K(bic), toName: a ? a.bank_name : (IQB[K(bic)] || K(bic) + ' (مصرف جديد)'), isNew: !a, moved: !a || Number(jd.salary_bank_id) !== a.id, fromName: bankName(jd.salary_bank_id) }; };
  const ok = [], badName = [], none = [], badIban = [], review = [];
  rows.slice(1).forEach(r => {
    const name = r[cName] || '', ib = ibanRaw(r[cIban] || ''); if (!name && !ib) return;
    let no = cRef >= 0 ? String(r[cRef] || '').trim() : ''; no = no.split('-')[0].trim();
    const jd = byNo.get(rcNoKey(no));
    const ibOk = /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(ib);
    if (!jd) {
      const cand = jobs.map(j => ({ j, sc: nameScore(name, j.full_name || '') })).filter(c => c.sc >= 0.6).sort((a, b) => b.sc - a.sc);
      if (ibOk && cand.length && (cand.length === 1 || cand[0].sc > cand[1].sc)) { const j = cand[0].j; const bk = bankOf(r, j); review.push({ no: String(j.employee_no).trim(), csvNo: no, name, prog: j.full_name, iban: ib, ...bk, ibanChanged: (j.iban || '') !== ib, changed: (j.iban || '') !== ib || !!bk.moved, why: 'no' }); return; }
      none.push({ no, name }); return;
    }
    if (!namesCompatible(name, jd.full_name || '')) {
      if (ibOk) { const bk = bankOf(r, jd); review.push({ no: String(jd.employee_no).trim(), csvNo: no, name, prog: jd.full_name, iban: ib, ...bk, ibanChanged: (jd.iban || '') !== ib, changed: (jd.iban || '') !== ib || !!bk.moved, why: 'name' }); }
      badName.push({ no, name, prog: jd.full_name }); return;
    }
    if (!ibOk) { badIban.push({ no, name }); return; }
    const bk = bankOf(r, jd); ok.push({ no: String(jd.employee_no).trim(), name: jd.full_name, iban: ib, ...bk, ibanChanged: (jd.iban || '') !== ib, changed: (jd.iban || '') !== ib || !!bk.moved });
  });
  const all = [...ok, ...review];
  // v: نسخة منطق التوطين (لتنبيه الواجهة إن كانت العملية الرئيسية قديمة)؛ bicCol: اسم العمود الذي قُرئ منه BIC
  return { ok, badName, none, badIban, review, v: 2, bicCol: cBic >= 0 ? rows[0][cBic] : null, bicOk: all.filter(x => x.bic).length };
}

// التطبيق: المطابقات المؤكدة + ما اختاره المستخدم من المطابقات التقريبية (آخر قيمة لكل موظف)
function ibanApply({ items }) {
  if (!canImport()) lib().fail('لا تملك صلاحية لهذا الإجراء');
  const { getAll, putMany, put, log, activeMonth } = lib();
  const m = new Map(); (items || []).forEach(x => { if (x && x.no && /^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(x.iban)) m.set(String(x.no).trim(), { iban: x.iban, bic: BIC_RE.test(String(x.bic || '')) ? String(x.bic) : '' }); });
  const jobs = getAll('employee_job_data'), accs = domAccs(), made = new Map();
  let created = 0, moved = 0;
  // مصرف التوطين غير الموجود يُنشأ مرة واحدة (باسم من القائمة المعروفة أو برمزه) ثم يُنقل إليه الموظفون
  const accFor = bic => {
    const a = pickAcc(accs, bic) || made.get(K(bic)); if (a) return a;
    const n = { bank_name: IQB[K(bic)] || K(bic) + ' (مصرف جديد)', branch_name: '', branch_no: bic.slice(8), customer_name: '', account_name: 'حساب التوطين', account_no: '', details_of_charges: 'SLEV', receiver_bic: bic, is_domiciliation: true };
    put('bank_accounts', n); log('create', 'bank_accounts', n.id, `إنشاء تلقائي من ملف التشفير: ${n.bank_name}`); made.set(K(bic), n); created++; return n;
  };
  return require('./store').tx(() => {
    const upd = [...m.entries()].map(([no, v]) => {
      const jd = jobs.find(j => String(j.employee_no).trim() === no); if (!jd) return null;
      const r = Object.assign({}, jd, { iban: v.iban });
      if (v.bic) { const a = accFor(v.bic); if (Number(jd.salary_bank_id) !== a.id) moved++; r.salary_bank_id = a.id; r.salary_branch_no = v.bic.slice(8); }
      return r;
    }).filter(Boolean);
    if (!upd.length) return { n: 0, created: 0, moved: 0 };
    putMany('employee_job_data', upd);
    const month = activeMonth();
    const pr = getAll('employees').filter(e => e.payroll_month === month && m.has(String(e.employee_no).trim())).map(e => Object.assign({}, e, { iban: m.get(String(e.employee_no).trim()).iban }));
    if (pr.length) putMany('employees', pr);
    log('update', 'employee_job_data', '', `استيراد الآيبان والتوطين من ملف التشفير (CSV): ${upd.length}${created ? ` — مصارف جديدة: ${created}` : ''}${moved ? ` — موظفون نُقلوا/وُطّنوا: ${moved}` : ''}`);
    return { n: upd.length, created, moved };
  });
}

module.exports = { ibanPreview, ibanApply, _t: { rcNorm, rcNoKey, namesCompatible, nameScore, parseDelimited } };

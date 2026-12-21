/* Study Tracker — frontend. Semua data disimpan di Google Sheets lewat Apps Script. */
(function () {
'use strict';

/* ---------- util ---------- */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} }
};
const pad = n => String(n).padStart(2, '0');
const iso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const pd = s => { const p = s.split('-').map(Number); return new Date(p[0], p[1] - 1, p[2]); };
const addDays = (s, n) => { const d = pd(s); d.setDate(d.getDate() + n); return iso(d); };
const diff = (a, b) => Math.round((pd(a) - pd(b)) / 864e5);
const today = () => iso(new Date());
const monday = s => addDays(s, -((pd(s).getDay() + 6) % 7));
const fD = (s, o) => s ? new Intl.DateTimeFormat('id-ID', o || { day: 'numeric', month: 'short', year: 'numeric' }).format(pd(s)) : '–';
const nf = (n, d = 0) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: d }).format(n);
const dur = m => { m = Math.round(m); const h = Math.floor(m / 60), r = m % 60; return h ? (r ? `${h} j ${r} mnt` : `${h} jam`) : `${r} mnt`; };
const hrs = m => nf(m / 60, 1) + ' jam';
const clamp = (v, a = 0, b = 1) => Math.max(a, Math.min(b, v));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

const PROGS = ['HSK', 'FMVA', 'FPAP'];
const PNAME = { HSK: 'HSK', FMVA: 'FMVA', FPAP: 'FPAP' };
const HSK_ACTS = ['Textbook + workbook', 'Flashcard kosakata', 'Listening / shadowing', 'Kalimat sendiri', 'Latihan soal', 'Bacaan', 'Review'];
const HSK_TOPICS = ['Kosakata & flashcard', 'Review mingguan', 'Mock test', 'Bacaan Mandarin Bean', 'Listening'];
const ACT_LABEL = { 'Video + quiz': 'Video + kuis', 'Video only': 'Video materi', 'Excel exercise': 'Latihan Excel', 'Case study': 'Studi kasus', 'Course exam': 'Ujian kursus', 'Final exam review': 'Review ujian akhir', 'Final exam': 'Ujian akhir', 'Retake': 'Ujian ulang' };
const CSTAT = { 'Not started': 'Belum mulai', 'In progress': 'Berjalan', 'Done': 'Selesai', 'Retake': 'Ulang' };
const cstat = s => CSTAT[s] || String(s).replace('Failed', 'Gagal');
const stClass = s => (s === 'Done' || s === 'Selesai' || s === 'Hafal') ? 'done' : (s === 'In progress' || s === 'Proses' || s === 'Review' || s === 'Retake') ? 'prog' : s === 'Lompat' ? 'skip' : /^Failed/.test(s) ? 'fail' : 'todo';

/* ---------- state ---------- */
const S = {
  conn: LS.get('st.conn', null),
  data: LS.get('st.data', null),
  queue: LS.get('st.queue', []),
  view: 'beranda',
  syl: 'HSK',
  open: {},
  hist: { q: '', prog: 'all', period: 'all', status: 'all', from: '', to: '' },
  trend: 'harian', dist: 30, sel: -1,
  quotes: LS.get('st.quotes', null), qoff: { zh: 0, en: 0 },
  qmode: LS.get('st.qmode', { mode: 'mundur', target: '2027-08-29' }),
  busy: 0, m: null, form: null
};

/* ---------- API ---------- */
async function api(action, payload) {
  let res;
  try {
    res = await fetch(S.conn.url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ key: S.conn.key, action }, payload || {})) });
  } catch (e) {
    const er = new Error(navigator.onLine === false ? 'Tidak ada koneksi internet.' : 'Server Apps Script tidak menjawab. Periksa akses deployment (Anyone) dan izin skrip.'); er.network = true; throw er;
  }
  let j;
  try { j = await res.json(); } catch (e) { throw new Error('Jawaban server tidak terbaca. Periksa URL Apps Script (harus berakhiran /exec) dan akses deployment "Siapa saja".'); }
  if (!j.ok) { const er = new Error(j.error || 'Permintaan gagal.'); er.code = j.code; throw er; }
  if (j.data) { S.data = j.data; S.m = null; LS.set('st.data', j.data); }
  return j;
}

function setBusy(on) {
  S.busy += on ? 1 : -1;
  $('#syncbar').hidden = S.busy <= 0;
  $('#btn-refresh').classList.toggle('spin', S.busy > 0);
  chip();
}
function chip() {
  const c = $('#syncchip');
  if (S.queue.length) { c.hidden = false; c.textContent = S.queue.length + ' menunggu koneksi'; c.className = 'chip-sync wait'; }
  else if (S.busy > 0) { c.hidden = false; c.textContent = 'Menyinkronkan…'; c.className = 'chip-sync'; }
  else c.hidden = true;
}

/** Jalankan aksi tulis: tampilkan loading, toast sukses/gagal. */
async function run(action, payload, okMsg) {
  setBusy(true);
  try {
    await api(action, payload);
    if (okMsg) toast(okMsg, 'ok');
    return true;
  } catch (e) {
    toast(e.message, 'err');
    if (e.code === 'STALE') refresh(true);
    return false;
  } finally { setBusy(false); render(); }
}

async function refresh(quiet) {
  if (!S.conn) return;
  setBusy(true);
  try {
    await flushQueue();
    await api('load');
    loadQuotes(!quiet);
    if (!quiet) toast('Data terbaru dimuat dari Google Sheets.', 'ok');
  } catch (e) {
    if (!quiet || !S.data) toast(e.network ? 'Tidak ada koneksi. Menampilkan data terakhir yang tersimpan.' : e.message, 'err');
  } finally { setBusy(false); render(); }
}

async function flushQueue() {
  while (S.queue.length) {
    const q = S.queue[0];
    try { await api('addLog', { entry: q }); }
    catch (e) {
      if (e.network) return;
      toast('Sesi "' + (q.course || q.lesson) + '" ditolak: ' + e.message, 'err');
    }
    S.queue.shift(); LS.set('st.queue', S.queue); S.m = null;
    if (!S.queue.length) toast('Sesi yang tertunda sudah tersimpan ke Google Sheets.', 'ok');
  }
}

/* ---------- toast ---------- */
function toast(msg, type) {
  const t = document.createElement('div');
  t.className = 'toast ' + (type || '');
  t.setAttribute('role', type === 'err' ? 'alert' : 'status');
  t.innerHTML = `<span class="toast-ic">${type === 'err' ? '!' : '✓'}</span><span>${esc(msg)}</span>`;
  $('#toasts').appendChild(t);
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, type === 'err' ? 5200 : 2600);
}

/* ---------- model ---------- */
function model() {
  if (S.m) return S.m;
  const d = S.data, M = {};
  const role = v => ['Core', 'Elective', 'Prep', 'Exam'].includes(v) ? v : '';
  M.courses = d.courses.map(c => Object.assign({}, c, { rF: role(c.fmva), rP: role(c.fpap) }));
  M.byName = new Map(M.courses.map(c => [c.name, c]));
  M.lessons = d.mandarin.lessons;
  const lessonOf = (b, l) => M.lessons.find(x => x.book === b && x.lesson === l);
  const cst = c => !c ? '' : c.status === 'Done' ? 'selesai' : c.status === 'In progress' ? 'berjalan' : 'belum';
  const lst = l => !l ? '' : l.status === 'Selesai' ? 'selesai' : l.status === 'Proses' ? 'berjalan' : 'belum';
  const shareOf = c => (c && c.rF && c.rP) ? { FMVA: .5, FPAP: .5 } : (c && c.rP) ? { FPAP: 1 } : (c && c.rF) ? { FMVA: 1 } : { FMVA: .5, FPAP: .5 };
  M.logs = [];
  d.cfiLogs.forEach(l => {
    const c = M.byName.get(l.course);
    M.logs.push({ id: 'C' + l.row, kind: 'CFI', row: l.row, date: l.date, topic: l.course, minutes: Math.round(l.hours * 60), activity: l.activity, note: l.note, score: l.score, revisit: l.revisit, share: shareOf(c), st: cst(c) });
  });
  d.hskLogs.forEach(l => {
    M.logs.push({ id: 'H' + l.row, kind: 'HSK', row: l.row, date: l.date, book: l.book, lesson: l.lesson, topic: [l.book, l.lesson].filter(Boolean).join(' · '), minutes: l.minutes, activity: l.activity, note: l.note, score: l.score, share: { HSK: 1 }, st: lst(lessonOf(l.book, l.lesson)) });
  });
  S.queue.forEach(q => {
    const cfi = q.program === 'CFI';
    M.logs.push({ id: 'Q' + q.clientId, pending: true, kind: q.program, row: 1e9, date: q.date, topic: cfi ? q.course : [q.book, q.lesson].filter(Boolean).join(' · '), minutes: q.minutes, activity: q.activity, note: q.note, score: q.score === '' ? null : q.score, share: cfi ? shareOf(M.byName.get(q.course)) : { HSK: 1 }, st: '' });
  });
  M.logs = M.logs.filter(l => l.date).sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : b.row - a.row);
  M.mins = (p, from, to) => M.logs.reduce((s, l) => (l.date >= from && l.date <= to) ? s + l.minutes * (p === 'all' ? 1 : (l.share[p] || 0)) : s, 0);
  M.days = new Set(M.logs.map(l => l.date));
  M.prog = {};
  PROGS.forEach(p => M.prog[p] = progInfo(M, p));
  S.m = M;
  return M;
}

function progInfo(M, P) {
  const d = S.data, t = today(), I = { P };
  if (P === 'HSK') {
    const ls = M.lessons.filter(l => /^HSK/i.test(l.book));
    const done = ls.filter(l => l.status === 'Selesai');
    I.title = (d.mandarin.label || 'HSK 3').split('(')[0].trim();
    I.pct = ls.length ? done.length / ls.length : 0;
    I.detail = `${done.length} dari ${ls.length} pelajaran`;
    I.start = d.mandarin.start; I.target = d.mandarin.target;
    I.leftUnits = ls.length - done.length; I.unit = 'pelajaran';
    const recent = done.filter(l => l.done && l.done >= addDays(t, -27)).length;
    I.pace = recent / 4;
    const vocab = d.mandarin.vocab;
    I.extra = vocab.length ? `${vocab.filter(v => v.status === 'Hafal').length} dari ${vocab.length} kosakata hafal` : '';
  } else {
    const k = P === 'FMVA' ? 'rF' : 'rP';
    const isDone = c => c.status === 'Done';
    const core = M.courses.filter(c => c[k] === 'Core'), elec = M.courses.filter(c => c[k] === 'Elective'), exam = M.courses.filter(c => c[k] === 'Exam');
    const cd = core.filter(isDone).length, ed = Math.min(3, elec.filter(isDone).length), xd = exam.filter(isDone).length;
    I.title = P === 'FMVA' ? 'FMVA' : 'FPAP';
    I.pct = (cd + ed + xd) / (core.length + 3 + exam.length || 1);
    I.detail = `Core ${cd}/${core.length} · Elektif ${ed}/3 · Ujian akhir ${xd ? 'lulus' : 'belum'}`;
    I.start = d.cfg.planStart; I.target = (P === 'FMVA' ? d.cfg.fmvaTarget : d.cfg.fpapTarget) || d.cfg.deadline;
    const pick = elec.filter(c => !isDone(c)).sort((a, b) => (a.week || 999) - (b.week || 999) || a.hours - b.hours).slice(0, 3 - ed);
    const left = core.filter(c => !isDone(c)).concat(pick);
    I.leftUnits = left.reduce((s, c) => s + c.hours, 0) * (d.cfg.factor || 1.5) + (xd < exam.length ? 10 : 0);
    I.unit = 'jam';
    I.pace = M.mins(P, addDays(t, -27), t) / 60 / 4;
    I.extra = `${left.length} kursus wajib tersisa`;
  }
  I.daysLeft = I.target ? diff(I.target, t) : null;
  I.tPct = (I.start && I.target && diff(I.target, I.start) > 0) ? clamp(diff(t, I.start) / diff(I.target, I.start)) : null;
  I.need = (I.daysLeft != null && I.leftUnits > 0) ? I.leftUnits / Math.max(I.daysLeft / 7, 1 / 7) : 0;
  I.est = (I.leftUnits > 0 && I.pace > 0) ? addDays(t, Math.ceil(I.leftUnits / I.pace * 7)) : '';
  if (I.pct >= 1 || I.leftUnits <= 0) I.verdict = { c: 'done', t: 'Selesai' };
  else if (I.daysLeft != null && I.daysLeft < 0) I.verdict = { c: 'late', t: 'Target sudah lewat' };
  else if (!I.est) I.verdict = { c: 'none', t: 'Belum ada data kecepatan' };
  else if (I.target && I.est > I.target) I.verdict = { c: 'late', t: `Perkiraan terlambat ${nf(diff(I.est, I.target))} hari` };
  else I.verdict = { c: 'ok', t: 'Kecepatan cukup' };
  return I;
}

function streak(M) {
  let d = today(), n = 0;
  if (!M.days.has(d)) d = addDays(d, -1);
  while (M.days.has(d)) { n++; d = addDays(d, -1); }
  return n;
}

function nextUp(M) {
  const d = S.data, t = today(), out = [];
  const wk = d.mandarin.weeks.find(w => w.start && w.start <= t && addDays(w.start, 6) >= t);
  const hl = M.lessons.find(l => l.status === 'Proses') || M.lessons.find(l => l.status !== 'Selesai');
  if (hl) out.push({ P: 'HSK', title: `${hl.book} · ${hl.lesson}`, sub: wk ? `${wk.week}: ${wk.focus}` : (hl.week ? 'Rencana ' + hl.week : ''), preset: { program: 'HSK', topic: 'L:' + hl.row } });
  ['FMVA', 'FPAP'].forEach(P => {
    const k = P === 'FMVA' ? 'rF' : 'rP';
    const cand = M.courses.filter(c => c[k] && c[k] !== 'Prep' && c.status !== 'Done' && c[k] !== 'Exam');
    const c = cand.find(x => x.status === 'In progress') || cand.filter(x => x.week).sort((a, b) => a.week - b.week)[0] || cand[0];
    if (c) out.push({ P, title: c.name, sub: c.status === 'In progress' ? 'Sedang berjalan' : (c.planStart ? 'Rencana mulai ' + fD(c.planStart, { day: 'numeric', month: 'short' }) : `${nf(c.hours, 1)} jam materi`), preset: { program: P, topic: 'C:' + c.row } });
  });
  return out;
}

/* ---------- komponen kecil ---------- */
const badge = p => `<span class="badge b-${p.toLowerCase()}">${PNAME[p]}</span>`;
const badges = l => Object.keys(l.share).map(badge).join('');
const pill = (s, label) => `<span class="pill s-${stClass(s)}">${esc(label || s)}</span>`;
const empty = (title, text, btn) => `<div class="empty"><div class="empty-mark" aria-hidden="true"><i></i><i></i><i></i></div><h3>${esc(title)}</h3><p>${esc(text)}</p>${btn ? `<button class="btn primary" data-act="add">${esc(btn)}</button>` : ''}</div>`;

function logItem(l) {
  return `<button class="log" data-act="${l.pending ? 'noop' : 'edit'}" data-id="${l.id}">
    <span class="log-main"><span class="log-badges">${badges(l)}</span><span class="log-topic">${esc(l.topic)}</span></span>
    <span class="log-meta">${esc(ACT_LABEL[l.activity] || l.activity || 'Sesi belajar')}${l.score != null ? ` · skor ${nf(l.score)}%` : ''}${l.pending ? ' · <em>menunggu koneksi</em>' : ''}</span>
    ${l.note ? `<span class="log-note">${esc(l.note)}</span>` : ''}
    <span class="log-dur">${dur(l.minutes)}</span></button>`;
}

/* ---------- BERANDA ---------- */
function vBeranda() {
  const M = model(), t = today(), wk = monday(t), mo = t.slice(0, 8) + '01';
  const st = streak(M), w = M.mins('all', wk, t), m = M.mins('all', mo, t);
  const lanes = PROGS.map(p => {
    const I = M.prog[p], pct = Math.round(I.pct * 100);
    const cd = I.daysLeft == null ? 'Target belum diisi' : I.daysLeft >= 0 ? `${nf(I.daysLeft)} hari lagi` : `Lewat ${nf(-I.daysLeft)} hari`;
    return `<article class="lane l-${p.toLowerCase()}" data-act="syl" data-p="${p}">
      <div class="lane-head">${badge(p)}<span class="lane-count">${cd}</span></div>
      <div class="lane-num"><strong>${pct}%</strong><span>${esc(I.detail)}</span></div>
      <div class="track" role="img" aria-label="Progres ${pct} persen${I.tPct != null ? ', waktu terpakai ' + Math.round(I.tPct * 100) + ' persen' : ''}">
        <div class="track-fill" style="width:${Math.max(pct, 1.5)}%"></div>
        ${I.tPct != null ? `<div class="track-now" style="left:${(I.tPct * 100).toFixed(1)}%"></div>` : ''}
      </div>
      <div class="lane-foot"><span class="verdict v-${I.verdict.c}">${esc(I.verdict.t)}</span><span>Target ${fD(I.target)}</span></div>
    </article>`;
  }).join('');
  const nx = nextUp(M).map(n => `<div class="next">
      <div class="next-txt">${badge(n.P)}<strong>${esc(n.title)}</strong>${n.sub ? `<span>${esc(n.sub)}</span>` : ''}</div>
      <button class="btn small" data-act="add" data-preset='${esc(JSON.stringify(n.preset))}' aria-label="Catat sesi ${esc(n.title)}">Catat</button></div>`).join('');
  const recent = M.logs.slice(0, 3);
  return `<div class="home">
    ${heroCard()}
    ${missionCard()}
    ${ccHomeCard()}
    ${quoteZh()}
    <section class="stats">
      <div class="stat"><span class="stat-v">${nf(st)}<small> hari</small></span><span class="stat-l">Beruntun</span></div>
      <div class="stat"><span class="stat-v">${nf(w / 60, 1)}<small> jam</small></span><span class="stat-l">Minggu ini</span></div>
      <div class="stat"><span class="stat-v">${nf(m / 60, 1)}<small> jam</small></span><span class="stat-l">Bulan ini</span></div>
    </section>
    <section class="block">
      <h2>Menuju kelulusan</h2>
      <div class="lanes">${lanes}</div>
      <p class="hint"><span class="hint-now"></span>Garis tegak menandai porsi waktu yang sudah berjalan. Kalau warna belum menyentuh garis, progres tertinggal dari jadwal.</p>
    </section>
    ${habitCard()}
    ${nx ? `<section class="block b-next"><h2>Lanjutkan belajar</h2><div class="card list">${nx}</div></section>` : ''}
    <section class="block ${nx ? 'b-recent' : ''}">
      <div class="block-head"><h2>Sesi terakhir</h2>${M.logs.length > 3 ? '<button class="link" data-act="go" data-view="riwayat">Lihat semua</button>' : ''}</div>
      ${recent.length ? `<div class="card list">${recent.map(logItem).join('')}</div>` : empty('Belum ada sesi tercatat', 'Selesai belajar? Catat sesinya, datanya langsung masuk ke spreadsheet.', 'Catat sesi belajar')}
    </section>
    ${quoteEn()}</div>`;
}

/* ---------- QUOTES ---------- */
/** Daftar quote diunduh sekali lalu disimpan di HP; diperbarui tiap 7 hari, saat sumbernya berganti, atau saat muat ulang manual. */
async function loadQuotes(force) {
  const src = S.data && S.data.quotesSrc;
  if (!src) { if (S.quotes) { S.quotes = null; LS.del('st.quotes'); } return; }
  const q = S.quotes;
  if (!force && q && q.src === src && Date.now() - q.at < 7 * 864e5) return;
  try {
    const r = await api('quotes');
    if (r.quotes) { S.quotes = Object.assign({ at: Date.now() }, r.quotes); LS.set('st.quotes', S.quotes); if (S.view === 'beranda') render(); }
  } catch (e) { /* quotes bukan data penting: pakai simpanan lama bila ada */ }
}
function quoteOf(kind) {
  const list = S.quotes && S.quotes[kind];
  if (!list || !list.length) return null;
  const t = pd(today()), n = list.length, left = qLeft();
  // Mode hitung mundur: quote terakhir jatuh tepat di tanggal target. Mode tahun: 1 Januari = Day 1.
  const base = left != null ? n - left : Math.round((t - new Date(t.getFullYear(), 0, 1)) / 864e5) + 1;
  const day = ((base - 1 + S.qoff[kind]) % n + n) % n + 1;
  return list.find(r => Number(r[0]) === day) || list[day - 1];
}
/** Sisa hari ke tanggal target bila mode hitung mundur aktif; selain itu null. */
function qLeft() { const m = S.qmode; return (m && m.mode === 'mundur' && /^\d{4}-\d{2}-\d{2}$/.test(m.target || '')) ? diff(m.target, today()) : null; }
function qCount() {
  const left = qLeft(); if (left == null) return '';
  const txt = left > 0 ? `${nf(left)} hari lagi` : left === 0 ? 'Hari ini' : `Lewat ${nf(-left)} hari`;
  return `<p class="q-count"><strong>${txt}</strong><span>${left === 0 ? 'tanggal targetmu' : 'target ' + fD(S.qmode.target)}</span></p>`;
}
const QNEXT = k => `<button class="q-next" data-act="q-next" data-k="${k}" aria-label="Tampilkan quote lain"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3h5v5"/><path d="M4 20L21 3"/><path d="M21 16v5h-5"/><path d="M15 15l6 6"/><path d="M4 4l5 5"/></svg></button>`;
function quoteZh() {
  const q = quoteOf('zh'); if (!q) return '';
  return `<figure class="quote q-zh">${QNEXT('zh')}
    <blockquote lang="zh-Hans">${esc(q[2])}</blockquote>
    ${q[3] ? `<p class="q-pinyin">${esc(q[3])}</p>` : ''}
    ${q[4] ? `<p class="q-mean">${esc(q[4])}</p>` : ''}
    <figcaption>${esc(q[5] || '')}</figcaption></figure>`;
}
function quoteEn() {
  const q = quoteOf('en'); if (!q) return '';
  return `<figure class="quote q-en">${QNEXT('en')}
    <blockquote lang="en">${esc(q[2])}</blockquote>
    <figcaption>${esc(q[3] || '')}</figcaption></figure>`;
}

/* ---------- HABIT ---------- */
function habits() { const h = S.data && S.data.habits; return (h && h.list && h.list.length && !h.error) ? h : null; }
const hOn = (h, d, idx) => (h.checks[d] || []).includes(idx);
function hStreak(h, idx) { let d = today(), n = 0; if (!hOn(h, d, idx)) d = addDays(d, -1); while (hOn(h, d, idx)) { n++; d = addDays(d, -1); } return n; }
function hWeek(h, idx) { let n = 0; for (let d = monday(today()); d <= today(); d = addDays(d, 1)) if (hOn(h, d, idx)) n++; return n; }
const hAuto = n => /mandarin|hsk|cfi|fmva|fpap/i.test(n);
const CHECK = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
function habitCard() {
  const h = habits();
  if (!h) return '';
  const t = today(), done = h.list.filter(x => hOn(h, t, x.idx)).length;
  return `<section class="block">
    <div class="block-head"><h2>Habit hari ini <span class="count">${done} dari ${h.list.length}</span></h2><button class="link" data-act="go" data-view="habit">Kalender</button></div>
    <div class="habits">${h.list.map(x => { const on = hOn(h, t, x.idx); return `<button class="habit ${on ? 'on' : ''}" data-act="habit" data-idx="${x.idx}" data-date="${t}" aria-pressed="${on}"><span class="tick">${CHECK}</span><span class="habit-name">${esc(x.name)}</span></button>`; }).join('')}</div>
  </section>`;
}
function vHabit() {
  const h = habits(), t = today();
  if (!h) return empty('Habit Tracker belum tersambung', 'Di spreadsheet, buka menu Study Tracker lalu Sambungkan Habit Tracker.');
  // Bulan yang datanya dimuat: bulan lalu (bila tahunnya sama) dan bulan ini.
  const cur = t.slice(0, 7), months = [];
  if (h.from && h.from.slice(0, 7) < cur) months.push(h.from.slice(0, 7));
  months.push(cur);
  if (!months.includes(S.hmonth)) S.hmonth = cur;
  const ym = S.hmonth, y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
  const nDays = new Date(y, m, 0).getDate();
  const label = s => new Intl.DateTimeFormat('id-ID', { month: 'long', year: 'numeric' }).format(pd(s + '-01'));
  const tabs = months.length > 1 ? `<div class="seg hmonths">${months.map(x => `<button class="${x === ym ? 'on' : ''}" data-act="hmonth" data-v="${x}" aria-pressed="${x === ym}">${label(x)}</button>`).join('')}</div>` : '';
  const cards = h.list.map(x => {
    let done = 0, cells = '';
    for (let d = 1; d <= nDays; d++) {
      const iso = ym + '-' + pad(d), on = hOn(h, iso, x.idx), fut = iso > t;
      if (on) done++;
      cells += `<button class="hcell${on ? ' on' : ''}${iso === t ? ' today' : ''}" ${fut ? 'disabled' : `data-act="habit" data-idx="${x.idx}" data-date="${iso}"`} aria-pressed="${on}" aria-label="${esc(x.name)}, ${d} ${label(ym)}${on ? ', selesai' : ''}">${d}</button>`;
    }
    const w = hWeek(h, x.idx), st = hStreak(h, x.idx);
    const info = [ym === cur ? `Minggu ini ${w}${x.target ? ' dari ' + x.target : ''}` : '', st > 1 && ym === cur ? `beruntun ${nf(st)} hari` : '', hAuto(x.name) ? `otomatis mulai ${h.autoMinutes || 60} mnt` : ''].filter(Boolean).join(' · ');
    return `<section class="hcard">
      <div class="hcard-head"><h3>${esc(x.name)}</h3><span class="hcount"><strong>${done}</strong>/${nDays} hari</span></div>
      ${info ? `<p class="hcard-info">${info}</p>` : ''}
      <div class="hgrid">${cells}</div></section>`;
  }).join('');
  return `<button class="link back" data-act="go" data-view="beranda">‹ Beranda</button>
    <div class="block-head hmonth-head"><h2>Target bulanan · ${label(ym)}</h2></div>
    ${tabs}
    <p class="hist-sum">Ketuk tanggal untuk mencentang atau membatalkan. Kotak bergaris = hari ini.</p>
    <div class="hcards">${cards}</div>`;
}
async function toggleHabit(idx, date) {
  const h = habits(); if (!h) return;
  const x = h.list.find(v => v.idx === idx), arr = h.checks[date] || (h.checks[date] = []), on = !arr.includes(idx);
  const apply = v => {
    const a = S.data.habits.checks[date] || (S.data.habits.checks[date] = []); const i = a.indexOf(idx); if (v && i < 0) a.push(idx); if (!v && i >= 0) a.splice(i, 1);
    $$(`#sheet [data-act="habit"][data-idx="${idx}"][data-date="${date}"]`).forEach(b => { b.classList.toggle('on', v); b.setAttribute('aria-pressed', v); });
  };
  apply(on); render();
  setBusy(true);
  try { await api('setHabit', { date, name: x.name, on }); }
  catch (e) { if (habits()) apply(!on); toast('Habit gagal disimpan: ' + e.message, 'err'); }
  finally { setBusy(false); render(); }
}

/* ---------- RIWAYAT ---------- */
function histFiltered() {
  const M = model(), h = S.hist, t = today();
  let from = '', to = '';
  if (h.period === '7') from = addDays(t, -6);
  else if (h.period === '30') from = addDays(t, -29);
  else if (h.period === 'bulan') from = t.slice(0, 8) + '01';
  else if (h.period === 'custom') { from = h.from; to = h.to; }
  const q = h.q.trim().toLowerCase();
  return M.logs.filter(l =>
    (h.prog === 'all' || l.share[h.prog]) &&
    (!from || l.date >= from) && (!to || l.date <= to) &&
    (h.status === 'all' || l.st === h.status) &&
    (!q || (l.topic + ' ' + l.activity + ' ' + (ACT_LABEL[l.activity] || '') + ' ' + l.note).toLowerCase().includes(q)));
}
function histList() {
  const list = histFiltered(), M = model();
  if (!M.logs.length) return empty('Riwayat masih kosong', 'Sesi yang kamu catat akan muncul di sini, lengkap dengan yang sudah ada di spreadsheet.', 'Catat sesi belajar');
  if (!list.length) return empty('Tidak ada sesi yang cocok', 'Ubah kata kunci atau longgarkan filter.');
  const groups = [];
  list.forEach(l => { const g = groups[groups.length - 1]; if (g && g.date === l.date) g.items.push(l); else groups.push({ date: l.date, items: [l] }); });
  const total = list.reduce((s, l) => s + l.minutes, 0);
  return `<p class="hist-sum">${nf(list.length)} sesi · ${dur(total)}</p>` + groups.map(g =>
    `<h3 class="day">${fD(g.date, { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' })}<span>${dur(g.items.reduce((s, l) => s + l.minutes, 0))}</span></h3><div class="card list">${g.items.map(logItem).join('')}</div>`).join('');
}
function vRiwayat() {
  const h = S.hist;
  const seg = (name, val, opts) => `<div class="seg" role="group">${opts.map(o => `<button class="${val === o[0] ? 'on' : ''}" data-act="hist" data-k="${name}" data-v="${o[0]}">${o[1]}</button>`).join('')}</div>`;
  return `
    <div class="search"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>
      <input id="hist-q" type="search" placeholder="Cari topik, aktivitas, atau catatan" value="${esc(h.q)}" aria-label="Cari sesi"></div>
    ${seg('prog', h.prog, [['all', 'Semua'], ['HSK', 'HSK'], ['FMVA', 'FMVA'], ['FPAP', 'FPAP']])}
    <div class="filters">
      <label>Periode<select id="hist-period">${[['all', 'Semua waktu'], ['7', '7 hari terakhir'], ['30', '30 hari terakhir'], ['bulan', 'Bulan ini'], ['custom', 'Pilih tanggal']].map(o => `<option value="${o[0]}"${h.period === o[0] ? ' selected' : ''}>${o[1]}</option>`).join('')}</select></label>
      <label>Status topik<select id="hist-status">${[['all', 'Semua status'], ['berjalan', 'Sedang berjalan'], ['selesai', 'Selesai'], ['belum', 'Belum mulai']].map(o => `<option value="${o[0]}"${h.status === o[0] ? ' selected' : ''}>${o[1]}</option>`).join('')}</select></label>
    </div>
    ${h.period === 'custom' ? `<div class="filters"><label>Dari<input type="date" id="hist-from" value="${h.from}"></label><label>Sampai<input type="date" id="hist-to" value="${h.to}"></label></div>` : ''}
    <div id="hist-list">${histList()}</div>`;
}

/* ---------- SILABUS ---------- */
function bar(pct, p) { return `<div class="bar"><div class="bar-fill f-${p.toLowerCase()}" style="width:${Math.round(clamp(pct) * 100)}%"></div></div>`; }
function group(key, title, done, total, body, p) {
  const open = S.open[key] !== undefined ? S.open[key] : false;
  return `<div class="grp ${open ? 'open' : ''}">
    <button class="grp-head" data-act="toggle" data-key="${key}" aria-expanded="${open}">
      <span class="grp-title"><strong>${esc(title)}</strong><span>${nf(done)} dari ${nf(total)}</span></span>
      ${bar(total ? done / total : 0, p)}
      <svg class="chev" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 9l6 6 6-6"/></svg>
    </button>${open ? `<div class="grp-body">${body}</div>` : ''}</div>`;
}
function vSilabus() {
  const M = model(), d = S.data, P = S.syl, I = M.prog[P];
  const tabs = `<div class="seg big">${PROGS.map(p => `<button class="${P === p ? 'on t-' + p.toLowerCase() : ''}" data-act="syl" data-p="${p}">${p}</button>`).join('')}</div>`;
  const head = `<div class="card syl-head l-${P.toLowerCase()}">
      <div><strong class="syl-pct">${Math.round(I.pct * 100)}%</strong><span>${esc(I.detail)}</span></div>
      <div class="syl-target"><span>Target</span><strong>${fD(I.target)}</strong><span>${I.daysLeft == null ? '' : I.daysLeft >= 0 ? nf(I.daysLeft) + ' hari lagi' : 'lewat ' + nf(-I.daysLeft) + ' hari'}</span></div>
    </div>`;
  let body = '';
  if (P === 'HSK') {
    const books = [...new Set(M.lessons.map(l => l.book))];
    body = books.map(b => {
      const ls = M.lessons.filter(l => l.book === b);
      if (S.open['b:' + b] === undefined) S.open['b:' + b] = ls.some(l => l.status !== 'Selesai') && !books.slice(0, books.indexOf(b)).some(x => M.lessons.some(l => l.book === x && l.status !== 'Selesai'));
      const rows = ls.map(l => `<button class="row" data-act="status" data-kind="lesson" data-row="${l.row}">
        <span class="row-txt"><strong>${esc(l.lesson)}</strong><span>${esc(l.title || (l.week ? 'Rencana ' + l.week : ''))}${l.done ? ' · selesai ' + fD(l.done, { day: 'numeric', month: 'short' }) : ''}</span></span>${pill(l.status)}</button>`).join('');
      return group('b:' + b, b, ls.filter(l => l.status === 'Selesai').length, ls.length, rows, 'HSK');
    }).join('');
    if (d.mandarin.weeks.length) {
      const t = today();
      const rows = d.mandarin.weeks.map(w => {
        const cur = w.start && w.start <= t && addDays(w.start, 6) >= t;
        return `<button class="row ${cur ? 'cur' : ''}" data-act="status" data-kind="week" data-row="${w.row}">
          <span class="row-txt"><strong>${esc(w.week)}${cur ? ' · minggu ini' : ''}</strong><span>${esc(w.focus)}${w.start ? ' · mulai ' + fD(w.start, { day: 'numeric', month: 'short' }) : ''}</span></span>${pill(w.status)}</button>`;
      }).join('');
      body += group('weeks', 'Planner mingguan', d.mandarin.weeks.filter(w => w.status === 'Selesai' || w.status === 'Lompat').length, d.mandarin.weeks.length, rows, 'HSK');
    }
    if (d.mandarin.vocab.length) {
      const rows = `<p class="grp-note">Ketuk kata untuk mengganti status: Belum → Review → Hafal.</p><div class="vocab">` + d.mandarin.vocab.map(v =>
        `<button class="word s-${stClass(v.status)}" data-act="vocab" data-row="${v.row}" aria-label="${esc(v.hanzi)} ${esc(v.arti)}, status ${esc(v.status)}"><b lang="zh">${esc(v.hanzi)}</b><span>${esc(v.pinyin)}</span><span>${esc(v.arti)}</span><i>${esc(v.status)}</i></button>`).join('') + '</div>';
      body += group('vocab', 'Bank kosakata', d.mandarin.vocab.filter(v => v.status === 'Hafal').length, d.mandarin.vocab.length, rows, 'HSK');
    }
  } else {
    const k = P === 'FMVA' ? 'rF' : 'rP', f = d.cfg.factor || 1.5;
    const logged = {};
    d.cfiLogs.forEach(l => logged[l.course] = (logged[l.course] || 0) + l.hours);
    [['Core', 'Kursus wajib (core)'], ['Elective', 'Elektif (pilih minimal 3)'], ['Exam', 'Ujian akhir'], ['Prep', 'Persiapan (opsional)']].forEach(([r, title]) => {
      const cs = M.courses.filter(c => c[k] === r);
      if (!cs.length) return;
      if (S.open[P + r] === undefined) S.open[P + r] = r === 'Core';
      const rows = cs.map(c => {
        const pr = c.status === 'Done' ? 1 : c.hours ? clamp((logged[c.name] || 0) / (c.hours * f), 0, .95) : 0;
        const other = P === 'FMVA' ? c.rP : c.rF;
        return `<button class="row" data-act="status" data-kind="course" data-row="${c.row}">
          <span class="row-txt"><strong>${esc(c.name)}</strong><span>${c.hours ? nf(c.hours, 1) + ' jam materi' : 'Ujian'}${logged[c.name] ? ' · ' + nf(logged[c.name], 1) + ' jam tercatat' : ''}${c.score != null ? ' · nilai ' + nf(c.score) + '%' : ''}${other ? ' · juga di ' + (P === 'FMVA' ? 'FPAP' : 'FMVA') : ''}</span>${bar(pr, P)}</span>${pill(c.status, cstat(c.status))}</button>`;
      }).join('');
      body += group(P + r, title, cs.filter(c => c.status === 'Done').length, cs.length, rows, P);
    });
  }
  return tabs + head + `<div class="grps">${body}</div>`;
}

/* ---------- WAWASAN ---------- */
function topRound(x, y, w, h, r) {
  r = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}
function trendBuckets() {
  const M = model(), t = today(), out = [];
  if (S.trend === 'harian') {
    for (let i = 13; i >= 0; i--) {
      const d = addDays(t, -i);
      out.push({ x: String(pd(d).getDate()), tip: fD(d, { weekday: 'long', day: 'numeric', month: 'short' }), v: PROGS.map(p => M.mins(p, d, d)) });
    }
  } else {
    const m0 = monday(t);
    for (let i = 7; i >= 0; i--) {
      const a = addDays(m0, -7 * i), b = addDays(a, 6);
      out.push({ x: fD(a, { day: 'numeric', month: 'short' }), tip: `${fD(a, { day: 'numeric', month: 'short' })} – ${fD(b, { day: 'numeric', month: 'short' })}`, v: PROGS.map(p => M.mins(p, a, b)) });
    }
  }
  return out;
}
function trendSVG(B) {
  const W = 340, H = 170, L = 30, T = 10, BT = 22, pw = W - L - 4, ph = H - T - BT;
  const maxMin = Math.max(60, ...B.map(b => b.v[0] + b.v[1] + b.v[2]));
  const step = maxMin <= 120 ? 60 : maxMin <= 240 ? 120 : Math.ceil(maxMin / 3 / 60) * 60;
  const top = Math.ceil(maxMin / step) * step;
  const y = m => T + ph - (m / top) * ph;
  const slot = pw / B.length, bw = Math.min(22, slot - 6);
  let g = '';
  for (let v = 0; v <= top; v += step) g += `<line x1="${L}" x2="${W - 4}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 6}" y="${y(v) + 3.5}" class="tick" text-anchor="end">${nf(v / 60, 1)}</text>`;
  B.forEach((b, i) => {
    const x = L + slot * i + (slot - bw) / 2;
    let acc = 0;
    const segs = b.v.map((m, k) => ({ m, k })).filter(s => s.m > 0);
    segs.forEach((s, j) => {
      const y1 = y(acc + s.m), h = Math.max(1.5, y(acc) - y1 - (j < segs.length - 1 ? 2 : 0));
      const yy = y(acc) - h;
      g += j === segs.length - 1 ? `<path d="${topRound(x, yy, bw, h, 4)}" class="f-${PROGS[s.k].toLowerCase()} ${S.sel >= 0 && S.sel !== i ? 'dim' : ''}"/>` : `<rect x="${x}" y="${yy}" width="${bw}" height="${h}" class="f-${PROGS[s.k].toLowerCase()} ${S.sel >= 0 && S.sel !== i ? 'dim' : ''}"/>`;
      acc += s.m;
    });
    const show = B.length <= 8 || i % 2 === (B.length - 1) % 2;
    if (show) g += `<text x="${x + bw / 2}" y="${H - 6}" class="tick ${S.sel === i ? 'on' : ''}" text-anchor="middle">${esc(b.x)}</text>`;
    g += `<rect x="${L + slot * i}" y="${T}" width="${slot}" height="${ph + BT}" fill="transparent" data-act="bar" data-i="${i}" tabindex="0" role="button" aria-label="${esc(b.tip)}: ${dur(b.v[0] + b.v[1] + b.v[2])}"/>`;
  });
  return `<svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Grafik jam belajar ${S.trend}">${g}<line x1="${L}" x2="${W - 4}" y1="${y(0)}" y2="${y(0)}" class="axis"/></svg>`;
}
function vWawasan() {
  const M = model(), t = today();
  if (!M.logs.length) return empty('Belum ada data untuk dianalisis', 'Catat beberapa sesi dulu. Grafik distribusi, tren, dan perkiraan selesai akan muncul di sini.', 'Catat sesi belajar');
  const from = S.dist ? addDays(t, -(S.dist - 1)) : '0000-00-00';
  const dv = PROGS.map(p => M.mins(p, from, t)), dt = dv[0] + dv[1] + dv[2];
  const distBar = dt ? `<div class="dist" role="img" aria-label="Distribusi waktu belajar">${PROGS.map((p, i) => dv[i] ? `<div class="f-${p.toLowerCase()}" style="flex:${dv[i]}"></div>` : '').join('')}</div>` : '<p class="muted">Tidak ada sesi pada periode ini.</p>';
  const legend = `<table class="legend"><tbody>${PROGS.map((p, i) => `<tr><td><span class="sw f-${p.toLowerCase()}"></span>${PNAME[p]}</td><td>${hrs(dv[i])}</td><td>${dt ? Math.round(dv[i] / dt * 100) : 0}%</td></tr>`).join('')}</tbody></table>`;
  const B = trendBuckets(), sel = S.sel >= 0 ? B[S.sel] : null;
  const readout = sel ? `<strong>${esc(sel.tip)}</strong> ${sel.v.some(v => v) ? PROGS.map((p, i) => sel.v[i] ? `${PNAME[p]} ${dur(sel.v[i])}` : '').filter(Boolean).join(' · ') : 'tidak ada sesi'}` : 'Ketuk batang untuk melihat rinciannya.';
  const m30 = M.mins('all', addDays(t, -29), t);
  let active = 0; for (let i = 0; i < 30; i++) if (M.days.has(addDays(t, -i))) active++;
  const wk = monday(t);
  const week = PROGS.filter(p => M.prog[p].pct < 1).map(p => ({ p, m: M.mins(p, wk, t) })).sort((a, b) => a.m - b.m);
  const least = !week.length ? 'Semua program sudah selesai.' : week.every(x => x.m === 0) ? 'Belum ada sesi minggu ini di program mana pun.' : `${PNAME[week[0].p]} paling jarang disentuh minggu ini (${week[0].m ? dur(week[0].m) : 'belum ada sesi'}).`;
  const last = PROGS.map(p => { const l = M.logs.find(x => x.share[p]); const n = l ? diff(t, l.date) : null; return `${PNAME[p]} ${n == null ? 'belum pernah' : n === 0 ? 'hari ini' : n === 1 ? 'kemarin' : nf(n) + ' hari lalu'}`; }).join(' · ');
  const pace = PROGS.map(p => {
    const I = M.prog[p], u = I.unit;
    const rows = I.pct >= 1 ? '<p>Semua syarat sudah selesai.</p>' : `
      <dl><div><dt>Perkiraan selesai</dt><dd>${I.est ? fD(I.est) : 'Belum bisa dihitung'}</dd></div>
      <div><dt>Target</dt><dd>${fD(I.target)}</dd></div>
      <div><dt>Kecepatan 4 minggu terakhir</dt><dd>${nf(I.pace, 1)} ${u}/minggu</dd></div>
      <div><dt>Kebutuhan agar tepat waktu</dt><dd>${I.daysLeft != null && I.daysLeft >= 0 ? nf(I.need, 1) + ' ' + u + '/minggu' : '–'}</dd></div>
      <div><dt>Sisa</dt><dd>${nf(I.leftUnits, 1)} ${u}${I.extra ? ' · ' + esc(I.extra) : ''}</dd></div></dl>`;
    return `<div class="card pace l-${p.toLowerCase()}"><div class="pace-head">${badge(p)}<span class="verdict v-${I.verdict.c}">${esc(I.verdict.t)}</span></div>${rows}</div>`;
  }).join('');
  const seg = (act, val, opts) => `<div class="seg small">${opts.map(o => `<button class="${val === o[0] ? 'on' : ''}" data-act="${act}" data-v="${o[0]}">${o[1]}</button>`).join('')}</div>`;
  return `
    <section class="block"><div class="block-head"><h2>Pembagian waktu</h2>${seg('dist', S.dist, [[7, '7 hari'], [30, '30 hari'], [0, 'Semua']])}</div>
      <div class="card pad">${distBar}${legend}<p class="muted small-note">Kursus yang berlaku untuk FMVA dan FPAP dibagi rata ke keduanya.</p></div></section>
    <section class="block"><div class="block-head"><h2>Tren jam belajar</h2>${seg('trend', S.trend, [['harian', 'Harian'], ['mingguan', 'Mingguan']])}</div>
      <div class="card pad"><div class="legend-row">${PROGS.map(p => `<span><span class="sw f-${p.toLowerCase()}"></span>${PNAME[p]}</span>`).join('')}<span class="unit">jam</span></div>${trendSVG(B)}<p class="readout">${readout}</p></div></section>
    <section class="block"><h2>Evaluasi</h2>
      <div class="card list facts">
        <div><span>Rata-rata 30 hari terakhir</span><strong>${nf(m30 / 30)} mnt per hari</strong><small>${nf(active)} dari 30 hari ada sesi${active ? ', rata-rata ' + dur(m30 / active) + ' per hari aktif' : ''}</small></div>
        <div><span>Perlu perhatian</span><strong>${esc(least)}</strong></div>
        <div><span>Terakhir belajar</span><strong>${esc(last)}</strong></div>
      </div></section>
    <section class="block"><h2>Perkiraan selesai</h2><div class="paces">${pace}</div>
      <p class="muted small-note">FMVA dan FPAP dihitung dari jam materi tersisa × ${nf(S.data.cfg.factor || 1.5, 1)} ditambah 10 jam review ujian akhir. HSK dihitung dari jumlah pelajaran yang selesai.</p></section>`;
}

/* ---------- PERJALANAN 2027: menuju 长春 Changchun ---------- */
const JOURNEY_START = '2026-12-01';
const MONTHS_ID = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
const MONTH_LETTER = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
/* Tahap mekar per bulan. Changchun berarti "musim semi abadi"; prem (梅) justru mekar di musim dingin. */
const STAGES = {
  '2026-10': [0, 'Menyiapkan tanah', 'Rencana disusun, benih dipilih.'],
  '2026-11': [0, 'Menyiapkan tanah', 'Rencana disusun, benih dipilih.'],
  '2026-12': [0, 'Menyiapkan tanah', 'Rencana disusun, benih dipilih.'],
  '2027-01': [1, 'Menanam benih', 'Rutinitas baru mulai ditanam.'],
  '2027-02': [2, 'Tunas pertama', 'Ujian akhir FMVA di pertengahan bulan.'],
  '2027-03': [3, 'Daun muda', 'Kebiasaan mulai berakar.'],
  '2027-04': [4, 'Batang menguat', 'HSK 3 mulai masuk.'],
  '2027-05': [5, 'Kuncup', 'Ujian akhir FPAP di pertengahan bulan.'],
  '2027-06': [6, 'Kuncup merekah', 'Fokus penuh ke HSK 3.'],
  '2027-07': [7, 'Mekar', 'Ujian HSK 3.'],
  '2027-08': [8, 'Terbang ke 长春', 'Berangkat ke Changchun.'],
  '2027-09': [9, 'Musim semi abadi', 'Minggu-minggu pertama di Changchun.'],
  '2027-10': [9, 'Berakar di negeri baru', 'Bahasa dipakai setiap hari.'],
  '2027-11': [9, 'Tumbuh di Changchun', 'Rutinitas baru di kota baru.'],
  '2027-12': [10, 'Prem di musim dingin', 'Mekar justru saat paling dingin.']
};
const stageOf = ym => STAGES[ym] || (ym < '2026-10' ? STAGES['2026-10'] : STAGES['2027-12']);
const monthName = ym => MONTHS_ID[Number(ym.slice(5, 7)) - 1];
const ymAdd = (ym, n) => { const d = new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)) - 1 + n, 1); return d.getFullYear() + '-' + pad(d.getMonth() + 1); };
const monthEnd = ym => ym + '-' + pad(new Date(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0).getDate());
const okDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
function goalDate() { const t = S.qmode && S.qmode.target; return okDate(t) ? t : '2027-08-29'; }

/* ---------- gambar bunga (SVG) ---------- */
/** Satu bunga prem lima kelopak. open: 0 = kuncup, 1 = mekar penuh. */
function blossom(x, y, r, open = 1, cls = '') {
  if (open <= 0.05) return `<ellipse class="bud ${cls}" cx="${x}" cy="${y}" rx="${r * 0.42}" ry="${r * 0.55}"/>`;
  let p = '';
  for (let i = 0; i < 5; i++) {
    const a = (-90 + i * 72) * Math.PI / 180, d = r * 0.52 * open;
    p += `<circle class="petal" cx="${(x + Math.cos(a) * d).toFixed(1)}" cy="${(y + Math.sin(a) * d).toFixed(1)}" r="${(r * 0.5).toFixed(1)}"/>`;
  }
  return `<g class="bloom ${cls}">${p}<circle class="heart" cx="${x}" cy="${y}" r="${(r * 0.24).toFixed(1)}"/></g>`;
}
function leaf(x, y, len, ang) {
  const a = ang * Math.PI / 180, ex = x + Math.cos(a) * len, ey = y + Math.sin(a) * len;
  const nx = -Math.sin(a) * len * 0.32, ny = Math.cos(a) * len * 0.32, mx = (x + ex) / 2, my = (y + ey) / 2;
  return `<path class="leaf" d="M${x},${y} Q${(mx + nx).toFixed(1)},${(my + ny).toFixed(1)} ${ex.toFixed(1)},${ey.toFixed(1)} Q${(mx - nx).toFixed(1)},${(my - ny).toFixed(1)} ${x},${y}Z"/>`;
}
/** Ilustrasi tahap 0–10: tanah → benih → tunas → daun → kuncup → mekar → dahan penuh → prem di salju. */
function plantSVG(stage, label) {
  const W = 120, H = 72, g = 62, cx = 60;
  let s = `<path class="soil" d="M14,${g} Q60,${g - 7} 106,${g}"/>`;
  const stem = h => `<path class="stem" d="M${cx},${g - 2} C${cx - 3},${g - h * 0.4} ${cx + 4},${g - h * 0.7} ${cx},${g - h}"/>`;
  if (stage === 0) s += `<ellipse class="seed" cx="${cx}" cy="${g - 3}" rx="5" ry="3.4"/><path class="soil-dots" d="M40,${g + 4}h.01M52,${g + 6}h.01M70,${g + 5}h.01M82,${g + 4}h.01"/>`;
  else if (stage === 1) s += `<ellipse class="seed" cx="${cx}" cy="${g - 2}" rx="5" ry="3.2"/>` + stem(10) + leaf(cx, g - 10, 7, -150);
  else if (stage === 2) s += stem(20) + leaf(cx, g - 18, 10, -150) + leaf(cx, g - 16, 10, -30);
  else if (stage === 3) s += stem(30) + leaf(cx, g - 14, 11, -155) + leaf(cx, g - 22, 12, -25) + leaf(cx, g - 29, 9, -140);
  else if (stage === 4) s += stem(38) + leaf(cx, g - 14, 12, -155) + leaf(cx, g - 24, 12, -25) + blossom(cx, g - 41, 8, 0);
  else if (stage === 5) s += stem(40) + leaf(cx, g - 14, 12, -155) + leaf(cx, g - 26, 12, -25) + blossom(cx, g - 44, 10, 0.05) + `<ellipse class="bud" cx="${cx}" cy="${g - 44}" rx="5" ry="7"/>`;
  else if (stage === 6) s += stem(40) + leaf(cx, g - 14, 12, -155) + leaf(cx, g - 26, 12, -25) + blossom(cx, g - 44, 11, 0.55);
  else if (stage === 7) s += stem(42) + leaf(cx, g - 14, 12, -155) + leaf(cx, g - 26, 12, -25) + blossom(cx, g - 46, 13, 1);
  else if (stage === 8) s += stem(42) + leaf(cx, g - 14, 12, -155) + blossom(cx, g - 46, 13, 1)
    + `<ellipse class="fly" cx="88" cy="18" rx="3.4" ry="2" transform="rotate(-30 88 18)"/><ellipse class="fly" cx="100" cy="30" rx="3" ry="1.8" transform="rotate(20 100 30)"/><ellipse class="fly" cx="80" cy="34" rx="2.6" ry="1.6"/>`
    + `<path class="flight" d="M74,40 Q92,30 108,12"/>`;
  else {
    s += `<path class="branch" d="M18,${g - 4} C40,${g - 18} 62,${g - 26} 100,${g - 50}"/><path class="branch thin" d="M58,${g - 25} C64,${g - 38} 70,${g - 44} 74,${g - 52}"/>`
      + blossom(100, g - 50, 10) + blossom(74, g - 52, 8) + blossom(44, g - 20, 8) + blossom(84, g - 40, 6, 0.6) + blossom(28, g - 10, 5, 0);
    if (stage >= 10) s += '<path class="snow" d="M24,14h.01M46,8h.01M66,18h.01M92,10h.01M108,22h.01M36,30h.01M56,34h.01"/>';
  }
  return `<svg class="plant" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label || '')}">${s}</svg>`;
}

/* ---------- rencana vs nyata ---------- */
/** Butir progres per program, masing-masing dengan tanggal rencana selesai dan tanggal selesai nyata. */
function planItems(P) {
  const M = model(), d = S.data, cfg = d.cfg, out = [];
  if (P === 'HSK') {
    const wk = {}; d.mandarin.weeks.forEach(w => { if (w.start) wk[w.week] = w.start; });
    const fb = okDate(d.mandarin.target) ? d.mandarin.target : ''; // tanpa minggu rencana: dianggap selesai paling lambat di tanggal target
    M.lessons.filter(l => /^HSK/i.test(l.book)).forEach(l => out.push({
      name: `${l.book} · ${l.lesson}`, plan: wk[l.week] ? addDays(wk[l.week], 6) : (l.status === 'Selesai' ? (l.done || d.mandarin.start || '2000-01-01') : fb), done: l.status === 'Selesai' ? (l.done || d.mandarin.start || '2000-01-01') : '',
      status: l.status, kind: 'lesson', row: l.row
    }));
    return out;
  }
  const k = P === 'FMVA' ? 'rF' : 'rP', hpw = cfg.hoursPerWeek || 5, f = cfg.factor || 1.5, tgt = (P === 'FMVA' ? cfg.fmvaTarget : cfg.fpapTarget) || cfg.deadline;
  const isDone = c => c.status === 'Done';
  const doneAt = c => c.done || cfg.planStart || '2000-01-01';
  // Tanpa "Plan start": yang sudah selesai direncanakan sama dengan tanggal selesainya, sisanya paling lambat di tanggal target.
  const finish = c => c.planStart ? addDays(c.planStart, Math.max(6, Math.ceil(c.hours * f / hpw * 7) - 1)) : isDone(c) ? doneAt(c) : (okDate(tgt) ? tgt : '');
  const elec = M.courses.filter(c => c[k] === 'Elective').sort((a, b) => (isDone(b) - isDone(a)) || ((a.planStart || '9') < (b.planStart || '9') ? -1 : 1)).slice(0, 3);
  M.courses.filter(c => c[k] === 'Core').concat(elec).forEach(c => out.push({ name: c.name, plan: finish(c), done: isDone(c) ? doneAt(c) : '', status: c.status, kind: 'course', row: c.row }));
  M.courses.filter(c => c[k] === 'Exam').forEach(c => out.push({ name: c.name, plan: tgt || '', done: isDone(c) ? doneAt(c) : '', status: c.status, kind: 'course', row: c.row }));
  return out;
}
function pctBy(items, date, key) { return items.length ? items.filter(x => x[key] && x[key] <= date).length / items.length : 0; }
function planAll() {
  const M = model();
  if (!M.plan) { M.plan = {}; PROGS.forEach(p => M.plan[p] = planItems(p)); }
  return M.plan;
}
const avgPct = (date, key) => { const P = planAll(); return PROGS.reduce((s, p) => s + pctBy(P[p], date, key), 0) / PROGS.length; };

function milestones() {
  const d = S.data, c = d.cfg, out = [];
  if (okDate(c.fmvaTarget)) out.push({ date: c.fmvaTarget, label: 'Ujian akhir FMVA', short: 'FMVA', p: 'fmva' });
  if (okDate(c.fpapTarget)) out.push({ date: c.fpapTarget, label: 'Ujian akhir FPAP', short: 'FPAP', p: 'fpap' });
  if (okDate(d.mandarin.target)) out.push({ date: d.mandarin.target, label: 'HSK 3 selesai', short: 'HSK 3', p: 'hsk' });
  out.push({ date: goalDate(), label: 'Berangkat ke Changchun', short: '长春', p: 'go' });
  return out.sort((a, b) => a.date < b.date ? -1 : 1);
}
const milesOn = date => milestones().filter(m => m.date === date);

/* ---------- hero di Beranda ---------- */
function bez(t) { // dahan: kurva kubik dari kiri bawah ke bunga di kanan atas
  const P = [[8, 182], [150, 184], [246, 146], [312, 60]], u = 1 - t;
  return [0, 1].map(i => u * u * u * P[0][i] + 3 * u * u * t * P[1][i] + 3 * u * t * t * P[2][i] + t * t * t * P[3][i]);
}
function heroSVG(animate) {
  const t0 = JOURNEY_START, t1 = goalDate(), span = Math.max(1, diff(t1, t0)), td = today();
  const frac = s => clamp(diff(s, t0) / span);
  let s = '<path class="branch-main" d="M8,182 C150,184 246,146 312,60"/>';
  // pollen
  [[40, 40], [92, 22], [150, 56], [210, 18], [70, 104], [262, 32], [180, 100], [120, 130], [30, 140]].forEach(([x, y], i) => s += `<circle class="pollen" cx="${x}" cy="${y}" r="${i % 3 ? 1.2 : 1.8}"/>`);
  // ranting & bunga tiap awal bulan
  let ym = t0.slice(0, 7), i = 0;
  while (ym + '-01' <= t1) {
    const f = frac(ym + '-01'), [x, y] = bez(f), [x2, y2] = bez(Math.min(1, f + 0.01));
    const ang = Math.atan2(y2 - y, x2 - x), nx = Math.sin(ang), ny = -Math.cos(ang), side = i % 2 ? 1 : -1;
    const tx = x + nx * 16 * side, ty = y + ny * 16 * side, passed = ym + '-01' <= td;
    s += `<path class="twig" d="M${x.toFixed(1)},${y.toFixed(1)} L${tx.toFixed(1)},${ty.toFixed(1)}"/>`
      + blossom(+tx.toFixed(1), +ty.toFixed(1), passed ? 7 : 5.5, passed ? 1 : 0, `pop d${i}`)
      + `<text class="mletter" x="${(x - nx * 11 * side).toFixed(1)}" y="${(y - ny * 11 * side + 3).toFixed(1)}" text-anchor="middle">${MONTH_LETTER[Number(ym.slice(5)) - 1]}</text>`;
    ym = ymAdd(ym, 1); i++;
  }
  // tonggak ujian
  milestones().filter(m => m.p !== 'go').forEach(m => {
    const [x, y] = bez(frac(m.date));
    s += `<rect class="mile m-${m.p}" x="${(x - 4).toFixed(1)}" y="${(y - 4).toFixed(1)}" width="8" height="8" rx="1.5" transform="rotate(45 ${x.toFixed(1)} ${y.toFixed(1)})"><title>${esc(m.label)} · ${fD(m.date)}</title></rect>`;
  });
  // bunga tujuan + kelopak yang terbang
  s += `<g class="goal-flower">${blossom(322, 48, 26, 1, 'big')}</g>`
    + '<g class="drift"><ellipse class="fly d1" cx="300" cy="64" rx="4" ry="2.4"/><ellipse class="fly d2" cx="306" cy="70" rx="3.4" ry="2"/><ellipse class="fly d3" cx="296" cy="58" rx="3" ry="1.8"/></g>'
    + `<text class="goal-cn" x="322" y="96" text-anchor="middle">长春</text>`;
  // posisi hari ini
  const ft = frac(td), [hx, hy] = bez(ft);
  s += `<circle class="now-ring" cx="${hx.toFixed(1)}" cy="${hy.toFixed(1)}" r="9"/><circle class="now-dot" cx="${hx.toFixed(1)}" cy="${hy.toFixed(1)}" r="4.5"/>`
    + `<text class="now-lbl" x="${(hx - 6).toFixed(1)}" y="${(hy - 15).toFixed(1)}" text-anchor="end">hari ini</text>`;
  return `<svg class="hero-art${animate ? ' grow' : ''}" viewBox="0 0 352 196" role="img" aria-label="Dahan bunga perjalanan dari Desember 2026 sampai Changchun, ${Math.round(ft * 100)} persen waktu sudah berjalan">${s}</svg>`;
}
function heroCard() {
  if (!S.data) return '';
  const M = model(), td = today(), g = goalDate(), left = diff(g, td);
  const ready = PROGS.reduce((s, p) => s + M.prog[p].pct, 0) / PROGS.length;
  const animate = !S.heroDone; S.heroDone = true;
  const miles = milestones().map(m => {
    const n = diff(m.date, td);
    return `<li class="mchip mc-${m.p}${n < 0 ? ' past' : ''}"><i aria-hidden="true"></i><span><b>${esc(m.label)}</b><small>${fD(m.date, { day: 'numeric', month: 'short' })} · ${n > 0 ? nf(n) + ' hari lagi' : n === 0 ? 'hari ini' : 'lewat'}</small></span></li>`;
  }).join('');
  const ticks = Array.from({ length: 9 }, (_, i) => `<i style="left:${(i + 1) * 10}%"></i>`).join('');
  return `<section class="hero" data-act="go" data-view="y27" aria-label="Perjalanan 2027">
    <div class="hero-txt">
      <p class="hero-kicker">Satu tujuan untuk 2027</p>
      <div class="hero-year"><span class="yr">2027</span><span class="hero-t"><b>${left >= 0 ? 'H-' + nf(left) : 'H+' + nf(-left)}</b>${left >= 0 ? 'hari ke Changchun' : 'hari di Changchun'}</span></div>
      <p class="hero-goal"><svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">${blossom(10, 10, 9)}</svg>Berangkat ke 长春 Changchun, ${fD(g, { day: 'numeric', month: 'long', year: 'numeric' })}</p>
      <p class="hero-sub">Kesiapan HSK, FMVA, FPAP <b>${Math.round(ready * 100)}%</b></p>
      <div class="hero-bar" role="img" aria-label="Kesiapan ${Math.round(ready * 100)} persen"><div style="width:${Math.max(1.5, ready * 100).toFixed(1)}%"></div>${ticks}</div>
    </div>
    ${heroSVG(animate)}
    <ul class="mchips">${miles}</ul>
  </section>`;
}


/* ---------- RENCANA 285 HARI (Extra Mandarin & English) ---------- */
const TRACKS = { md: { name: 'Mandarin ekstra', short: 'Mandarin', badge: 'b-hsk' }, en: { name: 'English', short: 'English', badge: 'b-en' } };
function daily() { const d = S.data && S.data.daily; return d && (d.md.length || d.en.length) ? d : null; }
function dayNo(date) { const d = daily(); return d ? diff(date || today(), d.start) + 1 : 0; }
const dayDate = n => addDays(daily().start, n - 1);
const dItem = (track, n) => (daily()[track] || []).find(x => x[0] === n);
const dDone = x => x && x[x.length - 1] === 1;
const PETAL_CHECK = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`;
function dStats(track) {
  const list = daily()[track] || [], n = Math.min(dayNo(), list.length);
  let done = 0, missed = 0;
  list.forEach(x => { if (dDone(x)) done++; else if (x[0] < n) missed++; });
  return { total: list.length, done, missed, today: n };
}
function missionRow(track, x, compact) {
  if (!x) return '';
  const on = dDone(x), T = TRACKS[track];
  const meta = track === 'md' ? [x[1] ? 'Minggu ' + x[1] : '', x[2]].filter(Boolean).join(' · ') : [x[2], x[3]].filter(Boolean).join(' · ');
  const title = track === 'md' ? x[3] : x[4], extra = track === 'md' ? x[4] : '';
  return `<div class="mrow${on ? ' on' : ''}">
    <button class="mcheck" data-act="daily" data-t="${track}" data-n="${x[0]}" aria-pressed="${on}" aria-label="${on ? 'Batalkan selesai' : 'Tandai selesai'}: ${esc(T.name)} hari ${x[0]}">${PETAL_CHECK}</button>
    <div class="mrow-txt">
      <span class="mrow-meta"><span class="badge ${T.badge}">${T.short}</span>${esc(meta)}</span>
      <strong>${esc(title)}</strong>
      ${extra && !compact ? `<span class="mrow-extra">${esc(extra)}</span>` : ''}
    </div>
  </div>`;
}
function missionCard() {
  const d = daily(); if (!d) return '';
  const n = dayNo(), total = Math.max(d.md.length, d.en.length);
  if (n < 1) return `<section class="mission"><p class="mission-kicker">Rencana 285 hari</p><h2 class="mission-h">Dimulai ${fD(d.start, { day: 'numeric', month: 'long' })}</h2></section>`;
  if (n > total) return `<section class="mission"><p class="mission-kicker">Rencana 285 hari</p><h2 class="mission-h">Selesai. Selamat datang di 长春 🌸</h2></section>`;
  const sm = dStats('md'), se = dStats('en'), miss = sm.missed + se.missed;
  return `<section class="mission">
    <div class="mission-head">
      <div><p class="mission-kicker">Misi hari ini</p><h2 class="mission-h">Hari ke-<b>${n}</b> <span>dari ${total}</span></h2></div>
      <button class="link" data-act="go285">Lihat ${total} hari</button>
    </div>
    <div class="mission-bar" role="img" aria-label="Hari ${n} dari ${total}"><div style="width:${(n / total * 100).toFixed(1)}%"></div></div>
    ${missionRow('md', dItem('md', n))}
    ${missionRow('en', dItem('en', n))}
    ${miss ? `<button class="mission-foot" data-act="go285" data-f="belum">Belum dicentang dari hari sebelumnya: ${sm.missed ? `<b>${sm.missed}</b> Mandarin` : ''}${sm.missed && se.missed ? ', ' : ''}${se.missed ? `<b>${se.missed}</b> English` : ''}</button>` : ''}
  </section>`;
}
async function toggleDaily(track, n) {
  const x = dItem(track, n); if (!x) return;
  const v = dDone(x) ? 0 : 1, set = val => { const y = dItem(track, n); if (y) y[y.length - 1] = val; };
  set(v); render();
  $$(`#sheet [data-act="daily"][data-t="${track}"][data-n="${n}"]`).forEach(b => { b.setAttribute('aria-pressed', !!v); b.closest('.mrow') && b.closest('.mrow').classList.toggle('on', !!v); });
  setBusy(true);
  try { await api('setDaily', { track, day: n, done: !!v }); }
  catch (e) { set(v ? 0 : 1); toast('Gagal menyimpan: ' + e.message, 'err'); }
  finally { setBusy(false); render(); }
}

function v285() {
  const d = daily();
  if (!d) return empty('Tab rencana 285 hari belum ditemukan', 'Pastikan tab "Extra Md 285 Hari" dan "English 285 Hari" ada di file spreadsheet yang sama dengan skrip.');
  const tr = S.dtrack || 'md', list = d[tr] || [], st = dStats(tr), n = dayNo(), f = S.dfilter || 'semua';
  const seg = `<div class="seg big dtracks">${Object.keys(TRACKS).map(k => `<button class="${k === tr ? 'on t-' + k : ''}" data-act="dtrack" data-v="${k}">${TRACKS[k].name}</button>`).join('')}</div>`;
  // ringkasan: 41 minggu x 7 hari
  const weeks = Math.ceil(list.length / 7);
  let dots = '';
  for (let i = 1; i <= weeks * 7; i++) {
    const x = list[i - 1];
    dots += x ? `<i class="dd${dDone(x) ? ' done' : x[0] < n ? ' miss' : ''}${x[0] === n ? ' now' : ''}" style="grid-column:${Math.ceil(i / 7)};grid-row:${(i - 1) % 7 + 1}"></i>` : '';
  }
  const summary = `<section class="card pad dsum">
      <div class="dsum-nums">
        <div><b>${nf(st.done)}</b><span>selesai</span></div>
        <div><b>${nf(st.missed)}</b><span>belum dicentang</span></div>
        <div><b>${nf(Math.max(0, st.total - Math.max(st.today, 0)))}</b><span>hari lagi</span></div>
      </div>
      <div class="dgrid" style="grid-template-columns:repeat(${weeks},1fr)" role="img" aria-label="${st.done} dari ${st.total} hari selesai">${dots}</div>
      <p class="dlegend"><span><i class="dd done"></i>selesai</span><span><i class="dd miss"></i>belum dicentang</span><span><i class="dd now"></i>hari ini</span><span>satu kolom = satu minggu</span></p>
    </section>`;
  const fseg = `<div class="seg small dfilter">${[['semua', 'Semua'], ['belum', 'Belum'], ['selesai', 'Selesai']].map(([k, l]) => `<button class="${f === k ? 'on' : ''}" data-act="dfilter" data-v="${k}">${l}</button>`).join('')}</div>`;
  const keep = x => f === 'semua' || (f === 'selesai' ? dDone(x) : !dDone(x) && x[0] <= Math.max(n, 1));
  let body = '';
  for (let w = 1; w <= weeks; w++) {
    const days = list.filter(x => Math.ceil(x[0] / 7) === w), shown = days.filter(keep);
    if (!shown.length) continue;
    const cur = days.some(x => x[0] === n), first = days[0][0], range = `${fD(dayDate(first), { day: 'numeric', month: 'short' })} – ${fD(dayDate(days[days.length - 1][0]), { day: 'numeric', month: 'short' })}`;
    const doneW = days.filter(dDone).length;
    if (tr === 'md') {
      // fokus Mandarin berlaku seminggu: satu kartu, tujuh kotak hari
      const focus = days[0][3], level = days[0][2];
      body += `<section class="dweek${cur ? ' cur' : ''}" ${cur ? 'id="dnow"' : ''}>
        <div class="dweek-head"><span>Minggu ${w}${cur ? ' · minggu ini' : ''}</span><span>${range} · ${doneW}/${days.length}</span></div>
        <p class="dweek-lvl">${esc(level)}</p><h3 class="dweek-title">${esc(focus)}</h3>
        ${days.some(x => x[4]) ? `<ul class="dweek-detail">${days.filter(x => x[4]).map(x => `<li><b>Hari ${x[0]}</b> ${esc(x[4])}</li>`).join('')}</ul>` : ''}
        <div class="dweek-days">${days.map(x => `<button class="dchip${dDone(x) ? ' on' : x[0] < n ? ' miss' : ''}${x[0] === n ? ' now' : ''}" ${x[0] > n ? 'disabled' : `data-act="daily" data-t="md" data-n="${x[0]}"`} aria-pressed="${dDone(x)}" aria-label="Hari ${x[0]}, ${fD(dayDate(x[0]), { weekday: 'long', day: 'numeric', month: 'short' })}"><span>${fD(dayDate(x[0]), { weekday: 'short' }).slice(0, 3)}</span><b>${x[0]}</b></button>`).join('')}</div>
      </section>`;
    } else {
      body += `<section class="dweek${cur ? ' cur' : ''}" ${cur ? 'id="dnow"' : ''}>
        <div class="dweek-head"><span>Minggu ${w}${cur ? ' · minggu ini' : ''} · ${esc(days[0][2])}</span><span>${range} · ${doneW}/${days.length}</span></div>
        <div class="dlist">${shown.map(x => `<div class="drow${dDone(x) ? ' on' : x[0] < n ? ' miss' : ''}${x[0] === n ? ' now' : ''}">
          <button class="mcheck" ${x[0] > n ? 'disabled' : `data-act="daily" data-t="en" data-n="${x[0]}"`} aria-pressed="${dDone(x)}" aria-label="Hari ${x[0]}: ${esc(x[4])}">${PETAL_CHECK}</button>
          <div class="drow-txt"><span>Hari ${x[0]} · ${fD(dayDate(x[0]), { weekday: 'short', day: 'numeric', month: 'short' })}${x[3] && x[3] !== 'Materi' ? ` · <em class="dtype t-${x[3].toLowerCase()}">${esc(x[3])}</em>` : ''}</span><strong>${esc(x[4])}</strong></div>
        </div>`).join('')}</div>
      </section>`;
    }
  }
  return seg + summary + `<div class="block-head dbar"><h2>Per minggu</h2>${fseg}</div>`
    + (n >= 1 && n <= list.length ? '<button class="btn small djump" data-act="djump">Ke hari ini</button>' : '')
    + (body ? `<div class="dweeks">${body}</div>` : empty(f === 'selesai' ? 'Belum ada yang dicentang' : 'Semua sudah dicentang', f === 'selesai' ? 'Hari yang dicentang akan muncul di sini.' : 'Tidak ada hari yang tertinggal. Pertahankan!'));
}


/* ---------- SURVIVAL KIT 长春 (tab Changchun27) ---------- */
const CC_TABS = [['A', 'Checklist'], ['G', 'Aplikasi'], ['H', '30 hari pertama'], ['I', 'Strategi'], ['J', 'Anggaran'], ['K', 'Packing'], ['L', 'Darurat'], ['X', 'Lainnya']];
function cc() { const c = S.data && S.data.cc; return c && !c.error && c.sections.length ? c : null; }
const ccSec = key => (cc().sections || []).find(s => key === 'I2' ? /^I2\./.test(s.title) : s.key === key);
const ccLast = sec => (sec.allowed || ['Belum', 'Selesai']).slice(-1)[0];
const ccDone = (sec, x) => x.c[sec.statusCol] === ccLast(sec);
const ccSum = label => { const r = (cc().summary || []).find(x => norm(x[0]).startsWith(label)); return r ? r[1] : ''; };
function norm(v) { return String(v || '').trim().toLowerCase(); }
/** Angka dari teks tampilan sheet, tahan format 14.000 / 14,000 / 1.234,5 / Rp 2.600. */
function numID(v) {
  if (typeof v === 'number') return v;
  let t = String(v || '').replace(/[^\d.,-]/g, '');
  if (/^-?\d{1,3}([.,]\d{3})+$/.test(t)) t = t.replace(/[.,]/g, '');
  else if (/,\d{1,2}$/.test(t)) t = t.replace(/\./g, '').replace(',', '.');
  else t = t.replace(/,/g, '');
  const n = Number(t); return isFinite(n) ? n : 0;
}
const ccNum = (x, col) => x.n && typeof x.n[col] === 'number' ? x.n[col] : numID(x.c[col]);
const ccRaw = label => { const N = cc().nums || {}; const k = Object.keys(N).find(k => k.startsWith(label)); return k != null ? N[k] : numID(ccSum(label)); };
const rp = n => 'Rp ' + nf(n);
const rpShort = n => n >= 1e6 ? 'Rp ' + nf(n / 1e6, 1) + ' jt' : rp(n);
/** Tenggat butir checklist: akhir bulan target. */
function ccDue(sec, x) {
  const h = (sec.header || []).find(y => norm(y[1]).startsWith('target bulan'));
  if (h && x.d && x.d[h[0]]) return monthEnd(x.d[h[0]].slice(0, 7));
  const v = h ? x.c[h[0]] : '';
  const m = String(v || '').match(/(\d{4})-(\d{2})/) || null;
  if (m) return monthEnd(m[1] + '-' + m[2]);
  const d = String(v || '').match(/(\d{1,2})[-/ ](\w{3,})[-/ ](\d{4})/);
  if (d) { const mi = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].findIndex(k => norm(d[2]).startsWith(k)) + 1 || ['jan', 'feb', 'mar', 'apr', 'mei', 'jun', 'jul', 'agu', 'sep', 'okt', 'nov', 'des'].findIndex(k => norm(d[2]).startsWith(k)) + 1; if (mi) return monthEnd(d[3] + '-' + pad(mi)); }
  return '';
}
function ccChecklistStats() {
  const A = ccSec('A'); if (!A) return null;
  const td = today(), me = monthEnd(td.slice(0, 7));
  let done = 0, late = 0, month = 0;
  A.rows.forEach(x => { if (ccDone(A, x)) { done++; return; } const due = ccDue(A, x); if (due && due < td) late++; else if (due && due <= me) month++; });
  return { done, total: A.rows.length, late, month };
}
function ccHomeCard() {
  if (!cc()) return '';
  const st = ccChecklistStats(), dep = cc().depart, left = dep ? diff(dep, today()) : null;
  if (!st) return '';
  const alert = st.late ? `<b class="cc-late">${st.late} lewat tenggat</b>` : st.month ? `<b>${st.month} tenggat bulan ini</b>` : 'tidak ada tenggat dekat';
  return `<button class="cc-home" data-act="gocc" data-v="A">
    <span class="cc-home-ic" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h16v11a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z"/><path d="M9 8V5h6v3"/><path d="M4 13h16"/></svg></span>
    <span class="cc-home-txt"><strong>Survival kit 长春</strong><span>Checklist ${st.done}/${st.total} · ${alert}</span></span>
    ${left != null ? `<span class="cc-home-d"><b>${nf(Math.max(0, left))}</b>hari</span>` : ''}
  </button>`;
}

function vCc() {
  const C = cc();
  if (!C) return empty('Tab Changchun27 belum terbaca', 'Pastikan tab "Changchun27" ada di file spreadsheet yang sama dengan skrip, lalu muat ulang.');
  const key = S.ccTab || 'A', td = today(), st = ccChecklistStats() || { done: 0, total: 0 };
  const dep = C.depart, left = dep ? diff(dep, td) : null;
  const target = ccRaw('target dana'), saved = ccRaw('dana perahu terkumpul'), fund = target ? clamp(saved / target) : 0;
  const head = `<section class="cc-hero">
      <div class="cc-hero-top">
        <div><p class="hero-kicker">Survival kit</p><h2 class="cc-title">长春 <span>Changchun 2027</span></h2></div>
        ${left != null ? `<div class="cc-count"><b>${nf(Math.max(0, left))}</b><span>hari ke berangkat<br>${fD(dep, { day: 'numeric', month: 'short', year: 'numeric' })}</span></div>` : ''}
      </div>
      <div class="cc-stats">
        <div><span>Checklist</span><b>${st.done}/${st.total}</b><i class="cc-bar"><i style="width:${st.total ? st.done / st.total * 100 : 0}%"></i></i></div>
        <div><span>Dana perahu</span><b>${target ? Math.round(fund * 100) + '%' : '–'}</b><i class="cc-bar"><i style="width:${fund * 100}%"></i></i><small>${rpShort(saved)} dari ${rpShort(target)}</small></div>
      </div>
      <div class="cc-three">
        <div><b>Status legal</b><span>Visa X1 → residence permit ≤30 hari setelah mendarat</span></div>
        <div><b>Uang</b><span>Anggaran 12 bulan siap sebelum berangkat</span></div>
        <div><b>Musim dingin</b><span>Jan −8°C siang, −20°C malam; perlengkapan & rutinitas</span></div>
      </div>
    </section>`;
  const chips = `<div class="cc-tabs" role="tablist">${CC_TABS.map(([k, l]) => `<button role="tab" class="${k === key ? 'on' : ''}" aria-selected="${k === key}" data-act="cctab" data-v="${k}">${l}</button>`).join('')}</div>`;
  let body = '';
  if (key === 'A') body = ccRoadmap() + ccChecklist();
  else if (key === 'G' || key === 'H' || key === 'K') body = ccToggleList(key);
  else if (key === 'I') body = ccStrategy();
  else if (key === 'J') body = ccBudget();
  else if (key === 'L') body = ccEmergency();
  else body = ccOthers();
  return head + chips + `<div class="cc-body">${body}</div>`;
}
const ccMissing = () => `<div class="empty"><h3>Bagian ini belum ada di sheet</h3><p>Di Google Sheets, buka menu <b>Study Tracker › Perbarui Changchun27 dari panduan</b>, lalu muat ulang aplikasi.</p></div>`;

function ccRoadmap() {
  const A = ccSec('A'), td = today();
  const phases = [['2026-12-01', '2027-02-28', 'Putuskan & menabung', 'Des–Feb', 'Pilih kampus, mulai HSK 2→3, menabung tiap bulan'], ['2027-03-01', '2027-05-31', 'Daftar & belajar', 'Mar–Mei', 'Kirim aplikasi, ikut tes HSK, cek paspor'], ['2027-06-01', '2027-07-31', 'Admission & visa', 'Jun–Jul', 'JW202, form medis, visa X1'], ['2027-08-01', '2027-08-31', 'Packing & terbang', 'Agu', 'Tiket, yuan pertama, tiba beberapa hari lebih awal']];
  const cnt = (a, b) => { let d = 0, t = 0; (A ? A.rows : []).forEach(x => { const due = ccDue(A, x); if (due && due >= a && due <= monthEnd(b.slice(0, 7))) { t++; if (ccDone(A, x)) d++; } }); return [d, t]; };
  return `<section class="cc-road">${phases.map(([a, b, name, when, what], i) => {
      const [d, t] = cnt(a, b), cur = td >= a && td <= b, past = td > b;
      return `${i === 2 ? '<div class="gate"><i></i>Gerbang: surat penerimaan</div>' : ''}<div class="phase${cur ? ' cur' : ''}${past ? ' past' : ''}${i === 2 ? ' crit' : ''}">
        <div class="ph-top"><b>${name}</b><span>${when}</span></div><p>${what}</p>${t ? `<span class="ph-n">${d}/${t} butir</span>` : ''}${i === 2 ? '<em>Tahap yang tidak boleh molor</em>' : ''}</div>${i === 2 ? '<div class="gate g2"><i></i>Gerbang: visa X1 di tangan</div>' : ''}`;
    }).join('')}</section>`;
}

function ccStatusBtn(sec, x, big) {
  const v = x.c[sec.statusCol] || (sec.allowed || ['Belum'])[0], done = ccDone(sec, x);
  return `<button class="cc-st s-${stClass(v === 'Siap' ? 'Selesai' : v)}${big ? ' big' : ''}" data-act="ccst" data-r="${x.r}" aria-label="Status: ${esc(v)}. Ketuk untuk mengganti">${done ? PETAL_CHECK : ''}<span>${esc(v)}</span></button>`;
}
function ccChecklist() {
  const A = ccSec('A'); if (!A) return ccMissing();
  const f = S.ccFilter || 'aktif', td = today();
  const faseCol = (A.header.find(y => norm(y[1]) === 'fase') || [])[0], noteCol = (A.header.find(y => norm(y[1]).startsWith('catatan')) || [])[0];
  const rows = A.rows.filter(x => f === 'semua' || !ccDone(A, x));
  const groups = [];
  rows.forEach(x => { const g = x.c[faseCol] || 'Lainnya'; let G = groups.find(y => y.g === g); if (!G) groups.push(G = { g, items: [] }); G.items.push(x); });
  groups.sort((a, b) => a.g < b.g ? -1 : 1);
  const seg = `<div class="block-head"><h2>Checklist persiapan</h2><div class="seg small">${[['aktif', 'Belum selesai'], ['semua', 'Semua']].map(([k, l]) => `<button class="${f === k ? 'on' : ''}" data-act="ccfilter" data-v="${k}">${l}</button>`).join('')}</div></div>`;
  if (!groups.length) return seg + empty('Semua butir selesai', 'Checklist persiapan sudah lengkap.');
  return seg + `<p class="muted small-note cc-hint">Ketuk status untuk berganti ${esc((A.allowed || []).join(' → '))}. Tanggal selesai terisi otomatis di sheet.</p>` + groups.map(G => `<section class="cc-group"><h3>${esc(G.g)}</h3><div class="card list">${G.items.map(x => {
      const due = ccDue(A, x), n = due ? diff(due, td) : null, done = ccDone(A, x);
      const when = !due ? '' : done ? `selesai${x.c[A.dateCol] ? ' ' + esc(x.c[A.dateCol]) : ''}` : n < 0 ? `<b class="cc-late">lewat ${nf(-n)} hari</b>` : n <= 31 ? `<b>${nf(n)} hari lagi</b>` : `target ${fD(due, { month: 'short', year: 'numeric' })}`;
      return `<div class="cc-item${done ? ' done' : ''}">${ccStatusBtn(A, x)}<div class="cc-item-txt"><strong>${esc(x.c[A.itemCol])}</strong><span>${when}</span>${x.c[noteCol] ? `<small>${esc(x.c[noteCol])}</small>` : ''}</div></div>`;
    }).join('')}</div></section>`).join('');
}

function ccToggleList(key) {
  const sec = ccSec(key); if (!sec) return ccMissing();
  const H = {}; (sec.header || []).forEach(y => H[norm(y[1]).split(' ')[0]] = y[0]);
  const title = { G: 'Aplikasi survival', H: '30 hari pertama di Changchun', K: 'Packing list' }[key];
  const done = sec.rows.filter(x => ccDone(sec, x)).length;
  const groupCol = key === 'H' ? H['kapan'] : key === 'K' ? H['kelompok'] : H['kapan'];
  const groups = [];
  sec.rows.forEach(x => { const g = x.c[groupCol] || ''; let G = groups.find(y => y.g === g); if (!G) groups.push(G = { g, items: [] }); G.items.push(x); });
  const intro = key === 'H' ? '<p class="cc-warn"><b>Tenggat terpenting:</b> visa X1 hanya berlaku 30 hari setelah masuk China. Residence permit harus terbit sebelum itu.</p>' : '';
  return `<div class="block-head"><h2>${title}</h2><span class="muted small">${done}/${sec.rows.length} ${key === 'K' ? 'siap' : 'selesai'}</span></div>${intro}
    ${groups.map(G => `<section class="cc-group">${G.g ? `<h3>${esc(G.g)}</h3>` : ''}<div class="card list">${G.items.map(x => {
      const on = ccDone(sec, x);
      const main = key === 'G' ? x.c[H['aplikasi']] : key === 'H' ? x.c[H['langkah']] : x.c[H['barang']];
      const sub = key === 'G' ? x.c[H['kegunaan']] : '';
      const tip = x.c[key === 'G' ? H['tips'] : H['catatan']];
      return `<div class="cc-item${on ? ' done' : ''}">
        <button class="mcheck" data-act="cctoggle" data-r="${x.r}" aria-pressed="${on}" aria-label="${esc(main)}">${PETAL_CHECK}</button>
        <div class="cc-item-txt"><strong>${esc(main)}</strong>${sub ? `<span>${esc(sub)}</span>` : ''}${tip ? `<small>${esc(tip)}</small>` : ''}</div></div>`;
    }).join('')}</div></section>`).join('')}
    ${(sec.notes || []).map(n => `<p class="cc-note">${esc(n)}</p>`).join('')}`;
}

function ccStrategy() {
  const I = ccSec('I'), I2 = ccSec('I2'); if (!I) return ccMissing();
  const td = today(), H = {}; I.header.forEach(y => H[norm(y[1]).split(' ')[0]] = y[0]);
  const periods = I.rows.map((x, i) => `<div class="cc-period${i === 0 ? ' first' : ''}"><span class="cp-n">${i + 1}</span><div><span class="cp-when">${esc(x.c[H['periode']])}</span><b>${esc(x.c[H['fokus']])}</b><p>${esc(x.c[H['target']])}</p></div></div>`).join('');
  let habits = '';
  if (I2) {
    const K = {}; I2.header.forEach(y => K[norm(y[1])] = y[0]);
    habits = `<div class="block-head"><h2>Pegangan harian</h2></div><div class="card list cc-acc">${I2.rows.map((x, i) => `<details${i === 0 ? ' open' : ''}><summary>${esc(x.c[K['area']])}</summary><p>${esc(x.c[K['pegangan']])}</p></details>`).join('')}</div>`;
  }
  return `<div class="block-head"><h2>Satu tahun di Changchun</h2></div><div class="cc-periods">${periods}</div>${habits}`;
}

function ccTable(sec) {
  const cols = (sec.header || []).map(y => y[0]);
  return `<div class="cc-table-wrap"><table class="cc-table"><thead><tr>${(sec.header || []).map(y => `<th>${esc(y[1])}</th>`).join('')}</tr></thead><tbody>${sec.rows.map(x => {
    const n = Object.keys(x.c).length, total = /^total/i.test(x.c[cols[0]] || '');
    if (n === 1 && !sec.header) return '';
    return `<tr class="${total ? 'tot' : ''}">${cols.map(c => `<td>${linkify(x.c[c] || '')}</td>`).join('')}</tr>`;
  }).join('')}</tbody></table></div>`;
}
const linkify = t => /^https?:\/\//.test(t) ? `<a href="${esc(t)}" target="_blank" rel="noopener">${esc(t.replace(/^https?:\/\/(www\.)?/, '').slice(0, 38))}…</a>` : esc(t);

function ccBudget() {
  const J = ccSec('J'), B = ccSec('B');
  if (!J && !B) return ccMissing();
  let out = '';
  if (J) {
    const H = {}; J.header.forEach(y => H[norm(y[1])] = y[0]);
    const lo = H['rendah (cny)'], hi = H['tinggi (cny)'], kurs = numID((J.facts[0] || [])[1]) || 2600;
    const items = J.rows.filter(x => x.c[lo] && !/^total|tabungan|tiket/i.test(x.c[H['pos']] || ''));
    const ticket = J.rows.find(x => /tiket/i.test(x.c[H['pos']] || ''));
    const sLo = items.reduce((a, x) => a + ccNum(x, lo), 0), sHi = items.reduce((a, x) => a + ccNum(x, hi), 0);
    const tLo = ticket ? ccNum(ticket, H['rendah (rp)']) : 0, tHi = ticket ? ccNum(ticket, H['tinggi (rp)']) : 0;
    const target = ccRaw('target dana'), saved = ccRaw('dana perahu terkumpul');
    const monthsLeft = Math.max(1, Math.round(diff(cc().depart || goalDate(), today()) / 30.4));
    const needLo = sLo * kurs + tLo, needHi = sHi * kurs + tHi;
    out += `<div class="block-head"><h2>Anggaran versi panduan</h2></div>
      <section class="cc-budget-hero">
        <div><span>Total setahun di China</span><b>${rpShort(sLo * kurs)} – ${rpShort(sHi * kurs)}</b><small>CNY ${nf(sLo)}–${nf(sHi)} · kurs Rp ${nf(kurs)}</small></div>
        <div><span>Perlu ditabung per bulan</span><b>${rpShort(Math.max(0, needLo - saved) / monthsLeft)} – ${rpShort(Math.max(0, needHi - saved) / monthsLeft)}</b><small>termasuk tiket, dikurangi dana terkumpul, ${monthsLeft} bulan lagi</small></div>
        ${target ? `<div><span>Target dana di sheet</span><b>${rpShort(target)}</b><small>${target >= needHi ? 'sudah menutup perkiraan tertinggi' : target >= needLo ? 'di dalam rentang perkiraan' : 'di bawah perkiraan terendah'} (${rpShort(needLo)}–${rpShort(needHi)} termasuk tiket)</small></div>` : ''}
      </section>
      <div class="card list">${items.map(x => { const a1 = ccNum(x, lo), a2 = ccNum(x, hi); return `<div class="cc-brow"><div><strong>${esc(x.c[H['pos']])}</strong><span>${esc(x.c[H['keterangan']] || '')}</span>${x.c[H['catatan']] ? `<small>${esc(x.c[H['catatan']])}</small>` : ''}</div><b>${nf(a1)}${a2 !== a1 ? '–' + nf(a2) : ''} <i>CNY</i></b></div>`; }).join('')}</div>
      ${(J.notes || []).map(n => `<p class="cc-note">${esc(n)}</p>`).join('')}`;
  }
  if (B) out += `<div class="block-head"><h2>${esc(B.title.replace(/^B\.\s*/, ''))}</h2></div>${B.facts.map(f => `<p class="muted small-note">${esc(f[0])}: <b>${esc(f[1])}</b>${f[2] ? ' · ' + esc(f[2]) : ''}</p>`).join('')}${ccTable(B)}`;
  return out;
}

function ccEmergency() {
  const L = ccSec('L'); if (!L) return ccMissing();
  const H = {}; L.header.forEach(y => H[norm(y[1])] = y[0]);
  const rows = L.rows.filter(x => x.c[H['layanan']] && Object.keys(x.c).length > 1 || x.c[H['nomor']]);
  const notes = L.rows.filter(x => !rows.includes(x)).map(x => Object.values(x.c).join(' '));
  return `<div class="block-head"><h2>Nomor darurat di China</h2></div><div class="cc-sos">${rows.map(x => {
      const num = (x.c[H['nomor']] || '').trim();
      return num ? `<a class="sos" href="tel:${esc(num.replace(/\s/g, ''))}"><b>${esc(num)}</b><span>${esc(x.c[H['layanan']])}</span></a>`
        : `<div class="sos empty-num"><b>–</b><span>${esc(x.c[H['layanan']])}</span><small>${esc(x.c[H['catatan']] || 'Isi nomornya di sheet')}</small></div>`;
    }).join('')}</div>${notes.concat(L.notes || []).map(n => `<p class="cc-note">${esc(n)}</p>`).join('')}`;
}

function ccOthers() {
  const C = cc(), skip = new Set(['A', 'B', 'G', 'H', 'I', 'J', 'K', 'L']);
  const secs = C.sections.filter(s => !skip.has(s.key) && !/^I2\./.test(s.title));
  if (!secs.length) return empty('Tidak ada bagian lain', '');
  return secs.map(sec => `<div class="block-head"><h2>${esc(sec.title.replace(/^[A-Z]\.\s*/, ''))}</h2></div>${sec.header ? ccTable(sec) : `<div class="card list cc-plain">${sec.rows.map(x => { const v = Object.values(x.c); return `<div>${v.map((t, i) => i === 0 ? `<strong>${linkify(t)}</strong>` : `<span>${linkify(t)}</span>`).join('')}</div>`; }).join('')}</div>`}`).join('');
}

async function ccSetStatus(r, next) {
  const C = cc(); let sec = null, x = null;
  C.sections.forEach(s => s.rows.forEach(y => { if (y.r === r) { sec = s; x = y; } }));
  if (!sec) return;
  const list = sec.allowed || ['Belum', 'Selesai'], cur = x.c[sec.statusCol] || list[0];
  const val = next || list[(list.indexOf(cur) + 1) % list.length], prev = x.c[sec.statusCol], prevDate = x.c[sec.dateCol];
  x.c[sec.statusCol] = val;
  if (sec.dateCol >= 0) { if (val === ccLast(sec)) x.c[sec.dateCol] = fD(today()); else delete x.c[sec.dateCol]; }
  render(); setBusy(true);
  try { await api('setCc', { row: r, expect: x.c[sec.itemCol], status: val }); }
  catch (e) { x.c[sec.statusCol] = prev; if (sec.dateCol >= 0) x.c[sec.dateCol] = prevDate; toast('Gagal menyimpan: ' + e.message, 'err'); if (e.code === 'STALE') refresh(true); }
  finally { setBusy(false); render(); }
}

/* ---------- tampilan 2027: Tahun · Bulan · Wawasan ---------- */
function v2027() {
  const tab = S.ytab || 'tahun';
  const seg = `<div class="seg ytabs" role="tablist">${[['tahun', 'Tahun'], ['bulan', 'Bulan'], ['285', '285 Hari'], ['cc', '长春'], ['wawasan', 'Wawasan']].map(([k, l]) => `<button role="tab" class="${tab === k ? 'on' : ''}" aria-selected="${tab === k}" data-act="ytab" data-v="${k}">${l}</button>`).join('')}</div>`;
  if (!S.data) return seg;
  if (tab === 'bulan') return seg + vBulan();
  if (tab === '285') return seg + v285();
  if (tab === 'cc') return seg + vCc();
  if (tab === 'wawasan') return seg + planChartBlock() + `<div class="v-wawasan">${vWawasan()}</div>`;
  return seg + vTahun();
}

const heatLvl = m => m <= 0 ? 0 : m < 30 ? 1 : m < 60 ? 2 : m < 120 ? 3 : 4;
function dayMins() {
  const M = model();
  if (!M.byDay) { M.byDay = {}; M.logs.forEach(l => M.byDay[l.date] = (M.byDay[l.date] || 0) + l.minutes); }
  return M.byDay;
}
function monthStats(ym) {
  const by = dayMins(), end = monthEnd(ym); let mins = 0, days = 0;
  for (let d = ym + '-01'; d <= end; d = addDays(d, 1)) if (by[d]) { mins += by[d]; days++; }
  return { mins, days };
}
function plannedIn(ym) {
  const P = planAll(), seen = new Set(), out = [];
  PROGS.forEach(p => P[p].forEach(x => { if (x.plan && x.plan.slice(0, 7) === ym && !seen.has(x.name)) { seen.add(x.name); out.push(Object.assign({ p }, x)); } }));
  return out.sort((a, b) => a.plan < b.plan ? -1 : 1);
}

function vTahun() {
  const td = today(), cur = td.slice(0, 7);
  const cards = Array.from({ length: 12 }, (_, i) => {
    const ym = '2027-' + pad(i + 1), [st, name] = stageOf(ym), end = monthEnd(ym);
    const plan = avgPct(end, 'plan'), started = ym <= cur, ms = milestones().filter(m => m.date.slice(0, 7) === ym);
    const items = plannedIn(ym), les = items.filter(x => x.kind === 'lesson').length, crs = items.filter(x => x.kind === 'course').length;
    const what = [les ? `${les} pelajaran HSK` : '', crs ? `${crs} kursus CFI` : ''].filter(Boolean).join(' · ') || (ym > goalDate().slice(0, 7) ? 'Hidup di Changchun' : 'Pengulangan & latihan');
    const ms_ = monthStats(ym);
    return `<button class="ymonth${ym === cur ? ' cur' : ''}${ym < cur ? ' past' : ''}" data-act="ymonth" data-v="${ym}" aria-label="${monthName(ym)} 2027: ${esc(name)}">
      <span class="ym-head"><b>${monthName(ym).slice(0, 3)}</b>${ym === cur ? '<em>sedang mekar</em>' : ms.length ? `<em class="mc-${ms[0].p}">${esc(ms[0].short)}</em>` : ''}</span>
      ${plantSVG(st, name)}
      <span class="ym-stage">${esc(name)}</span>
      <span class="ym-num">${ym > goalDate().slice(0, 7) ? '长春' : Math.round(plan * 100) + '%'}</span>
      <span class="ym-sub">${ym > goalDate().slice(0, 7) ? 'Tujuan tercapai' : 'target kesiapan akhir bulan'}</span>
      <span class="ym-what">${started && ms_.mins ? `${hrs(ms_.mins)} tercatat` : esc(what)}</span>
    </button>`;
  }).join('');

  // kisi 365 hari
  const yr = S.gridYear || (td < '2027-01-01' ? '2027' : td.slice(0, 4)), by = dayMins();
  let rows = '', tot = 0, active = 0;
  for (let m = 1; m <= 12; m++) {
    const ym = yr + '-' + pad(m), n = Number(monthEnd(ym).slice(8));
    let cells = '', mm = 0;
    for (let d = 1; d <= 31; d++) {
      if (d > n) { cells += '<i class="hc none"></i>'; continue; }
      const iso_ = ym + '-' + pad(d), v = by[iso_] || 0, ms = milesOn(iso_);
      mm += v; if (v) active++;
      cells += `<i class="hc l${heatLvl(v)}${iso_ > td ? ' fut' : ''}${iso_ === td ? ' now' : ''}${ms.length ? ' ms mc-' + ms[0].p : ''}" title="${fD(iso_, { day: 'numeric', month: 'short' })}${v ? ' · ' + dur(v) : ''}${ms.length ? ' · ' + ms.map(x => x.label).join(', ') : ''}"></i>`;
    }
    tot += mm;
    rows += `<button class="hrow-y" data-act="ymonth" data-v="${ym}" aria-label="${monthName(ym)} ${yr}: ${mm ? dur(mm) : 'belum ada sesi'}"><span class="hy-m">${monthName(ym).slice(0, 3)}</span><span class="hy-cells">${cells}</span><span class="hy-t">${mm ? nf(mm / 60, mm < 600 ? 1 : 0) + ' j' : ''}</span></button>`;
  }
  const years = ['2026', '2027'];
  return `<section class="block ycards-wrap">
      <div class="block-head"><h2>Dua belas bulan 2027</h2><span class="muted small">ketuk bulan untuk detail</span></div>
      <div class="ycards">${cards}</div>
      <p class="muted small-note">Persentase = target gabungan HSK, FMVA, dan FPAP di akhir bulan menurut minggu rencana di spreadsheet.</p>
    </section>
    <section class="block">
      <div class="block-head"><h2>Semua 365 hari</h2><div class="seg small">${years.map(y => `<button class="${y === yr ? 'on' : ''}" data-act="gridyear" data-v="${y}">${y}</button>`).join('')}</div></div>
      <div class="card pad ygrid">
        <p class="ygrid-sum">${active ? `<b>${nf(active)}</b> hari belajar · <b>${nf(tot / 60, 1)}</b> jam di ${yr}` : `Belum ada sesi di ${yr}. Setiap sesi yang dicatat mewarnai satu kotak.`}</p>
        ${rows}
        <div class="ylegend"><span>Sedikit</span>${[1, 2, 3, 4].map(l => `<i class="hc l${l}"></i>`).join('')}<span>Banyak</span><span class="ylegend-ms"><i class="hc ms mc-fmva"></i>Tonggak ujian</span></div>
      </div>
    </section>`;
}

function vBulan() {
  const td = today();
  const ym = S.calMonth || (td < '2027-01-01' ? td.slice(0, 7) : td.slice(0, 7));
  const yr = ym.slice(0, 4), [st, sname, sdesc] = stageOf(ym), first = ym + '-01', end = monthEnd(ym), n = Number(end.slice(8));
  const minYm = '2026-10', maxYm = '2027-12';
  const letters = Array.from({ length: 12 }, (_, i) => { const y = yr + '-' + pad(i + 1), ok = y >= minYm && y <= maxYm; return `<button class="ml${y === ym ? ' on' : ''}" ${ok ? `data-act="calm" data-v="${y}"` : 'disabled'} aria-label="${MONTHS_ID[i]} ${yr}">${MONTH_LETTER[i]}</button>`; }).join('');
  const h = habits(), by = dayMins(), M = model();
  // kalender Sen–Min
  const lead = (pd(first).getDay() + 6) % 7;
  let cells = '';
  for (let i = 0; i < lead; i++) cells += '<span class="cd blank"></span>';
  for (let d = 1; d <= n; d++) {
    const date = ym + '-' + pad(d), v = by[date] || 0, ms = milesOn(date), fut = date > td;
    const hv = h && date >= h.from && date <= td ? (h.checks[date] || []).length / h.list.length : null;
    cells += `<button class="cd${fut ? ' fut' : ''}${date === td ? ' now' : ''}${v ? ' has' : ''}" data-act="day" data-v="${date}" aria-label="${fD(date, { weekday: 'long', day: 'numeric', month: 'long' })}${v ? ', ' + dur(v) : ''}${ms.length ? ', ' + ms.map(x => x.label).join(', ') : ''}">
      <span class="cd-n">${d}</span>
      ${v ? `<span class="cd-m l${heatLvl(v)}">${v >= 60 ? nf(v / 60, 1) + 'j' : v + 'm'}</span>` : ''}
      ${ms.map(x => `<span class="cd-ms mc-${x.p}">${esc(x.short)}</span>`).join('')}
      ${hv != null ? `<span class="cd-h" style="--h:${Math.round(hv * 100)}%"></span>` : ''}
    </button>`;
  }
  // panel target bulan
  const items = plannedIn(ym), ms = milestones().filter(m => m.date.slice(0, 7) === ym), stat = monthStats(ym);
  const perP = PROGS.map(p => [p, M.mins(p, first, end)]);
  const plan = avgPct(end, 'plan'), real = avgPct(end > td ? td : end, 'done');
  const list = items.length ? items.map(x => `<li><span class="dot mc-${x.p.toLowerCase()}"></span><span class="tl-name">${esc(x.name)}</span><span class="tl-date">${fD(x.plan, { day: 'numeric', month: 'short' })}</span>${pill(x.status, x.kind === 'course' ? cstat(x.status) : x.status)}</li>`).join('')
    : '<li class="muted">Tidak ada pelajaran atau kursus yang dijadwalkan selesai bulan ini.</li>';
  let habitLine = '';
  if (h && ym >= h.from.slice(0, 7) && first <= td) {
    let done = 0, tot = 0;
    for (let d = first; d <= end && d <= td; d = addDays(d, 1)) { tot += h.list.length; done += (h.checks[d] || []).length; }
    habitLine = `<div><dt>Habit tercentang</dt><dd>${tot ? Math.round(done / tot * 100) : 0}%</dd></div>`;
  }
  return `<section class="mhead">
      <div class="mhead-nav">
        <button class="icon-btn small" ${ym > minYm ? `data-act="calm" data-v="${ymAdd(ym, -1)}"` : 'disabled'} aria-label="Bulan sebelumnya">‹</button>
        <div class="mletters">${letters}</div>
        <button class="icon-btn small" ${ym < maxYm ? `data-act="calm" data-v="${ymAdd(ym, 1)}"` : 'disabled'} aria-label="Bulan berikutnya">›</button>
      </div>
      <div class="mhead-body">
        <div><h2 class="mname">${monthName(ym)} <span>${yr}</span></h2><p class="mstage"><b>${esc(sname)}</b> ${esc(sdesc)}</p></div>
        ${plantSVG(st, sname)}
      </div>
    </section>
    <div class="mgrid">
      <section class="card cal">
        <div class="cal-dow">${['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min'].map(x => `<span>${x}</span>`).join('')}</div>
        <div class="cal-days">${cells}</div>
        <p class="cal-key"><span><i class="cd-m l2">45m</i> menit belajar</span>${h ? '<span><i class="cd-h key" style="--h:60%"></i> habit tercentang</span>' : ''}<span>Ketuk tanggal untuk detail</span></p>
      </section>
      <aside class="mside">
        <section class="card pad mtarget">
          <p class="mt-label">Target kesiapan akhir ${monthName(ym)}</p>
          <p class="mt-big">${Math.round(plan * 100)}%</p>
          <dl class="mt-dl">
            <div><dt>Nyata ${end > td ? 'hari ini' : 'akhir bulan'}</dt><dd>${first > td ? '–' : Math.round(real * 100) + '%'}</dd></div>
            <div><dt>Jam tercatat</dt><dd>${hrs(stat.mins)}</dd></div>
            <div><dt>Hari belajar</dt><dd>${nf(stat.days)} dari ${n}</dd></div>
            ${habitLine}
          </dl>
          ${stat.mins ? `<div class="mt-split">${perP.filter(x => x[1]).map(([p, m]) => `<span>${badge(p)} ${hrs(m)}</span>`).join('')}</div>` : ''}
        </section>
        <section class="card pad">
          <h3 class="mt-h">Jadwal selesai bulan ini</h3>
          ${ms.length ? `<ul class="tlist">${ms.map(m => `<li><span class="dot mc-${m.p}"></span><span class="tl-name"><b>${esc(m.label)}</b></span><span class="tl-date">${fD(m.date, { day: 'numeric', month: 'short' })}</span></li>`).join('')}</ul>` : ''}
          <ul class="tlist">${list}</ul>
        </section>
      </aside>
    </div>`;
}

function openDay(date) {
  const M = model(), h = habits(), td = today(), logs = M.logs.filter(l => l.date === date), ms = milesOn(date);
  const hOk = h && date >= h.from && date <= td && date.slice(0, 4) === String(h.year);
  const habitsHtml = hOk ? `<h3 class="mt-h">Habit</h3><div class="habits small">${h.list.map(x => { const on = hOn(h, date, x.idx); return `<button class="habit ${on ? 'on' : ''}" data-act="habit" data-idx="${x.idx}" data-date="${date}" aria-pressed="${on}"><span class="tick">${CHECK}</span><span class="habit-name">${esc(x.name)}</span></button>`; }).join('')}</div>` : '';
  S.dayOpen = date;
  openSheet(`
    <div class="sheet-head"><h2>${fD(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</h2><button type="button" class="icon-btn" data-act="close" aria-label="Tutup">✕</button></div>
    ${ms.map(m => `<p class="day-ms mc-${m.p}"><span class="dot mc-${m.p}"></span>${esc(m.label)}</p>`).join('')}
    <h3 class="mt-h">Sesi belajar ${logs.length ? '· ' + dur(logs.reduce((s, l) => s + l.minutes, 0)) : ''}</h3>
    ${logs.length ? `<div class="card list">${logs.map(logItem).join('')}</div>` : `<p class="muted">${date > td ? 'Tanggal ini belum tiba.' : 'Tidak ada sesi tercatat.'}</p>`}
    ${daily() && dayNo(date) >= 1 && dItem('md', dayNo(date)) ? `<h3 class="mt-h">Rencana 285 hari · hari ke-${dayNo(date)}</h3><div class="card mission-in">${date <= td ? missionRow('md', dItem('md', dayNo(date)), true) + missionRow('en', dItem('en', dayNo(date)), true) : missionRow('md', dItem('md', dayNo(date)), true).replace(/data-act="daily"/g, 'disabled') + missionRow('en', dItem('en', dayNo(date)), true).replace(/data-act="daily"/g, 'disabled')}</div>` : ''}
    ${habitsHtml}
    ${date <= td ? `<div class="sheet-actions"><button class="btn primary block" type="button" data-act="add" data-preset='${esc(JSON.stringify({ date }))}'>Catat sesi di tanggal ini</button></div>` : ''}`);
}

/* ---------- grafik rencana vs nyata ---------- */
function planChartBlock() {
  const P = S.planP || 'HSK', items = planAll()[P], td = today();
  const prog = model().prog[P];
  const dates = items.map(x => x.plan).filter(Boolean);
  const x0 = [S.data.cfg.planStart, S.data.mandarin.start, ...dates].filter(okDate).sort()[0] || addDays(td, -60);
  const x1 = [prog.target, ...dates, td].filter(okDate).sort().pop();
  const seg = `<div class="seg small">${PROGS.map(p => `<button class="${p === P ? 'on' : ''}" data-act="planp" data-v="${p}">${p}</button>`).join('')}</div>`;
  if (!items.length) return `<section class="block"><div class="block-head"><h2>Rencana vs nyata</h2>${seg}</div>${empty('Belum ada rencana', 'Isi minggu rencana di spreadsheet supaya garis rencana muncul.')}</section>`;
  const W = 340, H = 190, L = 34, R = 10, T = 14, B = 26, pw = W - L - R, ph = H - T - B, span = Math.max(1, diff(x1, x0));
  const X = d => L + clamp(diff(d, x0) / span) * pw, Y = v => T + ph - v * ph;
  const steps = key => {
    const ds = [...new Set(items.map(x => x[key]).filter(Boolean).map(d => d < x0 ? x0 : d))].sort();
    let p = `M${X(x0).toFixed(1)},${Y(pctBy(items, x0, key)).toFixed(1)}`, last = pctBy(items, x0, key);
    ds.forEach(d => { if (key === 'done' && d > td) return; const v = pctBy(items, d, key); p += ` H${X(d).toFixed(1)} V${Y(v).toFixed(1)}`; last = v; });
    p += ` H${X(key === 'done' ? (td < x1 ? td : x1) : x1).toFixed(1)}`;
    return p;
  };
  let g = '';
  [0, .25, .5, .75, 1].forEach(v => g += `<line class="grid" x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}"/><text class="tick" x="${L - 6}" y="${Y(v) + 3.5}" text-anchor="end">${v * 100}%</text>`);
  for (let ym = ymAdd(x0.slice(0, 7), 1); ym + '-01' <= x1; ym = ymAdd(ym, 1)) {
    const x = X(ym + '-01'), m = Number(ym.slice(5));
    if (span > 300 && m % 2 === 0) continue;
    g += `<line class="mtick" x1="${x}" x2="${x}" y1="${T + ph}" y2="${T + ph + 4}"/><text class="tick" x="${x}" y="${H - 8}" text-anchor="middle">${MONTH_LETTER[m - 1]}${m === 1 ? '<tspan class="yr-t"> ' + ym.slice(2, 4) + '</tspan>' : ''}</text>`;
  }
  const xt = X(td);
  g += `<line class="today-l" x1="${xt}" x2="${xt}" y1="${T}" y2="${T + ph}"/><text class="tick today-t" x="${xt}" y="${T - 4}" text-anchor="middle">hari ini</text>`;
  if (okDate(prog.target)) g += `<rect class="mile m-${P.toLowerCase()}" x="${X(prog.target) - 4}" y="${Y(1) - 4}" width="8" height="8" rx="1.5" transform="rotate(45 ${X(prog.target)} ${Y(1)})"/>`;
  g += `<path class="pl-plan" d="${steps('plan')}"/><path class="pl-real l-${P.toLowerCase()}" d="${steps('done')}"/>`;
  g += `<line class="hover-l" x1="0" x2="0" y1="${T}" y2="${T + ph}" style="display:none"/><rect class="hover-hit" x="${L}" y="${T}" width="${pw}" height="${ph}" fill="transparent"/>`;
  S.planCtx = { x0, x1, L, pw, items };
  const pv = pctBy(items, td, 'plan'), rv = pctBy(items, td, 'done'), gap = Math.round((rv - pv) * 100);
  return `<section class="block">
    <div class="block-head"><h2>Rencana vs nyata</h2>${seg}</div>
    <div class="card pad">
      <div class="legend-row"><span><span class="ln dash"></span>Rencana (dari minggu rencana)</span><span><span class="ln f-${P.toLowerCase()}"></span>Nyata</span></div>
      <svg class="chart plan-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Rencana ${Math.round(pv * 100)} persen, nyata ${Math.round(rv * 100)} persen hari ini">${g}</svg>
      <p class="readout" id="plan-readout"><strong>Hari ini</strong> rencana ${Math.round(pv * 100)}%, nyata ${Math.round(rv * 100)}% · ${gap >= 0 ? (gap ? 'unggul ' + gap + ' poin' : 'sesuai rencana') : 'tertinggal ' + (-gap) + ' poin'}</p>
    </div></section>`;
}
function planHover(ev) {
  const svg = ev.target.closest('.plan-chart'), c = S.planCtx;
  if (!svg || !c) return;
  const r = svg.getBoundingClientRect(), x = (ev.clientX - r.left) / r.width * 340;
  const f = clamp((x - c.L) / c.pw), d = addDays(c.x0, Math.round(f * diff(c.x1, c.x0)));
  const ln = svg.querySelector('.hover-l');
  ln.style.display = ''; ln.setAttribute('x1', x); ln.setAttribute('x2', x);
  const pv = pctBy(c.items, d, 'plan'), rv = d <= today() ? pctBy(c.items, d, 'done') : null;
  $('#plan-readout').innerHTML = `<strong>${fD(d)}</strong> rencana ${Math.round(pv * 100)}%${rv != null ? `, nyata ${Math.round(rv * 100)}%` : ''}`;
}


/* ---------- TIMER FOKUS ---------- */
/* Hitung mundur dari durasi di form. Disimpan sebagai jam mulai, jadi tetap benar walau aplikasi ditutup atau layar mati. */
const RING = 2 * Math.PI * 118;
let tTick = null, wakeLock = null;
const tNow = () => Date.now();
function tState() { return S.timer || (S.timer = LS.get('st.timer', null)); }
function tSave() { LS.set('st.timer', S.timer); }
function tElapsed(t) { return Math.max(0, ((t.pausedAt || tNow()) - t.start - t.paused) / 1000); }
function tLeft(t) { return Math.max(0, t.total - tElapsed(t)); }
const clock = sec => { sec = Math.ceil(sec); const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), x = sec % 60; return (h ? h + ':' + pad(m) : m) + ':' + pad(x); };

function readDraft() {
  const F = S.form;
  F.minutes = Number($('#f-min').value); F.date = $('#f-date').value; F.note = $('#f-note').value.trim();
  F.custom = $('#f-custom').value.trim(); F.topic = $('#f-topic').value;
  const sc = $('#f-score').value.trim();
  const bad = { topic: !F.topic || (F.topic === 'X' && !F.custom), min: !(F.minutes >= 1 && F.minutes <= 1440), date: !F.date || F.date > today(), score: sc !== '' && !(Number(sc) >= 0 && Number(sc) <= 100) };
  Object.keys(bad).forEach(k => $('#e-' + k).hidden = !bad[k]);
  if (Object.values(bad).some(Boolean)) return null;
  const sel = $('#f-topic'), label = F.topic === 'X' ? F.custom : sel.options[sel.selectedIndex].text.replace(/ ✓$/, '');
  return { draft: { program: F.program, topic: F.topic, custom: F.custom, activity: F.activity, status: F.status, date: F.date, score: sc, note: F.note }, label, minutes: Math.round(F.minutes) };
}

async function startTimer() {
  const r = readDraft();
  if (!r) return;
  S.timer = { draft: r.draft, label: r.label, program: r.draft.program, total: r.minutes * 60, start: tNow(), paused: 0, pausedAt: null, rang: false, mini: false };
  tSave(); closeSheet();
  try { if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission(); } catch (e) {}
  setTimeout(showTimer, 230);
}

function timerHTML(t) {
  const left = tLeft(t), done = left <= 0, frac = t.total ? left / t.total : 0, P = t.program.toLowerCase();
  return `<div class="tm-top">
      <button class="icon-btn" data-act="timer-mini" aria-label="Kecilkan timer"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 9l6 6 6-6"/></svg></button>
      <span class="tm-title">Timer fokus</span><span class="tm-sp"></span>
    </div>
    <div class="tm-what">${badge(t.program)}<strong>${esc(t.label)}</strong><span>${esc(ACT_LABEL[t.draft.activity] || t.draft.activity || '')}</span></div>
    <div class="tm-ring${done ? ' done' : ''}${t.pausedAt ? ' paused' : ''}">
      <svg viewBox="0 0 260 260" aria-hidden="true">
        <circle class="tm-track" cx="130" cy="130" r="118"/>
        <circle class="tm-arc f-${P}" id="tm-arc" cx="130" cy="130" r="118" stroke-dasharray="${RING.toFixed(1)}" stroke-dashoffset="${(RING * (1 - frac)).toFixed(1)}" transform="rotate(-90 130 130)"/>
        <g id="tm-head">${blossom(130, 12, 11, 1)}</g>
        <g class="tm-center-flower" transform="translate(0 0)">${done ? blossom(130, 82, 22, 1, 'big') : blossom(130, 82, 16, Math.max(0.05, 1 - frac))}</g>
      </svg>
      <div class="tm-center">
        <span class="tm-time" id="tm-time" role="timer" aria-live="off">${done ? 'Selesai' : clock(left)}</span>
        <span class="tm-sub" id="tm-sub">${done ? `${dur(t.total / 60)} fokus tercapai` : t.pausedAt ? 'dijeda' : `dari ${dur(t.total / 60)}`}</span>
      </div>
    </div>
    <div class="tm-actions">
      ${done ? `<button class="btn primary block" data-act="timer-log">Catat sesi ${dur(t.total / 60)}</button>`
    : `<button class="btn primary block" data-act="timer-pause">${t.pausedAt ? 'Lanjutkan' : 'Jeda'}</button>
         <button class="btn ghost block" data-act="timer-log">Selesai sekarang & catat</button>`}
      <button class="link tm-cancel" data-act="timer-cancel">${done ? 'Tutup tanpa mencatat' : 'Batalkan timer'}</button>
    </div>
    <p class="tm-note">${done ? '' : 'Layar dibiarkan menyala selama timer berjalan. Kalau aplikasi ditutup, waktunya tetap dihitung.'}</p>`;
}

function showTimer() {
  const t = tState(); if (!t) return;
  let el = $('#timer');
  if (!el) { el = document.createElement('section'); el.id = 'timer'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Timer fokus'); document.body.appendChild(el); }
  let mini = $('#timer-mini');
  if (!mini) { mini = document.createElement('button'); mini.id = 'timer-mini'; mini.dataset.act = 'timer-open'; document.body.appendChild(mini); }
  if (t.mini) { el.hidden = true; mini.hidden = false; document.body.classList.remove('lock'); }
  else { el.innerHTML = timerHTML(t); el.hidden = false; mini.hidden = true; document.body.classList.add('lock'); requestAnimationFrame(() => el.classList.add('in')); }
  tickTimer(); clearInterval(tTick); tTick = setInterval(tickTimer, 500);
  keepAwake(!t.pausedAt && tLeft(t) > 0);
}

function tickTimer() {
  const t = tState(); if (!t) return;
  const left = tLeft(t), frac = t.total ? left / t.total : 0;
  if (left <= 0 && !t.rang) { t.rang = true; tSave(); ring(t); if (!t.mini) $('#timer').innerHTML = timerHTML(t); keepAwake(false); }
  const time = $('#tm-time');
  if (time && left > 0) {
    time.textContent = clock(left);
    $('#tm-arc').setAttribute('stroke-dashoffset', (RING * (1 - frac)).toFixed(1));
    const a = (-90 + 360 * frac) * Math.PI / 180, head = $('#tm-head');
    head.setAttribute('transform', `translate(${(130 + Math.cos(a) * 118 - 130).toFixed(1)} ${(130 + Math.sin(a) * 118 - 12).toFixed(1)})`);
  }
  const mini = $('#timer-mini');
  if (mini && !mini.hidden) mini.innerHTML = `<span class="tmm-dot f-${t.program.toLowerCase()}"></span><b>${left > 0 ? clock(left) : 'Selesai'}</b><span>${esc(t.label)}</span>${t.pausedAt ? '<em>dijeda</em>' : ''}`;
  document.title = left > 0 && !t.pausedAt ? `${clock(left)} · Belajar` : 'Study Tracker';
}

/** Bunyi lembut tiga nada + getar + notifikasi (bila diizinkan). */
function ring(t) {
  try { navigator.vibrate && navigator.vibrate([250, 120, 250, 120, 500]); } catch (e) {}
  try {
    const A = new (window.AudioContext || window.webkitAudioContext)();
    [784, 988, 1175].forEach((f, i) => {
      const o = A.createOscillator(), g = A.createGain(), at = A.currentTime + i * 0.28;
      o.type = 'sine'; o.frequency.value = f; o.connect(g); g.connect(A.destination);
      g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(0.25, at + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, at + 0.9);
      o.start(at); o.stop(at + 1);
    });
  } catch (e) {}
  try {
    if ('Notification' in window && Notification.permission === 'granted' && navigator.serviceWorker)
      navigator.serviceWorker.ready.then(r => r.showNotification('Waktu fokus selesai 🌸', { body: `${dur(t.total / 60)} · ${t.label}. Buka aplikasi untuk mencatat sesinya.`, icon: 'icons/icon-192.png', tag: 'timer', vibrate: [250, 120, 250] }));
  } catch (e) {}
}

async function keepAwake(on) {
  try {
    if (on && 'wakeLock' in navigator && !wakeLock && document.visibilityState === 'visible') { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener('release', () => wakeLock = null); }
    if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch (e) {}
}

function hideTimer() {
  clearInterval(tTick); keepAwake(false); document.title = 'Study Tracker';
  const el = $('#timer'), mini = $('#timer-mini');
  if (el) { el.classList.remove('in'); setTimeout(() => el.remove(), 220); }
  if (mini) mini.remove();
  document.body.classList.remove('lock');
}

function timerAction(a) {
  const t = tState(); if (!t) return;
  if (a === 'timer-pause') {
    if (t.pausedAt) { t.paused += tNow() - t.pausedAt; t.pausedAt = null; } else t.pausedAt = tNow();
    tSave(); $('#timer').innerHTML = timerHTML(t); tickTimer(); keepAwake(!t.pausedAt);
  } else if (a === 'timer-mini') { t.mini = true; tSave(); $('#timer').classList.remove('in'); setTimeout(showTimer, 200); }
  else if (a === 'timer-open') { t.mini = false; tSave(); showTimer(); }
  else if (a === 'timer-cancel') {
    const box = $('.tm-actions');
    box.innerHTML = `<p class="confirm">Batalkan timer? Waktu ${dur(Math.max(1, tElapsed(t) / 60))} tidak dicatat.</p><button class="btn danger block" data-act="timer-cancel-yes">Ya, batalkan</button><button class="btn ghost block" data-act="timer-open">Kembali</button>`;
  } else if (a === 'timer-cancel-yes') { S.timer = null; LS.del('st.timer'); hideTimer(); toast('Timer dibatalkan.', ''); }
  else if (a === 'timer-log') {
    const minutes = Math.max(1, Math.round(Math.min(t.total, tElapsed(t)) / 60)), draft = Object.assign({}, t.draft, { minutes });
    S.timer = null; LS.del('st.timer'); hideTimer();
    setTimeout(() => openForm(null, null, draft), 240);
  }
}
document.addEventListener('visibilitychange', () => { const t = tState(); if (t && !document.hidden) { tickTimer(); keepAwake(!t.pausedAt && tLeft(t) > 0); } });

/* ---------- SETUP ---------- */
function vSetup() {
  return `<div class="setup">
    <div class="setup-mark" aria-hidden="true"><i></i><i></i><i></i></div>
    <h2>Sambungkan ke spreadsheet</h2>
    <p>Tempel kode sambungan dari menu <b>Study Tracker › Tampilkan kode akses</b> di Google Sheets. Cukup sekali di HP ini.</p>
    <form id="setup-form" novalidate>
      <label>URL aplikasi web Apps Script<textarea id="su-url" rows="3" placeholder="https://script.google.com/macros/s/…/exec" autocapitalize="off" autocomplete="off" spellcheck="false"></textarea></label>
      <label>Kode akses<input id="su-key" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Terisi otomatis jika menempel kode sambungan"></label>
      <p id="su-err" class="err" hidden></p>
      <button class="btn primary block" type="submit">Sambungkan</button>
    </form></div>`;
}
async function doSetup(ev) {
  ev.preventDefault();
  let url = $('#su-url').value.trim(), key = $('#su-key').value.trim();
  if (url.includes('|')) { const p = url.split('|'); url = p[0].trim(); key = (p[1] || '').trim() || key; }
  key = key.replace(/\s+/g, '');
  const err = $('#su-err');
  const fail = m => { err.textContent = m; err.hidden = false; };
  if (!/^https:\/\/script\.google\.com\/.+\/exec$/.test(url)) return fail('URL harus diawali https://script.google.com/ dan diakhiri /exec.');
  if (!key) return fail('Kode akses belum diisi.');
  err.hidden = true;
  S.conn = { url, key };
  setBusy(true);
  try {
    await api('load');
    LS.set('st.conn', S.conn);
    loadQuotes(true);
    toast('Tersambung ke "' + S.data.sheetName + '".', 'ok');
  } catch (e) {
    S.conn = null;
    fail(e.network ? 'Server Apps Script tidak menjawab. Biasanya karena akses deployment belum "Anyone", skrip belum diberi izin setelah kodenya diganti, atau URL-nya dari deployment lain. Tes: buka URL ini di jendela Incognito, harus muncul tulisan "Study Tracker API aktif".' : e.message);
  } finally { setBusy(false); if (S.conn) render(); }
}

/* ---------- render ---------- */
const TITLES = { beranda: 'Beranda', riwayat: 'Riwayat', silabus: 'Silabus & target', y27: 'Perjalanan 2027', habit: 'Habit tracker' };
function render() {
  const v = $('#view');
  document.body.classList.toggle('no-conn', !S.conn);
  $('#today').textContent = fD(today(), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  if (!S.conn) { $('#title').textContent = 'Study Tracker'; v.innerHTML = vSetup(); return; }
  $('#title').textContent = TITLES[S.view];
  $$('.nav-item').forEach(b => { const on = b.dataset.view === (S.view === 'habit' ? 'beranda' : S.view); b.classList.toggle('on', on); on ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'); });
  if (!S.data) { v.innerHTML = '<div class="skeleton"><i></i><i></i><i></i><p>Memuat data dari Google Sheets…</p></div>'; return; }
  const y = window.scrollY;
  v.className = 'view v-' + S.view;
  v.innerHTML = S.view === 'beranda' ? vBeranda() : S.view === 'riwayat' ? vRiwayat() : S.view === 'silabus' ? vSilabus() : S.view === 'habit' ? vHabit() : v2027();
  window.scrollTo(0, y);
  if (S.dScroll && S.view === 'y27' && S.ytab === '285') { S.dScroll = false; const t = $('#dnow'); if (t) requestAnimationFrame(() => t.scrollIntoView({ block: 'center' })); }
  chip();
}
function go(view) { if (view === 'wawasan') { view = 'y27'; S.ytab = 'wawasan'; } S.view = view; S.sel = -1; render(); window.scrollTo(0, 0); }

/* ---------- sheet (panel bawah) ---------- */
function openSheet(html) {
  const s = $('#sheet');
  s.innerHTML = `<div class="sheet-grab" aria-hidden="true"></div>` + html;
  s.hidden = false; $('#scrim').hidden = false;
  document.body.classList.add('lock');
  requestAnimationFrame(() => { s.classList.add('in'); $('#scrim').classList.add('in'); });
}
function closeSheet() {
  const s = $('#sheet');
  s.classList.remove('in'); $('#scrim').classList.remove('in');
  document.body.classList.remove('lock');
  S.form = null; S.dayOpen = null;
  setTimeout(() => { s.hidden = true; $('#scrim').hidden = true; s.innerHTML = ''; }, 220);
}

/* ---------- form catat sesi ---------- */
function topicOptions(P) {
  const M = model();
  const opt = (v, t) => `<option value="${esc(v)}">${esc(t)}</option>`;
  const grp = (label, arr) => arr.length ? `<optgroup label="${esc(label)}">${arr.join('')}</optgroup>` : '';
  if (P === 'HSK') {
    const lab = l => `${l.lesson}${l.title ? ' — ' + l.title : ''}${l.status === 'Selesai' ? ' ✓' : ''}`;
    const cont = M.lessons.filter(l => l.status === 'Proses').concat(M.lessons.filter(l => l.status === 'Belum').slice(0, 1));
    const used = new Set(cont.map(l => l.row));
    let h = grp('Lanjutkan', cont.map(l => opt('L:' + l.row, `${l.book} · ${lab(l)}`)));
    [...new Set(M.lessons.map(l => l.book))].forEach(b => h += grp(b, M.lessons.filter(l => l.book === b && !used.has(l.row)).map(l => opt('L:' + l.row, lab(l)))));
    h += grp('Topik umum', HSK_TOPICS.map(t => opt('T:' + t, t)));
    return h + opt('X', 'Topik lain (ketik sendiri)…');
  }
  const k = P === 'FMVA' ? 'rF' : 'rP';
  const cs = M.courses.filter(c => c[k]);
  const lab = c => `${c.name}${c.status === 'Done' ? ' ✓' : ''}`;
  const running = cs.filter(c => c.status === 'In progress');
  const planned = cs.filter(c => c.status !== 'Done' && c.status !== 'In progress' && c.week).sort((a, b) => a.week - b.week).slice(0, 4);
  const used = new Set(running.concat(planned).map(c => c.row));
  let h = grp('Sedang berjalan', running.map(c => opt('C:' + c.row, lab(c)))) + grp('Berikutnya di rencana', planned.map(c => opt('C:' + c.row, lab(c))));
  [['Core', 'Kursus wajib'], ['Elective', 'Elektif'], ['Exam', 'Ujian akhir'], ['Prep', 'Persiapan']].forEach(([r, t]) => h += grp(t, cs.filter(c => c[k] === r && !used.has(c.row)).map(c => opt('C:' + c.row, lab(c)))));
  return h;
}
function actList(P) { return (P === 'HSK' ? HSK_ACTS : (S.data.cfiActivities || [])).slice(); }

function openForm(preset, log, draft) {
  const last = LS.get('st.last', {});
  const F = S.form = { mode: log ? 'edit' : 'add', log: log || null, program: 'HSK', topic: '', custom: '', activity: '', minutes: 30, status: 'proses', date: today(), score: '', note: '' };
  if (log) {
    const M = model();
    F.date = log.date; F.minutes = log.minutes; F.activity = log.activity; F.note = log.note; F.score = log.score == null ? '' : log.score;
    if (log.kind === 'CFI') {
      const c = M.byName.get(log.topic);
      F.program = c && !c.rF ? 'FPAP' : 'FMVA'; F.topic = c ? 'C:' + c.row : '';
    } else {
      F.program = 'HSK';
      const l = M.lessons.find(x => x.book === log.book && x.lesson === log.lesson);
      if (l) F.topic = 'L:' + l.row; else if (HSK_TOPICS.includes(log.lesson)) F.topic = 'T:' + log.lesson; else { F.topic = 'X'; F.custom = log.lesson; }
    }
  } else {
    F.program = (preset && preset.program) || last.program || 'HSK';
    F.topic = (preset && preset.topic) || '';
    if (preset && okDate(preset.date) && preset.date <= today()) F.date = preset.date;
    if (last.minutes) F.minutes = last.minutes;
  }
  if (draft) Object.assign(F, draft);
  const chips = [15, 30, 45, 60, 90, 120];
  openSheet(`
    <form id="log-form" novalidate>
      <div class="sheet-head"><h2>${log ? 'Ubah sesi' : 'Catat sesi belajar'}</h2><button type="button" class="icon-btn" data-act="close" aria-label="Tutup">✕</button></div>
      <fieldset><legend>Jalur belajar</legend><div class="seg big" id="f-prog">${PROGS.map(p => `<button type="button" data-p="${p}">${p}</button>`).join('')}</div></fieldset>
      <label class="field">Modul / topik<select id="f-topic"></select></label>
      <label class="field" id="f-custom-wrap" hidden>Nama topik<input id="f-custom" type="text" maxlength="120" placeholder="Contoh: Latihan menulis hanzi" value="${esc(F.custom)}"></label>
      <p class="err" id="e-topic" hidden>Pilih atau isi topik dulu.</p>
      <fieldset><legend>Jenis aktivitas</legend><div class="chips" id="f-act"></div></fieldset>
      <fieldset><legend>Durasi</legend>
        <div class="chips" id="f-dur">${chips.map(c => `<button type="button" data-m="${c}">${c < 60 ? c + ' mnt' : (c / 60 + ' jam').replace('.', ',')}</button>`).join('')}</div>
        <label class="inline">Atau ketik<input id="f-min" type="number" inputmode="numeric" min="1" max="1440" step="1" value="${F.minutes}"><span>menit</span></label>
        <p class="err" id="e-min" hidden>Durasi harus antara 1 dan 1.440 menit.</p></fieldset>
      ${log ? '' : `<fieldset id="f-status-wrap"><legend>Status topik</legend><div class="seg" id="f-status"><button type="button" data-s="proses">Masih berjalan</button><button type="button" data-s="selesai">Selesai</button></div></fieldset>`}
      <div class="two">
        <label class="field">Tanggal<input id="f-date" type="date" max="${today()}" value="${F.date}"></label>
        <label class="field">Skor kuis (%)<input id="f-score" type="number" inputmode="decimal" min="0" max="100" placeholder="Opsional" value="${F.score}"></label>
      </div>
      <p class="err" id="e-date" hidden>Tanggal belum diisi atau berada di masa depan.</p>
      <p class="err" id="e-score" hidden>Skor harus antara 0 dan 100.</p>
      <label class="field">Catatan singkat<textarea id="f-note" rows="2" maxlength="500" placeholder="Apa yang dipelajari atau perlu diulang">${esc(F.note)}</textarea></label>
      <div class="sheet-actions">
        <button class="btn primary block" type="submit" id="f-save">${log ? 'Simpan perubahan' : draft ? `Simpan sesi ${dur(F.minutes)}` : 'Simpan sesi'}</button>
        ${log || draft ? '' : `<button class="btn ghost block timer-btn" type="button" data-act="timer-start"><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M9.5 2.5h5"/></svg>Mulai timer fokus</button>`}
        ${log ? '<button class="btn danger-ghost block" type="button" data-act="del-ask">Hapus sesi</button>' : ''}
      </div>
    </form>`);
  paintForm(true);
}
function paintForm(full) {
  const F = S.form;
  $$('#f-prog button').forEach(b => { const on = b.dataset.p === F.program; b.className = on ? 'on t-' + F.program.toLowerCase() : ''; b.setAttribute('aria-pressed', on); });
  if (full) {
    const sel = $('#f-topic');
    sel.innerHTML = topicOptions(F.program);
    const last = LS.get('st.last', {});
    const want = F.topic || (last.topics || {})[F.program] || '';
    if (want && $$('option', sel).some(o => o.value === want)) sel.value = want; else sel.selectedIndex = 0;
    F.topic = sel.value;
    const acts = actList(F.program);
    if (!acts.includes(F.activity)) F.activity = ((last.acts || {})[F.program] && acts.includes(last.acts[F.program])) ? last.acts[F.program] : acts[0];
    if (F.mode === 'edit' && F.log.activity && !acts.includes(F.log.activity) && F.log.kind === (F.program === 'HSK' ? 'HSK' : 'CFI')) { acts.unshift(F.log.activity); F.activity = F.log.activity; }
    $('#f-act').innerHTML = acts.map(a => `<button type="button" data-a="${esc(a)}">${esc(ACT_LABEL[a] || a)}</button>`).join('');
  }
  $('#f-custom-wrap').hidden = F.topic !== 'X';
  $$('#f-act button').forEach(b => { const on = b.dataset.a === F.activity; b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); });
  $$('#f-dur button').forEach(b => b.classList.toggle('on', Number(b.dataset.m) === Number(F.minutes)));
  $$('#f-status button').forEach(b => b.classList.toggle('on', b.dataset.s === F.status));
  const sw = $('#f-status-wrap');
  if (sw) sw.hidden = F.program === 'HSK' && !/^L:/.test(F.topic);
}
async function submitForm(ev) {
  ev.preventDefault();
  const F = S.form, M = model();
  F.minutes = Number($('#f-min').value); F.date = $('#f-date').value; F.note = $('#f-note').value.trim();
  F.custom = $('#f-custom').value.trim(); F.topic = $('#f-topic').value;
  const sc = $('#f-score').value.trim();
  const bad = {
    topic: !F.topic || (F.topic === 'X' && !F.custom),
    min: !(F.minutes >= 1 && F.minutes <= 1440),
    date: !F.date || F.date > today(),
    score: sc !== '' && !(Number(sc) >= 0 && Number(sc) <= 100)
  };
  Object.keys(bad).forEach(k => $('#e-' + k).hidden = !bad[k]);
  if (Object.values(bad).some(Boolean)) { const first = $('#log-form .err:not([hidden])'); if (first) first.scrollIntoView({ block: 'center', behavior: 'smooth' }); return; }
  const e = { program: F.program === 'HSK' ? 'HSK' : 'CFI', date: F.date, minutes: Math.round(F.minutes), activity: F.activity, note: F.note, score: sc === '' ? '' : Number(sc), status: F.mode === 'add' ? F.status : '' };
  if (e.program === 'CFI') {
    const c = M.courses.find(x => 'C:' + x.row === F.topic);
    e.course = c.name;
  } else if (/^L:/.test(F.topic)) {
    const l = M.lessons.find(x => 'L:' + x.row === F.topic);
    e.book = l.book; e.lesson = l.lesson; e.lessonRow = l.row;
  } else { e.book = ''; e.lesson = F.topic === 'X' ? F.custom : F.topic.slice(2); e.status = ''; }
  const last = LS.get('st.last', {});
  last.program = F.program; last.minutes = e.minutes;
  last.topics = Object.assign({}, last.topics, { [F.program]: F.topic === 'X' ? '' : F.topic });
  last.acts = Object.assign({}, last.acts, { [F.program]: F.activity });
  LS.set('st.last', last);
  const btn = $('#f-save'); btn.disabled = true; btn.textContent = 'Menyimpan…';
  setBusy(true);
  try {
    if (F.mode === 'edit') {
      await api('updateLog', { row: F.log.row, expect: { date: F.log.date, topic: F.log.kind === 'CFI' ? F.log.topic : F.log.lesson }, entry: e });
      toast('Perubahan tersimpan ke Google Sheets.', 'ok');
    } else {
      e.clientId = uid();
      try { await api('addLog', { entry: e }); toast(`Sesi ${dur(e.minutes)} tersimpan ke Google Sheets.`, 'ok'); const w = (S.data.warnings || []).find(x => /Habit Tracker/.test(x)); if (w) toast(w, 'err'); }
      catch (err) {
        if (!err.network) throw err;
        S.queue.push(e); LS.set('st.queue', S.queue); S.m = null;
        toast('Tidak ada koneksi. Sesi disimpan di HP dan dikirim otomatis saat online.', 'err');
      }
    }
    closeSheet();
  } catch (err) {
    toast('Gagal menyimpan: ' + err.message, 'err');
    btn.disabled = false; btn.textContent = F.mode === 'edit' ? 'Simpan perubahan' : 'Simpan sesi';
    if (err.code === 'STALE') { closeSheet(); refresh(true); }
  } finally { setBusy(false); render(); }
}
function askDelete() {
  const l = S.form.log;
  $('.sheet-actions').innerHTML = `<p class="confirm">Hapus sesi <b>${esc(l.topic)}</b> (${dur(l.minutes)}, ${fD(l.date)})? Baris ini juga terhapus dari spreadsheet dan tidak bisa dikembalikan dari aplikasi.</p>
    <button class="btn danger block" type="button" data-act="del-yes">Ya, hapus sesi</button><button class="btn ghost block" type="button" data-act="close">Batal</button>`;
}
async function doDelete() {
  const l = S.form.log;
  closeSheet();
  await run('deleteLog', { program: l.kind, row: l.row, expect: { date: l.date, topic: l.kind === 'CFI' ? l.topic : l.lesson } }, 'Sesi dihapus.');
}

/* ---------- ubah status silabus ---------- */
function openStatus(kind, row) {
  const M = model(), d = S.data;
  let title, sub, cur, opts, expect, preset = null;
  if (kind === 'course') {
    const c = M.courses.find(x => x.row === row);
    title = c.name; sub = `${c.hours ? nf(c.hours, 1) + ' jam materi' : 'Ujian'}${c.notes ? ' · ' + c.notes : ''}`; cur = c.status; expect = c.name;
    opts = ['Not started', 'In progress', 'Done', 'Retake'].map(s => [s, cstat(s)]);
    preset = { program: S.syl === 'HSK' ? (c.rF ? 'FMVA' : 'FPAP') : S.syl, topic: 'C:' + c.row };
    S.st = { kind, row, expect, status: cur, score: c.score, exam: c.rF === 'Exam' || c.rP === 'Exam' };
  } else if (kind === 'lesson') {
    const l = M.lessons.find(x => x.row === row);
    title = `${l.book} · ${l.lesson}`; sub = l.title || (l.week ? 'Rencana ' + l.week : ''); cur = l.status; expect = l.book + '|' + l.lesson;
    opts = ['Belum', 'Proses', 'Selesai'].map(s => [s, s]);
    preset = { program: 'HSK', topic: 'L:' + l.row };
    S.st = { kind, row, expect, status: cur };
  } else {
    const w = d.mandarin.weeks.find(x => x.row === row);
    title = `Minggu ${w.week}`; sub = w.focus; cur = w.status; expect = w.week;
    opts = ['Belum', 'Proses', 'Selesai', 'Lompat'].map(s => [s, s]);
    S.st = { kind, row, expect, status: cur };
  }
  openSheet(`
    <div class="sheet-head"><h2>${esc(title)}</h2><button type="button" class="icon-btn" data-act="close" aria-label="Tutup">✕</button></div>
    ${sub ? `<p class="muted">${esc(sub)}</p>` : ''}
    <fieldset><legend>Status</legend><div class="seg wrap" id="st-seg">${opts.map(o => `<button type="button" data-s="${esc(o[0])}" class="${o[0] === cur ? 'on' : ''}">${esc(o[1])}</button>`).join('')}</div></fieldset>
    <div id="st-done" class="two" ${kind === 'week' ? 'hidden' : ''}>
      <label class="field">Tanggal<input id="st-date" type="date" max="${today()}" value="${today()}"></label>
      ${kind === 'course' ? `<label class="field">Nilai ujian (%)<input id="st-score" type="number" inputmode="decimal" min="0" max="100" placeholder="Opsional" value="${S.st.score == null ? '' : S.st.score}"></label>` : ''}
    </div>
    <p class="muted small-note" id="st-hint"></p>
    <div class="sheet-actions">
      <button class="btn primary block" type="button" data-act="st-save">Simpan status</button>
      ${preset ? `<button class="btn ghost block" type="button" data-act="add" data-preset='${esc(JSON.stringify(preset))}'>Catat sesi untuk topik ini</button>` : ''}
    </div>`);
  paintStatus();
}
function paintStatus() {
  const st = S.st, done = st.status === 'Done' || st.status === 'Selesai';
  $$('#st-seg button').forEach(b => b.classList.toggle('on', b.dataset.s === st.status));
  if (st.kind !== 'week') $('#st-done').hidden = !(done || st.status === 'Proses');
  const sc = $('#st-score'), hint = $('#st-hint');
  let h = '';
  if (st.kind === 'course' && done && sc && sc.value !== '') {
    const min = st.exam ? 70 : 80;
    if (Number(sc.value) < min) h = `Nilai di bawah batas lulus ${min}%. Pilih "Ulang" kalau ujiannya perlu diulang.`;
  }
  hint.textContent = h;
}
async function saveStatus() {
  const st = S.st, date = $('#st-date') ? $('#st-date').value : '', sc = $('#st-score') ? $('#st-score').value.trim() : '';
  if (sc !== '' && !(Number(sc) >= 0 && Number(sc) <= 100)) return toast('Nilai harus antara 0 dan 100.', 'err');
  if (date && date > today()) return toast('Tanggal tidak boleh di masa depan.', 'err');
  closeSheet();
  await run('setStatus', { kind: st.kind, row: st.row, expect: st.expect, status: st.status, date: date || today(), score: sc === '' ? '' : Number(sc) }, 'Status tersimpan ke Google Sheets.');
}
async function cycleVocab(row) {
  const v = S.data.mandarin.vocab.find(x => x.row === row);
  const order = ['Belum', 'Review', 'Hafal'], next = order[(order.indexOf(v.status) + 1) % 3], prev = v.status;
  v.status = next; S.m = null; render();
  setBusy(true);
  try { await api('setStatus', { kind: 'vocab', row, expect: v.hanzi, status: next }); }
  catch (e) { const w = S.data.mandarin.vocab.find(x => x.row === row); if (w) w.status = prev; S.m = null; toast('Status kata gagal disimpan: ' + e.message, 'err'); }
  finally { setBusy(false); render(); }
}

/* ---------- pengaturan ---------- */
function openSettings() {
  const d = S.data;
  openSheet(`
    <div class="sheet-head"><h2>Pengaturan</h2><button type="button" class="icon-btn" data-act="close" aria-label="Tutup">✕</button></div>
    <div class="card list facts">
      <div><span>Spreadsheet tersambung</span><strong>${esc(d ? d.sheetName : '–')}</strong>${d ? `<small>${d.harian ? 'Menit Mandarin ikut ditulis ke tab Harian.' : 'Tab Harian tidak ada di file ini.'}</small>` : ''}</div>
      <div><span>Habit Tracker</span><strong>${d && d.habits ? esc(d.habits.error ? 'Bermasalah: ' + d.habits.error : d.habits.name + ' (' + d.habits.list.length + ' habit)') : 'Belum tersambung'}</strong>${d && !d.habits ? '<small>Di spreadsheet, buka menu Study Tracker lalu Sambungkan Habit Tracker.</small>' : ''}</div>
      <div><span>Quotes</span><strong>${S.quotes ? esc(S.quotes.name) + ' (' + S.quotes.zh.length + ' Mandarin, ' + S.quotes.en.length + ' Inggris)' : 'Belum tersambung'}</strong>${S.quotes ? '' : '<small>Di spreadsheet, buka menu Study Tracker lalu Sambungkan Quotes.</small>'}</div>
      ${d && d.warnings.length ? `<div><span>Catatan dari spreadsheet</span><strong>${d.warnings.map(esc).join('<br>')}</strong></div>` : ''}
      <div><span>Pasang di layar utama</span><small>Android (Chrome): menu ⋮ lalu "Tambahkan ke layar utama". iPhone (Safari): tombol Bagikan lalu "Tambahkan ke Layar Utama".</small></div>
    </div>
    ${S.quotes ? `<fieldset><legend>Urutan quote harian</legend>
      <div class="seg" id="q-mode"><button type="button" data-m="tahun" class="${S.qmode.mode !== 'mundur' ? 'on' : ''}">Hari dalam tahun</button><button type="button" data-m="mundur" class="${S.qmode.mode === 'mundur' ? 'on' : ''}">Hitung mundur</button></div>
      <label class="field" id="q-target-wrap" ${S.qmode.mode === 'mundur' ? '' : 'hidden'}>Tanggal target<input id="q-target" type="date" value="${esc(S.qmode.target || '')}"></label>
      <p class="muted small-note" id="q-hint"></p></fieldset>` : ''}
    <div class="sheet-actions">
      <button class="btn ghost block" type="button" data-act="reload">Muat ulang data</button>
      <button class="btn danger-ghost block" type="button" data-act="logout-ask">Putuskan sambungan di HP ini</button>
    </div>`);
  paintQMode();
}

function paintQMode() {
  const h = $('#q-hint'); if (!h) return;
  $$('#q-mode button').forEach(b => b.classList.toggle('on', b.dataset.m === S.qmode.mode));
  $('#q-target-wrap').hidden = S.qmode.mode !== 'mundur';
  const left = qLeft(), n = (S.quotes.zh.length || S.quotes.en.length);
  h.textContent = left == null ? 'Quote mengikuti tanggal: 1 Januari menampilkan Day 1.'
    : `Hari ini ${left >= 0 ? nf(left) + ' hari sebelum' : nf(-left) + ' hari setelah'} target, jadi tampil Day ${((n - left - 1) % n + n) % n + 1}. Day ${n} jatuh tepat di tanggal target.`;
  LS.set('st.qmode', S.qmode); S.qoff = { zh: 0, en: 0 };
  if (S.view === 'beranda') render();
}

/* ---------- event ---------- */
document.addEventListener('click', ev => {
  const el = ev.target.closest('[data-act]');
  if (ev.target.id === 'scrim') return closeSheet();
  const navb = ev.target.closest('.nav-item');
  if (navb) return go(navb.dataset.view);
  if (ev.target.closest('#fab')) return openForm();
  if (ev.target.closest('#btn-refresh')) return refresh();
  if (ev.target.closest('#btn-settings')) return openSettings();

  // kontrol di dalam form
  const F = S.form;
  if (F) {
    const b = ev.target.closest('button');
    if (b && b.closest('#f-prog')) { F.program = b.dataset.p; F.topic = ''; return paintForm(true); }
    if (b && b.closest('#f-act')) { F.activity = b.dataset.a; return paintForm(); }
    if (b && b.closest('#f-dur')) { F.minutes = Number(b.dataset.m); $('#f-min').value = F.minutes; return paintForm(); }
    if (b && b.closest('#f-status')) { F.status = b.dataset.s; return paintForm(); }
  }
  const qb = ev.target.closest('#q-mode button');
  if (qb) { S.qmode.mode = qb.dataset.m; return paintQMode(); }
  const sb = ev.target.closest('#st-seg button');
  if (sb) { S.st.status = sb.dataset.s; return paintStatus(); }

  if (!el) return;
  const a = el.dataset.act;
  if (a === 'add') { const p = el.dataset.preset ? JSON.parse(el.dataset.preset) : null; if (!$('#sheet').hidden) { closeSheet(); setTimeout(() => openForm(p), 240); } else openForm(p); }
  else if (a === 'edit') { const l = model().logs.find(x => x.id === el.dataset.id); if (l) openForm(null, l); }
  else if (a === 'close') closeSheet();
  else if (a === 'go') go(el.dataset.view);
  else if (a === 'syl') { S.syl = el.dataset.p; go('silabus'); }
  else if (a === 'toggle') { S.open[el.dataset.key] = !S.open[el.dataset.key]; render(); }
  else if (a === 'status') openStatus(el.dataset.kind, Number(el.dataset.row));
  else if (a === 'vocab') cycleVocab(Number(el.dataset.row));
  else if (a === 'habit') toggleHabit(Number(el.dataset.idx), el.dataset.date);
  else if (a === 'hmonth') { S.hmonth = el.dataset.v; render(); }
  else if (a === 'ytab') { S.ytab = el.dataset.v; if (S.ytab === '285') S.dScroll = true; render(); }
  else if (a === 'ymonth') { S.ytab = 'bulan'; S.calMonth = el.dataset.v; render(); window.scrollTo(0, 0); }
  else if (a === 'calm') { S.calMonth = el.dataset.v; render(); }
  else if (a === 'gridyear') { S.gridYear = el.dataset.v; render(); }
  else if (a === 'planp') { S.planP = el.dataset.v; render(); }
  else if (a === 'day') openDay(el.dataset.v);
  else if (a === 'timer-start') startTimer();
  else if (a === 'daily') toggleDaily(el.dataset.t, Number(el.dataset.n));
  else if (a === 'gocc') { S.view = 'y27'; S.ytab = 'cc'; S.ccTab = el.dataset.v || S.ccTab; render(); window.scrollTo(0, 0); }
  else if (a === 'cctab') { S.ccTab = el.dataset.v; render(); const b = $('.cc-tabs'); if (b) b.scrollIntoView({ block: 'nearest' }); }
  else if (a === 'ccfilter') { S.ccFilter = el.dataset.v; render(); }
  else if (a === 'ccst') ccSetStatus(Number(el.dataset.r));
  else if (a === 'cctoggle') { const r = Number(el.dataset.r), C = cc(); let sec; C.sections.forEach(s => s.rows.forEach(y => { if (y.r === r) sec = s; })); if (sec) { const L = sec.allowed || ['Belum', 'Selesai'], x = sec.rows.find(y => y.r === r); ccSetStatus(r, ccDone(sec, x) ? L[0] : L[L.length - 1]); } }
  else if (a === 'go285') { S.view = 'y27'; S.ytab = '285'; if (el.dataset.f) S.dfilter = el.dataset.f; S.dScroll = true; render(); }
  else if (a === 'dtrack') { S.dtrack = el.dataset.v; render(); }
  else if (a === 'dfilter') { S.dfilter = el.dataset.v; render(); }
  else if (a === 'djump') { const t = $('#dnow'); if (t) t.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  else if (/^timer-/.test(a)) timerAction(a);
  else if (a === 'q-next') { const k = el.dataset.k, n = (S.quotes[k] || []).length; if (n > 1) { S.qoff[k] += 1 + Math.floor(Math.random() * (n - 1)); render(); } }
  else if (a === 'hist') { S.hist[el.dataset.k] = el.dataset.v; render(); }
  else if (a === 'dist') { S.dist = Number(el.dataset.v); render(); }
  else if (a === 'trend') { S.trend = el.dataset.v; S.sel = -1; render(); }
  else if (a === 'bar') { const i = Number(el.dataset.i); S.sel = S.sel === i ? -1 : i; render(); }
  else if (a === 'del-ask') askDelete();
  else if (a === 'del-yes') doDelete();
  else if (a === 'st-save') saveStatus();
  else if (a === 'reload') { closeSheet(); refresh(); }
  else if (a === 'logout-ask') { $('.sheet-actions').innerHTML = `<p class="confirm">Putuskan sambungan? Data di spreadsheet tetap aman. Untuk memakai lagi, tempel ulang kode sambungan.</p><button class="btn danger block" type="button" data-act="logout">Ya, putuskan</button><button class="btn ghost block" type="button" data-act="close">Batal</button>`; }
  else if (a === 'logout') { ['st.conn', 'st.data', 'st.queue', 'st.last', 'st.quotes'].forEach(LS.del); S.conn = null; S.data = null; S.queue = []; S.m = null; S.quotes = null; closeSheet(); render(); }
});
document.addEventListener('keydown', ev => {
  if (ev.key === 'Escape' && !$('#sheet').hidden) closeSheet();
  if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.dataset && ev.target.dataset.act === 'bar') { ev.preventDefault(); ev.target.dispatchEvent(new MouseEvent('click', { bubbles: true })); }
});
document.addEventListener('submit', ev => {
  if (ev.target.id === 'log-form') submitForm(ev);
  else if (ev.target.id === 'setup-form') doSetup(ev);
});
document.addEventListener('input', ev => {
  const id = ev.target.id;
  if (id === 'hist-q') { S.hist.q = ev.target.value; $('#hist-list').innerHTML = histList(); }
  else if (id === 'f-min' && S.form) { S.form.minutes = Number(ev.target.value); paintForm(); }
  else if (id === 'st-score') paintStatus();
  else if (id === 'su-url' && ev.target.value.includes('|')) { const p = ev.target.value.split('|'); ev.target.value = p[0].trim(); $('#su-key').value = (p[1] || '').trim(); }
});
document.addEventListener('change', ev => {
  const id = ev.target.id, v = ev.target.value;
  if (id === 'hist-period') { S.hist.period = v; render(); }
  else if (id === 'hist-status') { S.hist.status = v; render(); }
  else if (id === 'hist-from') { S.hist.from = v; render(); }
  else if (id === 'hist-to') { S.hist.to = v; render(); }
  else if (id === 'q-target') { S.qmode.target = v; paintQMode(); }
  else if (id === 'f-topic' && S.form) { S.form.topic = v; paintForm(); if (v === 'X') $('#f-custom').focus(); }
});
document.addEventListener('pointermove', ev => { if (ev.target.closest && ev.target.closest('.plan-chart')) planHover(ev); });
window.addEventListener('online', () => refresh(true));
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.conn && Date.now() - (S.lastLoad || 0) > 5 * 60e3) { S.lastLoad = Date.now(); refresh(true); } });

/* ---------- mulai ---------- */
render();
if (S.conn) { S.lastLoad = Date.now(); refresh(true); }
if (S.conn && tState()) showTimer();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();

import { app, h, api, toast, timer, options, board, header, syncClock, subscribe, qmedia, renderInto } from './common.js';

const id = location.pathname.split('/').pop();
let shown = null, data = null, picked = null, busy = false, flags = '';

async function load(next = false) {
  try {
    data = await api(next ? `friend/${id}/next` : `friend/${id}`, next ? { body: {} } : {});
    syncClock(data.now); picked = null; render();
  } catch (e) {
    if (e.status === 404) app.replaceChildren(...header(), h('section', { class: 'card center' }, h('p', { class: 'qtext' }, e.message)));
    else toast(e.message);
  }
}

async function send() {
  busy = true; render();
  try {
    const out = await api(`friend/${id}/answer`, { body: { questionId: data.question.id, choice: picked } });
    toast(out.late ? 'נגמר הזמן, התשובה לא נספרה' : 'התשובה נשמרה');
  } catch (e) { toast(e.message); }
  busy = false;
  await load(true);
}

function render() {
  const parts = [...header(), h('p', { class: 'center' }, `היי ${data.name} 👋`)];
  const card = (...c) => h('section', { class: 'card gold-frame' }, ...c);
  if (data.results) {
    parts.push(card(h('h2', {}, '👥 דירוג החברים'), board(data.results.board)),
      h('section', { class: 'card' }, h('h2', {}, 'התשובות שלך'), data.results.mine.map((m) => h('div', { class: 'item' },
        h('b', {}, m.text),
        h('span', {}, `${m.ok ? '✅' : '❌'} ענית: ${m.your ?? 'לא ענית'}`),
        h('span', { class: 'muted' }, `התשובה הנכונה: ${m.correct ?? '—'}`)))));
  } else if (data.done) {
    parts.push(card(h('p', { class: 'qtext' }, 'סיימת! 🏆'), h('p', { class: 'center' }, 'התשובות נשמרו. התוצאות יופיעו כאן אחרי ששי יחשוף אותן.')));
  } else if (!data.open) {
    parts.push(card(h('p', { class: 'qtext' }, 'המשחק לחברים סגור כרגע'), h('p', { class: 'center muted' }, 'אפשר להשאיר את העמוד פתוח.')));
  } else if (!data.question) {
    parts.push(card(
      h('p', { class: 'center' }, `${data.total} שאלות. עונים פעם אחת בלבד, ואי אפשר לשנות תשובה אחרי השליחה.`),
      data.timed ? h('p', { class: 'center muted' }, 'לכל שאלה יש טיימר, והוא ממשיך לרוץ גם אם יוצאים מהעמוד.') : null,
      h('button', { class: 'btn primary big', onclick: () => load(true) }, data.started ? 'להמשיך' : 'מתחילים!')));
  } else {
    const q = data.question;
    const fresh = shown !== q.id;
    shown = q.id;
    parts.push(card(
      h('p', { class: 'center muted' }, `${q.category} · שאלה ${q.number} מתוך ${data.total}`),
      q.endsAt ? timer(q.endsAt, q.time, () => setTimeout(() => load(), 1000)) : null,
      qmedia(q),
      h('p', { class: 'qtext' }, q.text),
      options(q.options, { images: q.optionImages, animate: fresh, selected: picked, onPick: busy ? null : (i) => { picked = i; render(); } }),
      h('button', { class: 'btn primary big', disabled: picked === null || busy, onclick: send }, 'שליחת תשובה')));
  }
  renderInto(app, parts);
}

await load();
// רענון אוטומטי כשהמנהל פותח, סוגר או חושף
subscribe((s) => {
  const now = `${s.friendsOpen}|${!!s.friendsBoard}`;
  if (flags && now !== flags) load();
  flags = now;
});

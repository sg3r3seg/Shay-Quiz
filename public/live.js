import { app, h, api, toast, subscribe, timer, options, board, header, remaining, qmedia, renderInto, confetti } from './common.js';

const KEY = 'shayquiz-viewer';
const store = {
  get: () => { try { return localStorage.getItem(KEY); } catch { return null; } },
  set: (v) => { try { v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY); } catch { /* מצב פרטי */ } },
};
let shownQ = null, celebrated = null;
let token = store.get(), state = null, me = null, picked = null, pickedFor = null, sending = false, lastKey = '';

async function refreshMe() {
  if (!token) return;
  try { me = await api('me', { headers: { 'x-viewer-token': token } }); }
  catch (e) { if (e.status === 401) { token = null; me = null; store.set(null); } }
}

function joinScreen() {
  const input = h('input', { placeholder: 'הכניסו את השם שלכם', maxLength: 24, autocomplete: 'nickname', 'aria-label': 'הכניסו את השם שלכם' });
  const submit = async (e) => {
    e.preventDefault();
    try {
      const out = await api('join', { body: { name: input.value } });
      token = out.token; store.set(token);
      await refreshMe(); render(true);
    } catch (err) { toast(err.message); }
  };
  return h('form', { class: 'card gold-frame', onsubmit: submit },
    h('h2', { class: 'center' }, 'ברוכים הבאים ל-SHAY QUIZ'), input,
    h('button', { class: 'btn primary big', disabled: !state.open }, state.open ? 'כניסה למשחק' : 'המשחק עדיין סגור'));
}

function questionCard() {
  const q = state.question;
  if (pickedFor !== q.id) { picked = null; pickedFor = q.id; }
  const sent = me.choice !== null;
  const over = state.phase === 'revealed' || !remaining(state.endsAt);
  const send = async () => {
    sending = true; render(true);
    try { await api('vote', { body: { questionId: q.id, choice: picked }, headers: { 'x-viewer-token': token } }); }
    catch (e) { toast(e.message); }
    sending = false; await refreshMe(); render(true);
  };
  const fresh = shownQ !== q.id;
  shownQ = q.id;
  if (state.phase === 'revealed' && me.result?.correct && celebrated !== q.id) { celebrated = q.id; confetti(); }
  let message = null;
  if (state.phase === 'revealed') {
    message = me.result?.correct ? `✅ תשובה נכונה! +${me.result.points} נקודות` : sent ? '❌ לא הפעם' : 'לא נשלחה תשובה';
  } else if (sent) message = '✔ התשובה נשלחה! מחכים לחשיפה...';
  else if (over) message = '⏰ נגמר הזמן';
  return h('section', { class: `card gold-frame${fresh ? ' enter' : ''}` },
    h('p', { class: 'center muted' }, `${q.category} · שאלה ${q.number} מתוך ${q.total}`),
    state.phase === 'question' ? timer(state.endsAt, q.time, () => render(true)) : null,
    qmedia(q),
    h('p', { class: 'qtext' }, q.text),
    options(q.options, {
      images: q.optionImages, animate: fresh,
      selected: sent ? me.choice : picked,
      correct: q.correct,
      onPick: sent || over || sending ? null : (i) => { picked = i; render(true); },
    }),
    !sent && !over ? h('button', { class: 'btn primary big', disabled: picked === null || sending, onclick: send }, 'שליחת תשובה') : null,
    message ? h('p', { class: 'center qtext', role: 'status' }, message) : null);
}

function render(force) {
  if (!state) return;
  // לא מציירים מחדש (ולא מאפסים את שדה השם) אם לא השתנה כלום
  const key = JSON.stringify([!!token, state.open, state.phase, state.question?.id, state.showLeaderboard, me, token && (state.showLeaderboard || state.phase === 'revealed') ? state.leaderboard : null]);
  if (!force && key === lastKey) return;
  lastKey = key;
  const parts = [...header()];
  if (!token || !me) parts.push(joinScreen());
  else {
    parts.push(h('p', { class: 'center' }, `${me.name} · ${me.points} נקודות · מקום ${me.rank}`));
    if (state.question) parts.push(questionCard());
    else parts.push(h('section', { class: 'card center' }, h('p', { class: 'qtext' }, state.open ? 'מחכים לשאלה הבאה...' : 'המשחק סגור כרגע')));
    if (state.showLeaderboard || state.phase === 'revealed') {
      parts.push(h('section', { class: 'card' }, h('h2', {}, '📺 דירוג הצופים'), board(state.leaderboard)));
    }
  }
  renderInto(app, parts);
}

let chain = Promise.resolve();
subscribe((s) => {
  chain = chain.then(async () => {
    const changedQ = !state || state.question?.id !== s.question?.id || state.phase !== s.phase || state.open !== s.open;
    // אחרי איפוס משחק הזיהוי הישן כבר לא קיים
    const reset = token && state && s.counts.viewers < state.counts.viewers;
    state = s;
    if (token && (changedQ || reset || !me)) await refreshMe();
    render(false);
  });
});

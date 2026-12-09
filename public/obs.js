import { app, h, subscribe, timer, options, board, qmedia, renderInto } from './common.js';

// ?transparent=1 לרקע שקוף
if (new URLSearchParams(location.search).get('transparent')) document.body.style.background = 'transparent';
let last = '', shownQ = null;

subscribe((s) => {
  const key = JSON.stringify({ ...s, now: 0, counts: { ...s.counts, answered: 0 } });
  if (key === last) {
    const a = document.getElementById('answered');
    if (a) a.textContent = `ענו: ${s.counts.answered}`;
    return;
  }
  last = key;
  const q = s.question, show = s.obs;
  const full = s.showLeaderboard;
  const fresh = shownQ !== q?.id;
  const main = h('div', { class: `obs-main${fresh ? ' enter' : ''}` });
  shownQ = q?.id;
  if (full) {
    main.append(h('div', { class: 'card' }, h('h2', {}, '📺 דירוג הצופים'), board(s.leaderboard)));
    if (s.friendsBoard) main.append(h('div', { class: 'card' }, h('h2', {}, '👥 דירוג החברים'), board(s.friendsBoard.slice(0, 10))));
  } else if (q) {
    main.append(h('p', { class: 'center muted' }, `${q.category} · שאלה ${q.number} מתוך ${q.total}`));
    if (show.timer && s.phase === 'question') main.append(timer(s.endsAt, q.time));
    if (show.question) main.append(...qmedia(q, { autoplay: true }), h('p', { class: 'qtext' }, q.text));
    if (show.options) main.append(options(q.options, { correct: q.correct, votes: q.votes, images: q.optionImages, animate: fresh }));
    main.append(h('p', { class: 'center muted', id: 'answered' }, `ענו: ${s.counts.answered}`));
  } else {
    main.append(h('p', { class: 'qtext' }, 'מי מכיר את שי יותר טוב?'),
      h('p', { class: 'center' }, `הצטרפו: ${location.host}/live`),
      h('p', { class: 'center muted' }, `${s.counts.viewers} צופים כבר בפנים`));
  }
  renderInto(app, [h('div', { class: 'obs' },
    show.title ? h('h1', { class: 'logo' }, 'SHAY QUIZ') : null,
    h('div', { class: 'obs-body' }, main,
      show.leaderboard && !full ? h('aside', { class: 'card' }, h('h2', {}, '🏆 מובילים'), board(s.leaderboard.slice(0, 8))) : null))]);
});

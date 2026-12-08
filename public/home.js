import { app, h, subscribe, board, header } from './common.js';

const status = h('span', { class: 'badge' }, '...');
const nViewers = h('b', {}, '0'), nFriends = h('b', {}, '0');
const results = h('section', { class: 'card', hidden: true });
const friendsHelp = h('p', { class: 'center muted', hidden: true }, 'חברים של שי נכנסים דרך הקישור האישי ששי שלח להם בוואטסאפ.');

app.append(
  ...header(),
  h('p', { class: 'center' }, '“הגיע הזמן לבדוק מי באמת מכיר את שי!”'),
  h('p', { class: 'center' }, 'סטטוס המשחק: ', status),
  h('div', { class: 'stats' },
    h('div', { class: 'stat' }, nFriends, '👥 חברים שמשחקים'),
    h('div', { class: 'stat' }, nViewers, '📺 צופים בלייב')),
  h('a', { class: 'btn primary big', href: '/live' }, 'הצטרפות למשחק'),
  h('div', { class: 'grid2' },
    h('button', { class: 'btn big', onclick: () => { friendsHelp.hidden = false; } }, '👥 חברים של שי'),
    h('a', { class: 'btn big', href: '/live' }, '📺 הצופים בלייב')),
  friendsHelp,
  results,
);

subscribe((s) => {
  status.textContent = s.open ? 'פתוח' : 'סגור';
  status.className = `badge ${s.open ? 'on' : 'off'}`;
  nViewers.textContent = s.counts.viewers;
  nFriends.textContent = s.counts.friends;
  results.hidden = !s.friendsBoard;
  if (s.friendsBoard) results.replaceChildren(h('h2', {}, '👥 דירוג החברים'), board(s.friendsBoard));
});

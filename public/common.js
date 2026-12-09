export const app = document.getElementById('app');

// בניית DOM בטוחה: טקסט תמיד נכנס כטקסט, לא כ-HTML
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k in el && k !== 'list') el[k] = v;
    else el.setAttribute(k, v);
  }
  el.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return el;
}

export async function api(path, { body, headers = {} } = {}) {
  const res = await fetch(`/api/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || 'שגיאה'), { status: res.status });
  return data;
}

let toastTimer;
export function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3200);
}

// הפרש בין שעון השרת לשעון המכשיר
let offset = 0;
export const syncClock = (serverNow) => { offset = serverNow - Date.now(); };
export const remaining = (endsAt) => Math.max(0, endsAt - (Date.now() + offset));

export function subscribe(fn) {
  const es = new EventSource('/api/events');
  es.onmessage = (e) => { const s = JSON.parse(e.data); syncClock(s.now); fn(s); };
  return es;
}

export function timer(endsAt, seconds, onEnd) {
  const bar = h('div'), num = h('b');
  const el = h('div', { class: 'timer', role: 'timer' }, num, h('div', { class: 'bar' }, bar));
  let wasConnected = false;
  const tick = () => {
    wasConnected ||= el.isConnected;
    if (wasConnected && !el.isConnected) return clearInterval(id);
    const left = remaining(endsAt);
    num.textContent = Math.ceil(left / 1000);
    bar.style.width = `${Math.min(100, left / (seconds * 10))}%`;
    el.classList.toggle('low', left <= 5000);
    if (!left) { clearInterval(id); onEnd?.(); }
  };
  const id = setInterval(tick, 200);
  tick();
  return el;
}

// אלמנטי קול נשמרים כדי שהניגון לא ייפסק כשהמסך מצויר מחדש
const audios = new Map();
export function renderInto(root, nodes) {
  const playing = [...audios.values()].filter((a) => !a.paused && !a.ended);
  root.replaceChildren(...nodes);
  playing.forEach((a) => a.play().catch(() => {}));
}
export function qmedia(q, { autoplay = false } = {}) {
  const out = [];
  if (q.image) out.push(h('img', { class: 'qimg', src: `/media/${q.image}`, alt: '' }));
  else if (q.emoji) out.push(h('div', { class: 'qemoji', 'aria-hidden': 'true' }, q.emoji));
  if (q.audio) {
    if (!audios.has(q.audio)) audios.set(q.audio, h('audio', { controls: true, preload: 'auto', src: `/media/${q.audio}`, autoplay, class: 'qaudio' }));
    out.push(audios.get(q.audio));
  }
  return out;
}
export function confetti() {
  const colors = ['#d9b04c', '#fbe6a2', '#ffffff', '#2fbf71'];
  for (let i = 0; i < 40; i++) {
    const p = h('i', { class: 'confetti', style: `left:${Math.random() * 100}vw;background:${colors[i % 4]};animation-delay:${Math.random() * 0.6}s;animation-duration:${1.8 + Math.random()}s` });
    document.body.append(p);
    setTimeout(() => p.remove(), 3500);
  }
}

const LETTERS = ['א', 'ב', 'ג', 'ד'];
export function options(list, { selected = null, correct, votes, onPick, images, animate = false } = {}) {
  return h('div', { class: `options${animate ? ' anim' : ''}` }, list.map((text, i) => {
    let cls = 'option';
    if (selected === i) cls += ' selected';
    if (correct === i) cls += ' correct';
    else if (correct !== undefined && selected === i) cls += ' wrong';
    return h('button', { class: cls, type: 'button', disabled: !onPick, 'aria-pressed': String(selected === i), onclick: () => onPick(i) },
      h('i', {}, LETTERS[i]), images?.[i] ? h('img', { src: `/media/${images[i]}`, alt: '' }) : null, h('span', {}, text), votes ? h('b', {}, String(votes[i])) : null);
  }));
}

export function board(rows, empty = 'עדיין אין משתתפים') {
  if (!rows?.length) return h('p', { class: 'muted center' }, empty);
  return h('div', { class: 'table-wrap' }, h('table', {},
    h('thead', {}, h('tr', {}, ['מקום', 'שם', 'נכונות', 'ניקוד', 'הצלחה'].map((t) => h('th', {}, t)))),
    h('tbody', {}, rows.map((r) => h('tr', { class: r.rank === 1 && r.points > 0 ? 'top' : '' },
      h('td', {}, String(r.rank)), h('td', {}, r.name), h('td', {}, String(r.correct)),
      h('td', {}, String(r.points)), h('td', {}, `${r.percent}%`))))));
}

export const header = () => [h('h1', { class: 'logo' }, 'SHAY QUIZ'), h('p', { class: 'sub' }, 'מי מכיר את שי יותר טוב?')];

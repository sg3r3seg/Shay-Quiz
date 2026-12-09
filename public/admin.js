import { app, h, api, toast, subscribe, timer, options, board, syncClock, qmedia, renderInto } from './common.js';

const KEY = 'shayquiz-admin';
const session = {
  get: () => { try { return sessionStorage.getItem(KEY); } catch { return null; } },
  set: (v) => { try { v ? sessionStorage.setItem(KEY, v) : sessionStorage.removeItem(KEY); } catch { /* ignore */ } },
};
let token = session.get(), data = null, tab = 'game', editing = null, es = null;
const auth = () => ({ Authorization: `Bearer ${token}` });

async function call(path, body) {
  try {
    data = await api(`admin/${path}`, { body, headers: auth() });
    syncClock(data.public.now);
    return true;
  } catch (e) {
    if (e.status === 401) logout();
    toast(e.message);
    return false;
  }
}
const act = async (path, body = {}, question) => {
  if (question && !confirm(question)) return;
  if (await call(path, body)) render();
};
const btn = (label, onclick, cls = '', disabled = false) => h('button', { class: `btn ${cls}`, type: 'button', onclick, disabled }, label);

function logout() { token = null; session.set(null); es?.close(); es = null; loginScreen(); }

function loginScreen() {
  const pass = h('input', { type: 'password', placeholder: 'סיסמת מנהל', autocomplete: 'current-password', 'aria-label': 'סיסמת מנהל' });
  app.replaceChildren(h('h1', { class: 'logo' }, 'SHAY QUIZ'), h('form', {
    class: 'card gold-frame',
    onsubmit: async (e) => {
      e.preventDefault();
      try { token = (await api('admin/login', { body: { password: pass.value } })).token; session.set(token); start(); }
      catch (err) { toast(err.message); }
    },
  }, h('h2', { class: 'center' }, 'פאנל ניהול'), pass, h('button', { class: 'btn primary big' }, 'כניסה')));
}

// ---------- לשוניות ----------
function gameTab() {
  const g = data.game, p = data.public, s = data.stats;
  const q = p.question;
  const stat = (n, label) => h('div', { class: 'stat' }, h('b', {}, String(n)), label);
  return [
    h('div', { class: 'stats' }, stat(s.friends, 'חברים שהשתתפו'), stat(s.viewers, 'צופים'), stat(s.questions, 'שאלות'),
      stat(s.answers, 'תשובות שהתקבלו'), stat(g.open ? 'פתוח' : 'סגור', 'מצב המשחק')),
    h('section', { class: 'card gold-frame' }, h('h2', {}, '📺 הלייב'),
      h('div', { class: 'row' },
        g.open ? btn('סגירת המשחק', () => act('action/close'), 'danger') : btn('פתיחת המשחק', () => act('action/open'), 'primary'),
        btn('▶ שאלה הבאה', () => act('action/next'), 'primary', !g.open || p.phase === 'question'),
        btn('👁 חשיפת תשובה', () => act('action/reveal'), 'primary', p.phase !== 'question'),
        btn('■ עצירה', () => act('action/stop'), '', !q),
        btn(g.showLeaderboard ? 'הסתרת טבלה' : '🏆 הצגת טבלה', () => act('action/leaderboard'))),
      q ? [
        h('p', { class: 'muted' }, `שאלה ${q.number} · ${q.category} · `, h('span', { id: 'answered' }, `ענו: ${p.counts.answered}`)),
        p.phase === 'question' ? timer(p.endsAt, q.time) : null,
        qmedia(q),
        h('p', { class: 'qtext' }, q.text),
        options(q.options, { correct: q.correct, votes: q.votes, images: q.optionImages }),
      ] : h('p', { class: 'muted' }, 'אין שאלה בשידור')),
    h('section', { class: 'card' }, h('h2', {}, '👥 משחק החברים'),
      h('p', { class: 'muted small' }, 'החברים עונים בזמן שלהם. אפשר לפתוח כמה ימים לפני הלייב ולסגור לפני החשיפה.'),
      h('div', { class: 'row' },
        g.friendsOpen ? btn('סגירה לחברים', () => act('action/friendsClose'), 'danger') : btn('פתיחה לחברים', () => act('action/friendsOpen'), 'primary'),
        btn(g.friendsRevealed ? 'הסתרת תוצאות החברים' : 'חשיפת תוצאות החברים', () => act('action/friendsReveal'), '', g.friendsOpen))),
    h('section', { class: 'card' }, h('h2', {}, '🖥 מסך OBS'),
      h('div', { class: 'row' }, Object.entries({ title: 'כותרת', question: 'שאלה', options: 'תשובות', timer: 'טיימר', leaderboard: 'מובילים' })
        .map(([k, label]) => h('label', { class: 'check' },
          h('input', { type: 'checkbox', checked: data.settings.obs[k], onchange: (e) => act('settings', { obs: { [k]: e.target.checked } }) }), label))),
      linkRow(`${location.origin}/obs`, 'כתובת ל-Browser Source'),
      linkRow(`${location.origin}/live`, 'קישור לצופים')),
    h('section', { class: 'card' }, h('h2', {}, 'איפוס וגיבוי'),
      h('div', { class: 'row' },
        btn('איפוס משחק הלייב', () => act('action/resetViewers', {}, 'למחוק את כל הצופים והתשובות שלהם?'), 'danger'),
        btn('איפוס תשובות החברים', () => act('action/resetFriends', {}, 'למחוק את כל תשובות החברים?'), 'danger'),
        btn('⬇ הורדת גיבוי', backup),
        h('label', { class: 'btn' }, '⬆ שחזור מגיבוי', h('input', { type: 'file', accept: '.json', hidden: true, onchange: restore })))),
  ];
}

async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('הקישור הועתק'); }
  catch { prompt('העתיקו את הקישור:', text); }
}
const linkRow = (url, label) => h('div', { class: 'row' }, h('span', { class: 'muted small' }, `${label}:`),
  h('code', { dir: 'ltr' }, url), btn('העתקה', () => copy(url), 'mini'));

async function backup() {
  try {
    const state = await api('admin/backup', { headers: auth() });
    const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(state)], { type: 'application/json' })), download: 'shay-quiz-backup.json' });
    document.body.append(a); a.click(); a.remove();
  } catch (e) { toast(e.message); }
}
async function restore(e) {
  try {
    const parsed = JSON.parse(await e.target.files[0].text());
    await act('restore', parsed, 'להחליף את כל הנתונים בגיבוי?');
  } catch { toast('קובץ לא תקין'); }
}

async function toBase64(blob) {
  return new Promise((res) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.readAsDataURL(blob); });
}
async function upload(file, kind) {
  let blob = file, mime = file.type;
  if (kind === 'image') {
    // הקטנה בדפדפן כדי לחסוך מקום ולטעון מהר בטלפונים
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 800 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const g = c.getContext('2d');
    g.fillStyle = '#111'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
    blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.82)); mime = 'image/jpeg';
  }
  return (await api('admin/media', { body: { kind, mime, data: await toBase64(blob) }, headers: auth() })).id;
}
function mediaPicker(label, kind, initial, onChange) {
  let id = initial;
  const box = h('div', { class: 'row' });
  const draw = () => box.replaceChildren(
    id ? (kind === 'image' ? h('img', { src: `/media/${id}`, class: 'thumb', alt: '' }) : h('audio', { controls: true, src: `/media/${id}` })) : h('span', { class: 'muted small' }, 'אין'),
    h('label', { class: 'btn mini' }, label, h('input', {
      type: 'file', accept: kind === 'image' ? 'image/*' : 'audio/*', hidden: true,
      onchange: async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        try { id = await upload(file, kind); onChange(id); draw(); toast('הקובץ הועלה'); } catch (err) { toast(err.message || 'ההעלאה נכשלה'); }
      },
    })),
    id ? btn('הסרה', () => { id = null; onChange(null); draw(); }, 'mini danger') : null);
  draw();
  return box;
}

function questionForm(q) {
  const m = { image: q.image, audio: q.audio, optionImages: [...q.optionImages] };
  const f = {
    category: h('select', {}, data.categories.map((c) => h('option', { value: c, selected: q.category === c }, c))),
    text: h('textarea', { value: q.text, maxLength: 200, rows: 2 }),
    emoji: h('input', { type: 'text', value: q.emoji || '', maxLength: 8, 'aria-label': 'אימוג׳י' }),
    options: q.options.map((o) => h('input', { value: o, maxLength: 100 })),
    time: h('input', { type: 'number', min: 5, max: 300, value: q.time }),
    points: h('input', { type: 'number', min: 0, max: 1000, value: q.points }),
  };
  const name = `correct-${q.id || 'new'}`;
  const radios = [0, 1, 2, 3].map((i) => h('input', { type: 'radio', name, checked: q.correct === i, 'aria-label': `תשובה ${i + 1} נכונה` }));
  return h('form', {
    class: 'item active',
    onsubmit: async (e) => {
      e.preventDefault();
      const c = radios.findIndex((r) => r.checked);
      const ok = await call(q.id ? `question/${q.id}` : 'question', {
        category: f.category.value, text: f.text.value, options: f.options.map((i) => i.value), emoji: f.emoji.value,
        image: m.image, audio: m.audio, optionImages: m.optionImages,
        correct: c < 0 ? null : c, time: Number(f.time.value), points: Number(f.points.value),
      });
      if (ok) { editing = null; render(); toast('השאלה נשמרה'); }
    },
  },
  h('label', { class: 'field' }, 'קטגוריה', f.category),
  h('label', { class: 'field' }, 'השאלה', f.text),
  h('label', { class: 'field' }, 'אימוג׳י (מוצג כשאין תמונה)', f.emoji),
  h('p', { class: 'muted small' }, 'תמונה לשאלה (עד 800 פיקסלים, מוקטנת אוטומטית):'),
  mediaPicker('העלאת תמונה', 'image', m.image, (id) => { m.image = id; }),
  h('p', { class: 'muted small' }, 'קטע קול לשאלה (mp3 או m4a, עד כ-1MB):'),
  mediaPicker('העלאת קול', 'audio', m.audio, (id) => { m.audio = id; }),
  h('p', { class: 'muted small' }, 'סמנו את העיגול ליד התשובה הנכונה. אפשר להוסיף תמונה לכל תשובה'),
  f.options.map((input, i) => h('div', { class: 'item' },
    h('div', { class: 'row', style: 'flex-wrap:nowrap' }, radios[i], input),
    mediaPicker('תמונה לתשובה', 'image', m.optionImages[i], (id) => { m.optionImages[i] = id; }))),
  h('div', { class: 'row' }, h('label', { class: 'field' }, 'שניות', f.time), h('label', { class: 'field' }, 'ניקוד', f.points)),
  h('div', { class: 'row' }, h('button', { class: 'btn primary' }, 'שמירה'), btn('ביטול', () => { editing = null; render(); })));
}

function questionsTab() {
  const st = data.settings, g = data.game;
  const missing = data.questions.filter((q) => q.correct === null).length;
  return [
    h('section', { class: 'card' }, h('h2', {}, 'הגדרות ניקוד'),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: st.speedBonus, onchange: (e) => act('settings', { speedBonus: e.target.checked }) }), 'בונוס מהירות'),
      h('label', { class: 'field' }, 'בונוס מקסימלי (נקודות)', h('input', { type: 'number', min: 0, value: st.bonusMax, onchange: (e) => act('settings', { bonusMax: Number(e.target.value) }) })),
      h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: st.friendsTimer, onchange: (e) => act('settings', { friendsTimer: e.target.checked }) }), 'טיימר גם לחברים')),
    missing ? h('p', { class: 'badge off' }, `ב-${missing} שאלות עדיין חסרה תשובה נכונה`) : null,
    editing === 'new'
      ? questionForm({ category: data.categories[0], text: '', options: ['', '', '', ''], correct: null, time: 20, points: 10, image: null, audio: null, optionImages: [null, null, null, null], emoji: '' })
      : btn('+ שאלה חדשה', () => { editing = 'new'; render(); }, 'primary big'),
    h('section', { class: 'card' }, data.questions.map((q, i) => (editing === q.id ? questionForm(q) : h('div', { class: `item ${g.current === q.id ? 'active' : ''}` },
      h('span', { class: 'muted small' }, `${i + 1}. ${q.category} · ${q.time} שנ׳ · ${q.points} נק׳${g.revealed.includes(q.id) ? ' · שוחקה' : ''}`),
      h('b', {}, `${q.emoji ? `${q.emoji} ` : ''}${q.text}`),
      q.image || q.audio || q.optionImages.some(Boolean)
        ? h('span', { class: 'small muted' }, `${q.image ? '🖼 תמונה ' : ''}${q.audio ? '🔊 קול ' : ''}${q.optionImages.some(Boolean) ? `· תמונות לתשובות: ${q.optionImages.filter(Boolean).length}` : ''}`) : null,
      h('span', { class: 'small' }, q.correct === null ? '⚠ לא הוגדרה תשובה נכונה' : `✔ ${q.options[q.correct]}`),
      h('div', { class: 'row' },
        btn('▶ שידור', () => act('action/start', { id: q.id }), 'mini primary', !g.open || g.revealed.includes(q.id) || data.public.phase === 'question'),
        btn('עריכה', () => { editing = q.id; render(); }, 'mini'),
        btn('↑', () => act(`question/${q.id}/move`, { dir: -1 }), 'mini', i === 0),
        btn('↓', () => act(`question/${q.id}/move`, { dir: 1 }), 'mini', i === data.questions.length - 1),
        btn('מחיקה', () => act(`question/${q.id}/delete`, {}, 'למחוק את השאלה?'), 'mini danger')))))),
  ];
}

function friendsTab() {
  const name = h('input', { placeholder: 'שם החבר', maxLength: 24, 'aria-label': 'שם החבר' });
  return [
    h('form', { class: 'card', onsubmit: (e) => { e.preventDefault(); act('friend', { name: name.value }); } },
      h('h2', {}, 'הוספת חבר'), name, h('button', { class: 'btn primary' }, 'הוספה ויצירת קישור')),
    h('section', { class: 'card' }, data.friends.length ? data.friends.map((f) => {
      const url = `${location.origin}/play/friend/${f.id}`;
      const wa = `https://wa.me/?text=${encodeURIComponent(`היי ${f.name}! כמה טוב אתה מכיר את שי? 🏆\nזה הקישור האישי שלך ל-SHAY QUIZ:\n${url}`)}`;
      return h('div', { class: 'item' },
        h('div', { class: 'row' }, h('b', {}, f.name), h('span', { class: 'badge small' }, `${f.status} · ${f.answered}/${data.questions.length}`)),
        f.revoked ? null : h('code', { dir: 'ltr', class: 'small', style: 'overflow-wrap:anywhere' }, url),
        h('div', { class: 'row' },
          f.revoked ? null : btn('העתקה', () => copy(url), 'mini'),
          f.revoked ? null : h('a', { class: 'btn mini', href: wa, target: '_blank', rel: 'noopener noreferrer' }, 'וואטסאפ'),
          f.revoked ? btn('קישור חדש', () => act(`friend/${f.id}/renew`), 'mini primary')
            : btn('ביטול קישור', () => act(`friend/${f.id}/revoke`, {}, 'לבטל את הקישור?'), 'mini'),
          btn('מחיקה', () => act(`friend/${f.id}/delete`, {}, `למחוק את ${f.name}?`), 'mini danger')),
        f.answers && f.answered ? h('details', {}, h('summary', {}, 'צפייה בתשובות'),
          data.questions.map((q, i) => h('p', { class: 'small' }, `${i + 1}. ${q.text} — ${f.answers[i] === null ? 'לא ענה' : q.options[f.answers[i]]}${f.answers[i] !== null && f.answers[i] === q.correct ? ' ✅' : ''}`))) : null);
    }) : h('p', { class: 'muted' }, 'עדיין לא הוספת חברים'),
    data.game.friendsOpen ? h('p', { class: 'muted small' }, 'התשובות והדירוג יוצגו אחרי סגירת ההשתתפות לחברים.') : null),
  ];
}

const boardsTab = () => [
  h('section', { class: 'card' }, h('h2', {}, '👥 החברים של שי'),
    board(data.boards.friends, data.game.friendsOpen ? 'יוצג אחרי סגירת ההשתתפות לחברים' : undefined)),
  h('section', { class: 'card' }, h('h2', {}, '📺 הצופים בלייב'), board(data.boards.viewers)),
];

const TABS = { game: ['ניהול המשחק', gameTab], questions: ['שאלות', questionsTab], friends: ['חברים', friendsTab], boards: ['דירוג', boardsTab] };
function render() {
  if (!token || !data) return;
  const y = scrollY;
  renderInto(app, [
    h('h1', { class: 'logo', style: 'font-size:2rem' }, 'SHAY QUIZ'),
    h('nav', { class: 'tabs' }, Object.entries(TABS).map(([k, [label]]) => btn(label, () => { tab = k; editing = null; render(); }, k === tab ? 'primary' : '')),
      btn('יציאה', logout)),
    ...[TABS[tab][1]()].flat().filter(Boolean)]);
  scrollTo(0, y);
}

async function start() {
  if (!(await call('state'))) return;
  render();
  let busy = false, again = false;
  const refresh = async () => {
    if (busy) { again = true; return; }
    busy = true;
    // לא מציירים מחדש בזמן הקלדה, כדי לא למחוק טקסט
    if (token && await call('state')) {
      const typing = editing || ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) || document.querySelector('details[open]');
      if (!typing) render();
    }
    busy = false;
    if (again) { again = false; refresh(); }
  };
  es?.close();
  es = subscribe(refresh);
}

if (token) start(); else loginScreen();

// לוגיקת המשחק. כל החישובים והאימותים נעשים כאן, בצד השרת.
import { randomBytes, randomUUID } from 'node:crypto';
import { defaultState, CATEGORIES } from './defaults.js';

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, msg) => { throw new HttpError(status, msg); };
const GRACE_MS = 700;
const MAX_VIEWERS = 2000;

const cleanName = (v) => {
  const name = String(v ?? '').replace(/[\u0000-\u001f​-‏‪-‮]/g, '').replace(/\s+/g, ' ').trim();
  if (name.length < 2 || name.length > 24) fail(400, 'השם צריך להכיל 2 עד 24 תווים');
  return name;
};
const validChoice = (c) => { if (!Number.isInteger(c) || c < 0 || c > 3) fail(400, 'תשובה לא תקינה'); return c; };

export class Game {
  constructor(saved) {
    this.s = saved || defaultState();
    this.normalize();
  }
  normalize() {
    this.s.media ||= {};
    for (const q of this.s.questions) {
      q.image ??= null; q.audio ??= null; q.emoji ??= '';
      if (!Array.isArray(q.optionImages) || q.optionImages.length !== 4) q.optionImages = [null, null, null, null];
    }
  }
  gc() {
    const used = new Set(this.s.questions.flatMap((q) => [q.image, q.audio, ...q.optionImages]));
    for (const [id, m] of Object.entries(this.s.media)) if (!used.has(id) && Date.now() - m.t > 3600e3) delete this.s.media[id];
  }
  uploadMedia(body) {
    const kind = body.kind;
    const mime = String(body.mime || '').replace('audio/x-m4a', 'audio/mp4').replace('audio/x-wav', 'audio/wav').replace('audio/mp3', 'audio/mpeg');
    const ok = { image: ['image/jpeg', 'image/png', 'image/webp'], audio: ['audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/wav', 'audio/ogg', 'audio/webm'] };
    if (!ok[kind]?.includes(mime)) fail(400, 'סוג קובץ לא נתמך');
    const data = String(body.data || '');
    if (!data || !/^[A-Za-z0-9+/=]+$/.test(data)) fail(400, 'קובץ לא תקין');
    if ((data.length * 3) / 4 > (kind === 'image' ? 700e3 : 1.2e6)) fail(413, 'הקובץ גדול מדי');
    const total = Object.values(this.s.media).reduce((n, m) => n + m.data.length, 0);
    if (total + data.length > 60e6) fail(413, 'נגמר המקום לקבצים');
    const id = randomBytes(12).toString('base64url');
    this.s.media[id] = { kind, mime, data, t: Date.now() };
    return id;
  }
  q(id) { return this.s.questions.find((q) => q.id === id); }

  // ---------- ניקוד ----------
  score(q, a) {
    if (!a || a.choice === null || q.correct === null || a.choice !== q.correct) return { correct: false, points: 0 };
    let points = q.points;
    if (this.s.settings.speedBonus && a.ms !== null) {
      const left = Math.max(0, 1 - a.ms / (q.time * 1000));
      points += Math.round(this.s.settings.bonusMax * left);
    }
    return { correct: true, points };
  }
  board(people, questions) {
    const rows = people.map((p) => {
      let correct = 0, points = 0;
      for (const q of questions) {
        const r = this.score(q, p.answers[q.id]);
        if (r.correct) correct++;
        points += r.points;
      }
      const percent = questions.length ? Math.round((100 * correct) / questions.length) : 0;
      return { name: p.name, correct, points, percent };
    }).sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, 'he'));
    // תיקו = אותו מקום
    rows.forEach((r, i) => { r.rank = i && rows[i - 1].points === r.points ? rows[i - 1].rank : i + 1; });
    return rows;
  }
  viewerBoard() {
    return this.board(this.s.viewers, this.s.questions.filter((q) => this.s.game.revealed.includes(q.id)));
  }
  friendBoard() {
    return this.board(this.s.friends.filter((f) => !f.revoked && Object.keys(f.answers).length), this.s.questions);
  }

  // ---------- מצב ציבורי (ללא תשובות נכונות לפני חשיפה) ----------
  publicState(now = Date.now()) {
    const g = this.s.game;
    const q = g.current ? this.q(g.current) : null;
    let question = null;
    if (q) {
      question = {
        id: q.id, category: q.category, text: q.text, options: q.options, time: q.time, points: q.points,
        image: q.image, audio: q.audio, optionImages: q.optionImages, emoji: q.emoji,
        number: this.s.questions.indexOf(q) + 1, total: this.s.questions.length,
      };
      if (g.phase === 'revealed') {
        question.correct = q.correct;
        question.votes = [0, 1, 2, 3].map((i) => this.s.viewers.filter((v) => v.answers[q.id]?.choice === i).length);
      }
    }
    return {
      open: g.open, friendsOpen: g.friendsOpen, phase: q ? g.phase : 'idle', question,
      endsAt: g.endsAt, now,
      counts: {
        viewers: this.s.viewers.length,
        friends: this.s.friends.filter((f) => !f.revoked && Object.keys(f.answers).length).length,
        answered: q ? this.s.viewers.filter((v) => v.answers[q.id]).length : 0,
      },
      showLeaderboard: g.showLeaderboard,
      leaderboard: this.viewerBoard().slice(0, 10),
      friendsBoard: g.friendsRevealed ? this.friendBoard() : null,
      obs: this.s.settings.obs,
    };
  }

  // ---------- צופים ----------
  join(rawName) {
    if (!this.s.game.open) fail(409, 'המשחק סגור כרגע');
    const name = cleanName(rawName);
    if (this.s.viewers.some((v) => v.name.toLowerCase() === name.toLowerCase())) fail(409, 'השם הזה כבר תפוס, בחרו שם אחר');
    if (this.s.viewers.length >= MAX_VIEWERS) fail(429, 'המשחק מלא');
    const v = { token: randomBytes(18).toString('base64url'), name, answers: {} };
    this.s.viewers.push(v);
    return { token: v.token, name };
  }
  viewer(token) {
    return this.s.viewers.find((v) => v.token === token) || fail(401, 'צריך להצטרף מחדש');
  }
  me(token) {
    const v = this.viewer(token);
    const g = this.s.game;
    const row = this.viewerBoard().find((r) => r.name === v.name);
    const a = g.current ? v.answers[g.current] : null;
    const result = a && g.phase === 'revealed' ? this.score(this.q(g.current), a) : null;
    return { name: v.name, choice: a ? a.choice : null, result, rank: row.rank, points: row.points };
  }
  vote(token, questionId, choice, now = Date.now()) {
    const v = this.viewer(token);
    const g = this.s.game;
    if (!g.open || g.phase !== 'question' || g.current !== questionId) fail(409, 'השאלה סגורה להצבעה');
    if (now > g.endsAt + GRACE_MS) fail(409, 'נגמר הזמן');
    if (v.answers[questionId]) fail(409, 'כבר הצבעת על השאלה הזו');
    v.answers[questionId] = { choice: validChoice(choice), ms: Math.max(0, now - g.startedAt) };
  }

  // ---------- חברים ----------
  friend(id) {
    const f = this.s.friends.find((x) => x.id === id);
    if (!f || f.revoked) fail(404, 'הקישור לא תקין או שבוטל');
    return f;
  }
  // מחזיר את השאלה הבאה של החבר ומפעיל טיימר בצד השרת (start=true)
  friendState(id, start = false, now = Date.now()) {
    const f = this.friend(id);
    const g = this.s.game;
    const timed = this.s.settings.friendsTimer;
    const p = f.pending && this.q(f.pending.id);
    if (timed && p && now > f.pending.at + p.time * 1000 + GRACE_MS) {
      f.answers[p.id] = { choice: null, ms: null };
      f.pending = null;
    }
    const next = this.s.questions.find((q) => !f.answers[q.id]);
    const answered = this.s.questions.filter((q) => f.answers[q.id]).length;
    const out = {
      name: f.name, open: g.friendsOpen, total: this.s.questions.length, answered, timed,
      started: answered > 0 || !!f.pending, done: !next, question: null, now,
      results: null,
    };
    if (g.friendsRevealed) {
      out.results = {
        board: this.friendBoard(),
        mine: this.s.questions.map((q) => ({
          text: q.text,
          your: f.answers[q.id]?.choice != null ? q.options[f.answers[q.id].choice] : null,
          correct: q.correct === null ? null : q.options[q.correct],
          ok: this.score(q, f.answers[q.id]).correct,
        })),
      };
    }
    if (next && g.friendsOpen && !g.friendsRevealed && (start || f.pending?.id === next.id)) {
      if (f.pending?.id !== next.id) f.pending = { id: next.id, at: now };
      out.started = true;
      out.question = {
        id: next.id, category: next.category, text: next.text, options: next.options, time: next.time,
        image: next.image, audio: next.audio, optionImages: next.optionImages, emoji: next.emoji,
        number: this.s.questions.indexOf(next) + 1, endsAt: timed ? f.pending.at + next.time * 1000 : 0,
      };
    }
    return out;
  }
  friendAnswer(id, questionId, choice, now = Date.now()) {
    const f = this.friend(id);
    if (!this.s.game.friendsOpen || this.s.game.friendsRevealed) fail(409, 'ההשתתפות לחברים סגורה');
    if (f.answers[questionId]) fail(409, 'כבר ענית על השאלה הזו');
    const q = this.q(questionId);
    if (!q || f.pending?.id !== questionId) fail(409, 'השאלה אינה פעילה');
    validChoice(choice);
    const ms = now - f.pending.at;
    const late = this.s.settings.friendsTimer && ms > q.time * 1000 + GRACE_MS;
    f.answers[questionId] = late ? { choice: null, ms: null } : { choice, ms: this.s.settings.friendsTimer ? ms : null };
    f.pending = null;
    return { late };
  }

  // ---------- ניהול ----------
  adminState() {
    const g = this.s.game;
    return {
      categories: CATEGORIES,
      questions: this.s.questions,
      settings: this.s.settings,
      game: g,
      public: this.publicState(),
      friends: this.s.friends.map((f) => {
        const answered = this.s.questions.filter((q) => f.answers[q.id]).length;
        return {
          id: f.id, name: f.name, revoked: f.revoked, answered,
          status: f.revoked ? 'בוטל' : !answered && !f.pending ? 'טרם התחיל' : answered === this.s.questions.length ? 'סיים' : 'באמצע',
          // תשובות מוצגות רק אחרי סגירת ההשתתפות
          answers: g.friendsOpen ? null : this.s.questions.map((q) => f.answers[q.id]?.choice ?? null),
        };
      }),
      boards: { viewers: this.viewerBoard(), friends: g.friendsOpen ? null : this.friendBoard() },
      stats: {
        friends: this.s.friends.filter((f) => !f.revoked && Object.keys(f.answers).length).length,
        viewers: this.s.viewers.length,
        questions: this.s.questions.length,
        answers: [...this.s.viewers, ...this.s.friends]
          .reduce((n, p) => n + Object.values(p.answers).filter((a) => a.choice !== null).length, 0),
      },
    };
  }

  saveQuestion(input, id) {
    const g = this.s.game;
    if (id && g.current === id) fail(409, 'אי אפשר לערוך שאלה שנמצאת כרגע בשידור. עצרו אותה קודם');
    const text = String(input.text ?? '').trim();
    const options = Array.isArray(input.options) ? input.options.map((o) => String(o ?? '').trim()) : [];
    const time = Number(input.time), points = Number(input.points);
    const correct = input.correct === null ? null : validChoice(input.correct);
    if (!text || text.length > 200) fail(400, 'חסר טקסט שאלה (עד 200 תווים)');
    if (options.length !== 4 || options.some((o) => !o || o.length > 100)) fail(400, 'צריך 4 תשובות מלאות (עד 100 תווים)');
    if (!CATEGORIES.includes(input.category)) fail(400, 'קטגוריה לא תקינה');
    if (!Number.isInteger(time) || time < 5 || time > 300) fail(400, 'זמן מענה: 5 עד 300 שניות');
    if (!Number.isInteger(points) || points < 0 || points > 1000) fail(400, 'ניקוד: 0 עד 1000');
    const mid = (v, kind) => {
      if (v === null || v === undefined || v === '') return null;
      if (this.s.media[v]?.kind !== kind) fail(400, 'קובץ מדיה לא נמצא');
      return v;
    };
    const optionImages = Array.isArray(input.optionImages) && input.optionImages.length === 4
      ? input.optionImages.map((v) => mid(v, 'image')) : [null, null, null, null];
    const emoji = [...String(input.emoji ?? '').trim()].slice(0, 4).join('');
    const data = { category: input.category, text, options, correct, time, points, image: mid(input.image, 'image'), audio: mid(input.audio, 'audio'), optionImages, emoji };
    if (id) Object.assign(this.q(id) || fail(404, 'השאלה לא נמצאה'), data);
    else this.s.questions.push({ id: randomUUID(), ...data });
    this.gc();
  }
  deleteQuestion(id) {
    if (this.s.game.current === id) fail(409, 'אי אפשר למחוק שאלה שנמצאת בשידור');
    this.s.questions = this.s.questions.filter((q) => q.id !== id);
    this.s.game.revealed = this.s.game.revealed.filter((x) => x !== id);
    this.gc();
  }
  moveQuestion(id, dir) {
    const list = this.s.questions;
    const i = list.findIndex((q) => q.id === id), j = i + (dir < 0 ? -1 : 1);
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
  }
  addFriend(name) {
    this.s.friends.push({ id: randomBytes(12).toString('base64url'), name: cleanName(name), revoked: false, answers: {}, pending: null });
  }
  setFriend(id, action) {
    const f = this.s.friends.find((x) => x.id === id) || fail(404, 'החבר לא נמצא');
    if (action === 'delete') this.s.friends = this.s.friends.filter((x) => x !== f);
    else if (action === 'revoke') f.revoked = true;
    else if (action === 'renew') { f.id = randomBytes(12).toString('base64url'); f.revoked = false; }
    else fail(400, 'פעולה לא מוכרת');
  }

  action(name, body = {}, now = Date.now()) {
    const g = this.s.game;
    const start = (q) => {
      if (!q) fail(409, 'אין עוד שאלות');
      if (!g.open) fail(409, 'צריך לפתוח את המשחק קודם');
      if (q.correct === null) fail(409, 'לא הוגדרה תשובה נכונה לשאלה הזו');
      if (g.revealed.includes(q.id)) fail(409, 'השאלה כבר שוחקה. לשחק שוב אפשר אחרי איפוס');
      if (g.current === q.id) fail(409, 'השאלה כבר בשידור');
      Object.assign(g, { current: q.id, phase: 'question', startedAt: now, endsAt: now + q.time * 1000, showLeaderboard: false });
    };
    const noLive = () => { if (g.phase === 'question') fail(409, 'חשפו את התשובה או עצרו את השאלה קודם'); };
    switch (name) {
      case 'open': g.open = true; break;
      case 'close': g.open = false; this.action('stop'); break;
      case 'start': noLive(); start(this.q(body.id)); break;
      case 'next': {
        noLive();
        const from = this.s.questions.findIndex((q) => q.id === g.current);
        start([...this.s.questions.slice(from + 1), ...this.s.questions].find((q) => !g.revealed.includes(q.id)));
        break;
      }
      case 'stop':
        // עצירה לפני חשיפה מבטלת את ההצבעות של השאלה
        if (g.phase === 'question') this.s.viewers.forEach((v) => delete v.answers[g.current]);
        Object.assign(g, { current: null, phase: 'idle', startedAt: 0, endsAt: 0 });
        break;
      case 'reveal':
        if (g.phase !== 'question') fail(409, 'אין שאלה פעילה');
        g.phase = 'revealed';
        g.endsAt = now;
        if (!g.revealed.includes(g.current)) g.revealed.push(g.current);
        break;
      case 'leaderboard': g.showLeaderboard = !g.showLeaderboard; break;
      case 'friendsOpen': {
        const missing = this.s.questions.filter((q) => q.correct === null).length;
        if (missing) fail(409, `ב-${missing} שאלות עדיין לא הוגדרה תשובה נכונה`);
        g.friendsOpen = true; g.friendsRevealed = false; break;
      }
      case 'friendsClose': g.friendsOpen = false; break;
      case 'friendsReveal':
        if (g.friendsOpen) fail(409, 'סגרו את ההשתתפות לחברים לפני החשיפה');
        g.friendsRevealed = !g.friendsRevealed; break;
      case 'resetViewers':
        this.s.viewers = [];
        Object.assign(g, { open: false, current: null, phase: 'idle', startedAt: 0, endsAt: 0, revealed: [], showLeaderboard: false });
        break;
      case 'resetFriends':
        this.s.friends.forEach((f) => { f.answers = {}; f.pending = null; });
        g.friendsOpen = false; g.friendsRevealed = false;
        break;
      default: fail(400, 'פעולה לא מוכרת');
    }
  }

  setSettings(input) {
    const s = this.s.settings;
    for (const k of ['speedBonus', 'friendsTimer']) if (typeof input[k] === 'boolean') s[k] = input[k];
    if (Number.isInteger(input.bonusMax) && input.bonusMax >= 0 && input.bonusMax <= 1000) s.bonusMax = input.bonusMax;
    if (input.obs) for (const k of Object.keys(s.obs)) if (typeof input.obs[k] === 'boolean') s.obs[k] = input.obs[k];
  }
  restore(data) {
    if (!data || !Array.isArray(data.questions) || !Array.isArray(data.friends) || !Array.isArray(data.viewers) || !data.game || !data.settings?.obs) {
      fail(400, 'קובץ גיבוי לא תקין');
    }
    this.s = data;
    this.normalize();
  }
}

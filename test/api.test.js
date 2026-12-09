import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PASSWORD = 'test-password-123';
let proc, base, dir, admin;

async function boot() {
  proc = spawn(process.execPath, ['server/index.js'], { env: { ...process.env, PORT: '0', DATA_DIR: dir, ADMIN_PASSWORD: PASSWORD, SUPABASE_URL: '' } });
  base = await new Promise((resolve, reject) => {
    proc.stdout.on('data', (d) => { const m = String(d).match(/port (\d+)/); if (m) resolve(`http://127.0.0.1:${m[1]}`); });
    proc.on('exit', () => reject(new Error('server exited')));
  });
}
const stop = () => new Promise((r) => { proc.removeAllListeners('exit'); proc.on('exit', r); proc.kill('SIGTERM'); });

async function call(url, body, headers = {}) {
  const res = await fetch(base + url, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}
const adm = (url, body) => call(`/api/admin/${url}`, body, { Authorization: `Bearer ${admin}` });
const ok = (r) => { assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };

test.before(async () => { dir = await mkdtemp(path.join(tmpdir(), 'sq-')); await boot(); });
test.after(async () => { await stop(); });

test('admin is protected', async () => {
  assert.equal((await call('/api/admin/state')).status, 401);
  assert.equal((await call('/api/admin/action/open', {})).status, 401);
  assert.equal((await call('/api/admin/state', undefined, { Authorization: 'Bearer 9999999999999.fake' })).status, 401);
  assert.equal((await call('/api/admin/login', { password: 'wrong' })).status, 401);
  admin = ok(await call('/api/admin/login', { password: PASSWORD })).token;
});

test('seed questions have no correct answer and cannot start', async () => {
  const s = ok(await adm('state'));
  assert.equal(s.questions.length, 27);
  assert.ok(s.questions.every((q) => q.correct === null));
  ok(await adm('action/open', {}));
  assert.equal((await adm('action/next', {})).status, 409);
  assert.equal((await adm('action/friendsOpen', {})).status, 409);
});

test('question create, edit, reorder, delete', async () => {
  let s = ok(await adm('state'));
  for (const q of s.questions.slice(2)) ok(await adm(`question/${q.id}/delete`, {}));
  s = ok(await adm('state'));
  for (const q of s.questions) ok(await adm(`question/${q.id}`, { ...q, correct: 1 }));
  s = ok(await adm('question', { ...s.questions[0], text: 'שאלה חדשה', correct: 2 }));
  const id = s.questions[2].id;
  s = ok(await adm(`question/${id}/move`, { dir: -1 }));
  assert.equal(s.questions[1].id, id);
  s = ok(await adm(`question/${id}/delete`, {}));
  assert.equal(s.questions.length, 2);
  assert.equal((await adm('question', { text: '' })).status, 400);
});

test('live round: 30 parallel viewers, no leaks, no double votes, ties', async () => {
  const names = Array.from({ length: 30 }, (_, i) => `צופה ${i + 1}`);
  const tokens = (await Promise.all(names.map((name) => call('/api/join', { name })))).map((r) => ok(r).token);
  assert.equal((await call('/api/join', { name: 'צופה 1' })).status, 409);

  ok(await adm('action/next', {}));
  const pub = ok(await call('/api/state'));
  assert.equal(pub.phase, 'question');
  assert.equal(pub.question.correct, undefined);
  assert.equal(pub.question.votes, undefined);
  assert.ok(!JSON.stringify(pub).includes('"correct":1'));

  const qid = pub.question.id;
  const vote = (t, choice) => call('/api/vote', { questionId: qid, choice }, { 'x-viewer-token': t });
  (await Promise.all(tokens.map((t, i) => vote(t, i < 10 ? 1 : 0)))).forEach(ok);
  assert.equal((await vote(tokens[0], 2)).status, 409);
  assert.equal((await vote('forged', 1)).status, 401);
  // לפני חשיפה אין ניקוד
  assert.equal(ok(await call('/api/me', undefined, { 'x-viewer-token': tokens[0] })).points, 0);

  ok(await adm('action/reveal', {}));
  const after = ok(await call('/api/state'));
  assert.equal(after.question.correct, 1);
  assert.deepEqual(after.question.votes, [20, 10, 0, 0]);
  const full = ok(await adm('state')).boards.viewers;
  assert.equal(full.filter((r) => r.rank === 1 && r.points === 10 && r.percent === 100).length, 10);
  assert.equal(full.filter((r) => r.rank === 11 && r.points === 0).length, 20);
  assert.equal((await vote(tokens[15], 1)).status, 409);
  assert.equal((await adm('action/start', { id: qid })).status, 409);
});

test('timer: late votes are rejected', async () => {
  let s = ok(await adm('state'));
  const q = s.questions[1];
  ok(await adm(`question/${q.id}`, { ...q, time: 5 }));
  const t = ok(await call('/api/join', { name: 'מאחר' })).token;
  ok(await adm('action/next', {}));
  await new Promise((r) => setTimeout(r, 6000));
  const r = await call('/api/vote', { questionId: q.id, choice: 1 }, { 'x-viewer-token': t });
  assert.equal(r.status, 409);
  ok(await adm('action/reveal', {}));
});

test('friends: personal links, single submission, privacy, reveal, revoke', async () => {
  ok(await adm('friend', { name: 'דני' }));
  let s = ok(await adm('friend', { name: 'תומר' }));
  const [a, b] = s.friends.map((f) => f.id);
  assert.notEqual(a, b);
  assert.equal(ok(await call(`/api/friend/${a}/next`, {})).question, null);
  ok(await adm('action/friendsOpen', {}));

  for (const [id, choice] of [[a, 1], [b, 0]]) {
    for (let i = 0; i < 2; i++) {
      const st = ok(await call(`/api/friend/${id}/next`, {}));
      assert.equal(st.question.correct, undefined);
      assert.equal(st.results, null);
      ok(await call(`/api/friend/${id}/answer`, { questionId: st.question.id, choice }));
      assert.equal((await call(`/api/friend/${id}/answer`, { questionId: st.question.id, choice: 3 })).status, 409);
    }
    assert.equal(ok(await call(`/api/friend/${id}`)).done, true);
  }
  s = ok(await adm('state'));
  assert.equal(s.friends[0].answers, null);
  assert.equal(ok(await call('/api/state')).friendsBoard, null);
  assert.equal((await adm('action/friendsReveal', {})).status, 409);

  ok(await adm('action/friendsClose', {}));
  s = ok(await adm('action/friendsReveal', {}));
  assert.deepEqual(s.friends[0].answers, [1, 1]);
  const pub = ok(await call('/api/state'));
  assert.deepEqual(pub.friendsBoard.map((r) => [r.name, r.points, r.rank]), [['דני', 20, 1], ['תומר', 0, 2]]);
  assert.ok(!JSON.stringify(pub).includes(a));

  ok(await adm(`friend/${a}/revoke`, {}));
  assert.equal((await call(`/api/friend/${a}`)).status, 404);
  assert.equal((await call('/api/friend/nope')).status, 404);
});

test('media upload, binding to a question, range requests', async () => {
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  assert.equal((await call('/api/admin/media', { kind: 'image', mime: 'image/png', data: png })).status, 401);
  assert.equal((await adm('media', { kind: 'image', mime: 'text/html', data: png })).status, 400);
  assert.equal((await adm('media', { kind: 'image', mime: 'image/png', data: '<script>' })).status, 400);
  const { id } = ok(await adm('media', { kind: 'image', mime: 'image/png', data: png }));
  const audio = ok(await adm('media', { kind: 'audio', mime: 'audio/x-m4a', data: Buffer.from('0123456789').toString('base64') })).id;
  const q = ok(await adm('state')).questions[0];
  assert.equal((await adm(`question/${q.id}`, { ...q, image: audio })).status, 400);
  const s = ok(await adm(`question/${q.id}`, { ...q, image: id, audio, optionImages: [id, null, null, null], emoji: '🎯' }));
  assert.equal(s.questions[0].image, id);
  const raw = await fetch(`${base}/media/${id}`);
  assert.equal(raw.status, 200); assert.equal(raw.headers.get('content-type'), 'image/png');
  const part = await fetch(`${base}/media/${audio}`, { headers: { Range: 'bytes=2-4' } });
  assert.equal(part.status, 206); assert.equal(await part.text(), '234');
  assert.equal((await fetch(`${base}/media/nope`)).status, 404);
  ok(await adm(`question/${q.id}`, { ...q }));
});

test('realtime stream pushes admin changes', async () => {
  const ac = new AbortController();
  const res = await fetch(`${base}/api/events`, { signal: ac.signal });
  const reader = res.body.getReader();
  await reader.read();
  ok(await adm('action/leaderboard', {}));
  let text = '';
  while (!text.includes('"showLeaderboard":true')) text += new TextDecoder().decode((await reader.read()).value);
  ac.abort();
});

test('results survive a restart; files outside public are not served', async () => {
  const before = ok(await adm('state')).boards.viewers;
  await stop(); await boot();
  admin = ok(await call('/api/admin/login', { password: PASSWORD })).token;
  assert.deepEqual(ok(await adm('state')).boards.viewers, before);
  for (const u of ['/server/index.js', '/static/../server/index.js', '/static/%2e%2e%2fpackage.json', '/data/state.json']) {
    assert.equal((await call(u)).status, 404, u);
  }
  const s = ok(await adm('action/resetViewers', {}));
  assert.equal(s.stats.viewers, 0);
  assert.equal(s.stats.questions, 2);
  assert.equal(Object.keys(s.questions).length, 2);
});

test('login is rate limited', async () => {
  let last;
  for (let i = 0; i < 10; i++) last = await call('/api/admin/login', { password: 'x' });
  assert.equal(last.status, 429);
});

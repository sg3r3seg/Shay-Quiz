// בדיקת דפדפן מלאה (דורש Playwright): BASE_URL=http://localhost:3000 ADMIN_PASSWORD=... node test/e2e.mjs
// אזהרה: משנה נתונים. להריץ רק על שרת בדיקות.
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { chromium, devices } = require(process.env.PLAYWRIGHT_PATH || 'playwright');
const BASE = process.env.BASE_URL, OUT = process.env.SHOTS || '.';
const browser = await chromium.launch();
const errors = [];
async function page(opts) {
  const ctx = await browser.newContext({ locale: 'he-IL', ...opts });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('Failed to load resource')) errors.push(m.text()); });
  p.on('dialog', (d) => d.accept());
  return p;
}
const phone = devices['Pixel 7'];
const desktop = { viewport: { width: 1280, height: 900 } };
const shot = (p, n, full = false) => p.screenshot({ path: `${OUT}/${n}.png`, fullPage: full });
const noOverflow = async (p, n) => assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `overflow: ${n}`);
const btn = (p, name) => p.getByRole('button', { name, exact: true });

const admin = await page(desktop), v1 = await page(phone), v2 = await page(phone), obs = await page({ viewport: { width: 1920, height: 1080 } }), home = await page(phone);
await admin.goto(`${BASE}/admin`);
await admin.getByLabel('סיסמת מנהל').fill(process.env.ADMIN_PASSWORD);
await btn(admin, 'כניסה').click();

// עריכת כל השאלות: מגדירים תשובה נכונה דרך הממשק (ראשונה) ושאר דרך אותו טופס
await btn(admin, 'שאלות').click();
const count = await btn(admin, 'עריכה').count();
for (let i = 0; i < count; i++) {
  await btn(admin, 'עריכה').nth(i).click();
  await admin.getByLabel('תשובה 2 נכונה').check();
  await btn(admin, 'שמירה').click();
  await admin.getByText('✔').nth(i).waitFor();
}
// העלאת תמונה אמיתית דרך הפאנל (קובץ PNG קטן)
import('node:fs').then(() => {});
await btn(admin, 'עריכה').first().click();
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
await admin.locator('input[type=file]').first().setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: png });
await admin.locator('img.thumb').first().waitFor();
await btn(admin, 'שמירה').click();
await admin.getByText('🖼 תמונה').first().waitFor();
await btn(admin, '+ שאלה חדשה').click();
await admin.getByLabel('השאלה').fill('שאלת בדיקה <img src=x onerror=alert(1)>');
const inputs = admin.locator('form input:not([type])');
for (let i = 0; i < 4; i++) await inputs.nth(i).fill(`אפשרות ${i + 1}`);
await admin.getByLabel('תשובה 1 נכונה').check();
await btn(admin, 'שמירה').click();
await admin.getByText('שאלת בדיקה <img').waitFor();

await btn(admin, 'חברים').click();
await admin.getByLabel('שם החבר').fill('תומר');
await btn(admin, 'הוספה ויצירת קישור').click();
const link = (await admin.locator('.item code').textContent()).trim();
assert.match(link, /\/play\/friend\/[\w-]{16}$/);
assert.ok((await admin.getByRole('link', { name: 'וואטסאפ' }).getAttribute('href')).startsWith('https://wa.me/?text='));
await shot(admin, 'admin-friends');

await btn(admin, 'ניהול המשחק').click();
await btn(admin, 'פתיחה לחברים').click();
const friend = await page(phone);
await friend.goto(link);
await btn(friend, 'מתחילים!').click();
await friend.locator('.option').nth(1).click();
await shot(friend, 'friend-phone');
await noOverflow(friend, 'friend');
await btn(friend, 'שליחת תשובה').click();
await friend.getByText('שאלה 2 מתוך').waitFor();

await home.goto(BASE); await obs.goto(`${BASE}/obs`);
await btn(admin, 'פתיחת המשחק').click();
await home.getByText('פתוח', { exact: true }).waitFor();
await shot(home, 'home-phone'); await noOverflow(home, 'home');
for (const [p, n] of [[v1, 'נועה'], [v2, 'איתי']]) {
  await p.goto(`${BASE}/live`);
  await p.getByLabel('הכניסו את השם שלכם').fill(n);
  await btn(p, 'כניסה למשחק').click();
  await p.getByText('מחכים לשאלה הבאה').waitFor();
}
await btn(admin, '▶ שאלה הבאה').click();
await Promise.all([v1, v2, obs].map((p) => p.locator('.qtext').filter({ hasText: 'בן כמה שי?' }).waitFor()));
await obs.getByRole('timer').waitFor();
await v1.locator('.option').nth(1).click();
await v2.locator('.option').nth(0).click();
await shot(v1, 'live-phone'); await noOverflow(v1, 'live');
await btn(v1, 'שליחת תשובה').click();
await btn(v2, 'שליחת תשובה').click();
await v1.locator('img.qimg').waitFor();
await v1.getByText('התשובה נשלחה').waitFor();
assert.equal(await v1.locator('.option:enabled').count(), 0);
await v1.reload();
await v1.getByText('התשובה נשלחה').waitFor();
await obs.getByText('ענו: 2').waitFor();
assert.equal(await obs.locator('.option.correct').count(), 0);
await shot(obs, 'obs-question');
await btn(admin, '👁 חשיפת תשובה').click();
await v1.getByText('תשובה נכונה! +10').waitFor();
await v2.getByText('לא הפעם').waitFor();
await obs.locator('.option.correct').waitFor();
await shot(obs, 'obs-reveal');
await shot(admin, 'admin-game', true);

// הסתרת אלמנט ב-OBS
await admin.getByLabel('מובילים').uncheck();
await obs.locator('aside').waitFor({ state: 'detached' });
await admin.getByLabel('מובילים').check();
await btn(admin, '🏆 הצגת טבלה').click();
await obs.getByText('דירוג הצופים').waitFor();
await shot(obs, 'obs-board');

const tablet = await page({ viewport: { width: 820, height: 1180 } });
await tablet.goto(`${BASE}/live`); await shot(tablet, 'tablet'); await noOverflow(tablet, 'tablet');
const mAdmin = await page(phone);
await mAdmin.goto(`${BASE}/admin`);
await mAdmin.getByLabel('סיסמת מנהל').fill(process.env.ADMIN_PASSWORD);
await btn(mAdmin, 'כניסה').click();
await mAdmin.getByText('📺 הלייב').waitFor();
for (const t of ['ניהול המשחק', 'שאלות', 'חברים', 'דירוג']) { await btn(mAdmin, t).click(); await noOverflow(mAdmin, `admin ${t}`); }

assert.deepEqual(errors, []);
await browser.close();
console.log('E2E OK');

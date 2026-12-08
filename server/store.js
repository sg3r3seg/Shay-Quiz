import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import path from 'node:path';

// שמירת מצב המשחק: Supabase אם הוגדר, אחרת קובץ בדיסק
export function createStore(env) {
  const { SUPABASE_URL: url, SUPABASE_SERVICE_KEY: key } = env;
  if (url && key) {
    const base = `${url.replace(/\/$/, '')}/rest/v1/shay_quiz_state`;
    const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
    return {
      kind: 'supabase',
      async load() {
        const r = await fetch(`${base}?id=eq.main&select=data`, { headers });
        if (!r.ok) throw new Error(`Supabase load failed: ${r.status}`);
        return (await r.json())[0]?.data ?? null;
      },
      async save(data) {
        const r = await fetch(base, {
          method: 'POST',
          headers: { ...headers, Prefer: 'resolution=merge-duplicates' },
          body: JSON.stringify({ id: 'main', data }),
        });
        if (!r.ok) throw new Error(`Supabase save failed: ${r.status}`);
      },
    };
  }
  const dir = env.DATA_DIR || './data';
  const file = path.join(dir, 'state.json');
  return {
    kind: 'file',
    async load() {
      try { return JSON.parse(await readFile(file, 'utf8')); }
      catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    },
    async save(data) {
      await mkdir(dir, { recursive: true });
      await writeFile(`${file}.tmp`, JSON.stringify(data));
      await rename(`${file}.tmp`, file);
    },
  };
}

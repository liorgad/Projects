# Video Site Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hebrew (RTL) website where a single admin uploads videos and anyone can watch them, with gallery, search, one category + tags per video, and multiple quality levels.

**Architecture:** Node.js + Express serving a plain HTML/JS frontend. SQLite (`node:sqlite`, built into Node 22) stores metadata. Admin uploads via the tus resumable protocol into `storage/originals/`; a background worker runs ffprobe/ffmpeg to create MP4 renditions (1080p/720p/360p, never larger than the source) plus a thumbnail. Media is served with `res.sendFile` (supports Range). Admin auth is one password from `.env` and an HMAC-signed cookie.

**Tech Stack:** Node 22, Express 4, `node:sqlite`, `@tus/server` + `@tus/file-store` (v1 API), `tus-js-client`, ffmpeg/ffprobe (already installed), `node:test` + `supertest`.

**Spec:** `docs/superpowers/specs/2026-10-17-video-site-design.md`

**Location:** The git repo is a monorepo, so everything lives in `video-site/`. All commands below run from `video-site/` unless noted.

---

## File Structure

```
video-site/
  package.json
  .gitignore                  node_modules, storage, .env
  .env.example
  src/
    config.js                 env -> config object
    db.js                     open SQLite + schema
    videos.js                 repository: videos, categories, tags, search
    validate.js               parse/validate admin edit payloads
    auth.js                   session sign/verify, login limiter, requireAdmin
    ffmpeg.js                 planRenditions (pure), probe, transcode, thumbnail
    storage.js                local storage paths + cleanup
    worker.js                 serial processing queue
    uploads.js                tus server wired to repo + worker
    app.js                    createApp(): wires routes
    server.js                 entrypoint
    routes/
      auth.js                 /api/login /api/logout /api/session
      public.js               /api/videos /api/categories /api/tags
      media.js                /media/:id/...
      admin.js                /api/admin/*
  public/
    index.html watch.html login.html admin.html
    css/style.css
    js/api.js gallery.js watch.js login.js admin.js
  tests/
    helpers.js
    videos.test.js validate.test.js auth.test.js ffmpeg.test.js
    worker.test.js api.test.js e2e.test.js
```

---

### Task 1: Scaffold project

**Files:**
- Create: `video-site/package.json`, `video-site/.gitignore`, `video-site/.env.example`

- [ ] **Step 1: Create package.json**

```json
{
  "name": "video-site",
  "version": "1.0.0",
  "private": true,
  "type": "module",
  "engines": { "node": ">=22.13" },
  "scripts": {
    "start": "node src/server.js",
    "test": "node --test \"tests/**/*.test.js\""
  }
}
```

- [ ] **Step 2: Create .gitignore and .env.example**

`.gitignore`:
```
node_modules/
storage/
.env
```

`.env.example`:
```
PORT=3000
ADMIN_PASSWORD=change-me
SESSION_SECRET=replace-with-long-random-string
STORAGE_DIR=storage
COOKIE_SECURE=0
```

- [ ] **Step 3: Install dependencies**

Run (from `video-site/`):
```bash
npm install express@4 @tus/server@1 @tus/file-store@1 tus-js-client
npm install -D supertest
npm ls @tus/server @tus/file-store express
```
Expected: installs succeed; `npm ls` shows `@tus/server@1.x`, `@tus/file-store@1.x`, `express@4.x`. (The tus code in Task 9 targets the v1 API: `onUploadFinish(req, res, upload)`. If a v2 got installed, reinstall with `@1`.)

- [ ] **Step 4: Verify node:sqlite works**

Run: `node -e "import('node:sqlite').then(m=>{const d=new m.DatabaseSync(':memory:');console.log(d.prepare('select 1 as x').get())})"`
Expected: prints `{ x: 1 }` (possibly after an ExperimentalWarning).

- [ ] **Step 5: Commit**

```bash
git add video-site
git commit -m "chore: scaffold video-site project"
```

---

### Task 2: Config and database schema

**Files:**
- Create: `video-site/src/config.js`, `video-site/src/db.js`
- Test: `video-site/tests/videos.test.js` (started in Task 3)

- [ ] **Step 1: Write config.js**

```js
import path from 'node:path';

export function loadConfig(env = process.env) {
  const storageDir = path.resolve(env.STORAGE_DIR ?? 'storage');
  return {
    port: Number(env.PORT ?? 3000),
    adminPassword: env.ADMIN_PASSWORD ?? '',
    sessionSecret: env.SESSION_SECRET ?? '',
    storageDir,
    dbFile: env.DB_FILE ?? path.join(storageDir, 'app.db'),
    secureCookies: env.COOKIE_SECURE === '1',
  };
}
```

- [ ] **Step 2: Write db.js**

```js
import { DatabaseSync } from 'node:sqlite';

export function openDb(file) {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(`
    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE
    );
    CREATE TABLE IF NOT EXISTS videos (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'processing',
      error TEXT,
      duration REAL,
      qualities TEXT NOT NULL DEFAULT '[]',
      original_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS tags (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL UNIQUE
    );
    CREATE TABLE IF NOT EXISTS video_tags (
      video_id TEXT NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
      tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
      PRIMARY KEY (video_id, tag_id)
    );
  `);
  return db;
}
```

- [ ] **Step 3: Smoke check**

Run: `node -e "import('./src/db.js').then(m=>{const d=m.openDb(':memory:');console.log(d.prepare(\"select count(*) c from sqlite_master where type='table'\").get())})"`
Expected: `{ c: 4 }` (tables: categories, videos, tags, video_tags).

- [ ] **Step 4: Commit**

```bash
git add src/config.js src/db.js
git commit -m "feat: config and sqlite schema"
```

---

### Task 3: Video repository (TDD)

**Files:**
- Create: `video-site/src/videos.js`
- Test: `video-site/tests/videos.test.js`

- [ ] **Step 1: Write the failing tests**

`tests/videos.test.js`:
```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createVideoRepo } from '../src/videos.js';

function setup() {
  const repo = createVideoRepo(openDb(':memory:'));
  return repo;
}

test('create + get returns processing video with defaults', () => {
  const repo = setup();
  repo.create({ id: 'a1', title: 'טיול', originalName: 'trip.mov' });
  const v = repo.get('a1');
  assert.equal(v.title, 'טיול');
  assert.equal(v.status, 'processing');
  assert.deepEqual(v.tags, []);
  assert.deepEqual(v.qualities, []);
  assert.equal(v.category, null);
});

test('setReady stores duration and qualities', () => {
  const repo = setup();
  repo.create({ id: 'a1', title: 't', originalName: '' });
  repo.setReady('a1', { duration: 12.5, qualities: [{ name: '720p', height: 720 }] });
  const v = repo.get('a1');
  assert.equal(v.status, 'ready');
  assert.equal(v.duration, 12.5);
  assert.deepEqual(v.qualities, [{ name: '720p', height: 720 }]);
});

test('setFailed stores error; setProcessing clears it', () => {
  const repo = setup();
  repo.create({ id: 'a1', title: 't', originalName: '' });
  repo.setFailed('a1', 'boom');
  assert.equal(repo.get('a1').status, 'failed');
  assert.equal(repo.get('a1').error, 'boom');
  repo.setProcessing('a1');
  assert.equal(repo.get('a1').status, 'processing');
  assert.equal(repo.get('a1').error, null);
});

test('update sets fields, category and tags (replacing old tags)', () => {
  const repo = setup();
  const cat = repo.createCategory('משפחה');
  repo.create({ id: 'a1', title: 't', originalName: '' });
  repo.update('a1', { title: 'חדש', description: 'תיאור', categoryId: cat.id, tags: ['חתונה', 'קיץ'] });
  let v = repo.get('a1');
  assert.equal(v.title, 'חדש');
  assert.equal(v.category, 'משפחה');
  assert.deepEqual(v.tags, ['חתונה', 'קיץ']);
  repo.update('a1', { title: 'חדש', description: '', categoryId: null, tags: ['קיץ'] });
  v = repo.get('a1');
  assert.equal(v.category, null);
  assert.deepEqual(v.tags, ['קיץ']);
});

test('list hides non-ready by default and filters by q/category/tag', () => {
  const repo = setup();
  const fam = repo.createCategory('משפחה');
  const work = repo.createCategory('עבודה');
  for (const id of ['a', 'b', 'c', 'd']) repo.create({ id, title: 'סרט ' + id, originalName: '' });
  repo.update('a', { title: 'חתונה של דנה', description: '', categoryId: fam.id, tags: ['חתונה'] });
  repo.update('b', { title: 'ישיבה', description: 'סיכום רבעון', categoryId: work.id, tags: [] });
  repo.update('c', { title: 'טיול', description: '', categoryId: fam.id, tags: ['קיץ'] });
  for (const id of ['a', 'b', 'c']) repo.setReady(id, { duration: 1, qualities: [] });
  // d stays processing

  assert.deepEqual(repo.list().map(v => v.id).sort(), ['a', 'b', 'c']);
  assert.equal(repo.list({ includeUnready: true }).length, 4);
  assert.deepEqual(repo.list({ q: 'חתונה' }).map(v => v.id), ['a']);
  assert.deepEqual(repo.list({ q: 'רבעון' }).map(v => v.id), ['b']);
  assert.deepEqual(repo.list({ category: fam.id }).map(v => v.id).sort(), ['a', 'c']);
  assert.deepEqual(repo.list({ tag: 'קיץ' }).map(v => v.id), ['c']);
  assert.deepEqual(repo.list({ category: fam.id, tag: 'קיץ' }).map(v => v.id), ['c']);
});

test('q treats % and _ literally', () => {
  const repo = setup();
  repo.create({ id: 'a', title: '100% כיף', originalName: '' });
  repo.create({ id: 'b', title: 'רגיל', originalName: '' });
  repo.setReady('a', { duration: 1, qualities: [] });
  repo.setReady('b', { duration: 1, qualities: [] });
  assert.deepEqual(repo.list({ q: '%' }).map(v => v.id), ['a']);
});

test('remove deletes video and its tag links', () => {
  const repo = setup();
  repo.create({ id: 'a', title: 't', originalName: '' });
  repo.update('a', { title: 't', description: '', categoryId: null, tags: ['x'] });
  repo.remove('a');
  assert.equal(repo.get('a'), null);
});

test('categories: unique names, delete clears video category', () => {
  const repo = setup();
  const c = repo.createCategory('א');
  assert.throws(() => repo.createCategory('א'));
  repo.create({ id: 'a', title: 't', originalName: '' });
  repo.update('a', { title: 't', description: '', categoryId: c.id, tags: [] });
  repo.deleteCategory(c.id);
  assert.equal(repo.get('a').category, null);
  assert.deepEqual(repo.listCategories(), []);
});

test('listTags returns only tags used by ready videos', () => {
  const repo = setup();
  repo.create({ id: 'a', title: 't', originalName: '' });
  repo.create({ id: 'b', title: 't', originalName: '' });
  repo.update('a', { title: 't', description: '', categoryId: null, tags: ['x'] });
  repo.update('b', { title: 't', description: '', categoryId: null, tags: ['y'] });
  repo.setReady('a', { duration: 1, qualities: [] });
  assert.deepEqual(repo.listTags(), ['x']);
});

test('listProcessing returns processing ids only', () => {
  const repo = setup();
  repo.create({ id: 'a', title: 't', originalName: '' });
  repo.create({ id: 'b', title: 't', originalName: '' });
  repo.setReady('b', { duration: 1, qualities: [] });
  assert.deepEqual(repo.listProcessing().map(v => v.id), ['a']);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test`
Expected: FAIL — cannot find module `../src/videos.js`.

- [ ] **Step 3: Implement videos.js**

```js
function escapeLike(s) {
  return s.replace(/[\\%_]/g, ch => '\\' + ch);
}

export function createVideoRepo(db) {
  const base = `SELECT v.*, c.name AS category_name
                FROM videos v LEFT JOIN categories c ON c.id = v.category_id`;
  const tagsOf = db.prepare(`
    SELECT t.name FROM tags t JOIN video_tags vt ON vt.tag_id = t.id
    WHERE vt.video_id = ? ORDER BY t.name`);

  function hydrate(row) {
    if (!row) return null;
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      categoryId: row.category_id,
      category: row.category_name ?? null,
      status: row.status,
      error: row.error,
      duration: row.duration,
      qualities: JSON.parse(row.qualities),
      originalName: row.original_name,
      createdAt: row.created_at,
      tags: tagsOf.all(row.id).map(r => r.name),
    };
  }

  function inTransaction(fn) {
    db.exec('BEGIN');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  function setTags(videoId, names) {
    db.prepare('DELETE FROM video_tags WHERE video_id = ?').run(videoId);
    for (const name of names) {
      db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)').run(name);
      const tag = db.prepare('SELECT id FROM tags WHERE name = ?').get(name);
      db.prepare('INSERT OR IGNORE INTO video_tags (video_id, tag_id) VALUES (?, ?)').run(videoId, tag.id);
    }
  }

  return {
    create({ id, title, originalName = '' }) {
      db.prepare('INSERT INTO videos (id, title, original_name) VALUES (?, ?, ?)').run(id, title, originalName);
      return this.get(id);
    },

    get(id) {
      return hydrate(db.prepare(`${base} WHERE v.id = ?`).get(id));
    },

    list({ q, category, tag, includeUnready = false } = {}) {
      const where = [];
      const params = [];
      if (!includeUnready) where.push("v.status = 'ready'");
      if (q) {
        const like = `%${escapeLike(q)}%`;
        where.push("(v.title LIKE ? ESCAPE '\\' OR v.description LIKE ? ESCAPE '\\')");
        params.push(like, like);
      }
      if (category) {
        where.push('v.category_id = ?');
        params.push(Number(category));
      }
      if (tag) {
        where.push(`EXISTS (SELECT 1 FROM video_tags vt JOIN tags t ON t.id = vt.tag_id
                            WHERE vt.video_id = v.id AND t.name = ?)`);
        params.push(tag);
      }
      const sql = `${base} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
                   ORDER BY v.created_at DESC, v.rowid DESC`;
      return db.prepare(sql).all(...params).map(hydrate);
    },

    update(id, { title, description, categoryId, tags }) {
      inTransaction(() => {
        db.prepare('UPDATE videos SET title = ?, description = ?, category_id = ? WHERE id = ?')
          .run(title, description, categoryId, id);
        setTags(id, tags);
      });
      return this.get(id);
    },

    setReady(id, { duration, qualities }) {
      db.prepare("UPDATE videos SET status = 'ready', error = NULL, duration = ?, qualities = ? WHERE id = ?")
        .run(duration, JSON.stringify(qualities), id);
    },

    setFailed(id, error) {
      db.prepare("UPDATE videos SET status = 'failed', error = ? WHERE id = ?").run(error, id);
    },

    setProcessing(id) {
      db.prepare("UPDATE videos SET status = 'processing', error = NULL WHERE id = ?").run(id);
    },

    remove(id) {
      db.prepare('DELETE FROM videos WHERE id = ?').run(id);
    },

    listProcessing() {
      return db.prepare(`${base} WHERE v.status = 'processing'`).all().map(hydrate);
    },

    listCategories() {
      return db.prepare('SELECT id, name FROM categories ORDER BY name').all()
        .map(r => ({ id: r.id, name: r.name }));
    },

    createCategory(name) {
      const info = db.prepare('INSERT INTO categories (name) VALUES (?)').run(name);
      return { id: Number(info.lastInsertRowid), name };
    },

    deleteCategory(id) {
      db.prepare('DELETE FROM categories WHERE id = ?').run(id);
    },

    categoryExists(id) {
      return !!db.prepare('SELECT 1 FROM categories WHERE id = ?').get(id);
    },

    listTags() {
      return db.prepare(`
        SELECT DISTINCT t.name FROM tags t
        JOIN video_tags vt ON vt.tag_id = t.id
        JOIN videos v ON v.id = vt.video_id
        WHERE v.status = 'ready' ORDER BY t.name`).all().map(r => r.name);
    },
  };
}
```

- [ ] **Step 4: Run tests**

Run: `npm test`
Expected: all `videos.test.js` tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/videos.js tests/videos.test.js
git commit -m "feat: video repository with search, categories and tags"
```

---

### Task 4: Input validation (TDD)

**Files:**
- Create: `video-site/src/validate.js`
- Test: `video-site/tests/validate.test.js`

- [ ] **Step 1: Write failing tests**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseVideoPatch, parseCategoryName } from '../src/validate.js';

test('valid patch is normalized', () => {
  const r = parseVideoPatch({ title: '  שלום ', description: 'x', categoryId: 3, tags: [' א ', 'ב', 'א'] });
  assert.deepEqual(r.value, { title: 'שלום', description: 'x', categoryId: 3, tags: ['א', 'ב'] });
});

test('categoryId may be null; description defaults to empty', () => {
  const r = parseVideoPatch({ title: 't', categoryId: null, tags: [] });
  assert.deepEqual(r.value, { title: 't', description: '', categoryId: null, tags: [] });
});

test('rejects empty or too long title', () => {
  assert.ok(parseVideoPatch({ title: '   ', tags: [] }).error);
  assert.ok(parseVideoPatch({ title: 'x'.repeat(201), tags: [] }).error);
});

test('rejects bad categoryId, bad tags, too many tags', () => {
  assert.ok(parseVideoPatch({ title: 't', categoryId: 'a', tags: [] }).error);
  assert.ok(parseVideoPatch({ title: 't', tags: 'x' }).error);
  assert.ok(parseVideoPatch({ title: 't', tags: [5] }).error);
  assert.ok(parseVideoPatch({ title: 't', tags: ['x'.repeat(31)] }).error);
  assert.ok(parseVideoPatch({ title: 't', tags: Array.from({ length: 21 }, (_, i) => 't' + i) }).error);
});

test('parseCategoryName trims and bounds', () => {
  assert.equal(parseCategoryName(' משפחה ').value, 'משפחה');
  assert.ok(parseCategoryName('').error);
  assert.ok(parseCategoryName('x'.repeat(41)).error);
  assert.ok(parseCategoryName(7).error);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test`
Expected: FAIL — cannot find module `../src/validate.js`.

- [ ] **Step 3: Implement validate.js**

```js
export function parseVideoPatch(body) {
  const b = body ?? {};
  if (typeof b.title !== 'string') return { error: 'כותרת חובה' };
  const title = b.title.trim();
  if (!title) return { error: 'כותרת חובה' };
  if (title.length > 200) return { error: 'כותרת ארוכה מדי (עד 200 תווים)' };

  const description = b.description ?? '';
  if (typeof description !== 'string' || description.length > 5000) {
    return { error: 'תיאור לא תקין (עד 5000 תווים)' };
  }

  const categoryId = b.categoryId ?? null;
  if (categoryId !== null && !Number.isInteger(categoryId)) return { error: 'קטגוריה לא תקינה' };

  if (!Array.isArray(b.tags)) return { error: 'תגיות לא תקינות' };
  const tags = [];
  for (const t of b.tags) {
    if (typeof t !== 'string') return { error: 'תגיות לא תקינות' };
    const name = t.trim();
    if (!name) continue;
    if (name.length > 30) return { error: 'תגית ארוכה מדי (עד 30 תווים)' };
    if (!tags.includes(name)) tags.push(name);
  }
  if (tags.length > 20) return { error: 'יותר מדי תגיות (עד 20)' };

  return { value: { title, description, categoryId, tags } };
}

export function parseCategoryName(name) {
  if (typeof name !== 'string') return { error: 'שם קטגוריה חובה' };
  const value = name.trim();
  if (!value) return { error: 'שם קטגוריה חובה' };
  if (value.length > 40) return { error: 'שם קטגוריה ארוך מדי (עד 40 תווים)' };
  return { value };
}
```

- [ ] **Step 4: Run tests**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/validate.js tests/validate.test.js
git commit -m "feat: validate admin edit payloads"
```

---

### Task 5: Auth (TDD)

**Files:**
- Create: `video-site/src/auth.js`
- Test: `video-site/tests/auth.test.js`

- [ ] **Step 1: Write failing tests**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { signSession, verifySession, safeEqual, createLoginLimiter, parseCookies } from '../src/auth.js';

test('signed session verifies, wrong secret / tampering / expiry fail', () => {
  const t = signSession('s3cret', 1000);
  assert.equal(verifySession('s3cret', t, 2000), true);
  assert.equal(verifySession('other', t, 2000), false);
  assert.equal(verifySession('s3cret', t.replace(/.$/, c => (c === 'a' ? 'b' : 'a')), 2000), false);
  assert.equal(verifySession('s3cret', t, 1000 + 8 * 24 * 3600 * 1000), false);
  assert.equal(verifySession('s3cret', undefined, 2000), false);
  assert.equal(verifySession('s3cret', 'garbage', 2000), false);
});

test('safeEqual compares strings of different lengths without throwing', () => {
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abcd'), false);
  assert.equal(safeEqual('', 'x'), false);
});

test('login limiter blocks after max failures and unblocks after window', () => {
  const l = createLoginLimiter({ max: 3, windowMs: 1000 });
  assert.equal(l.isBlocked('ip', 0), false);
  l.recordFailure('ip', 0); l.recordFailure('ip', 1); l.recordFailure('ip', 2);
  assert.equal(l.isBlocked('ip', 3), true);
  assert.equal(l.isBlocked('other', 3), false);
  assert.equal(l.isBlocked('ip', 2000), false);
  l.recordFailure('ip', 2000); l.clear('ip');
  assert.equal(l.isBlocked('ip', 2001), false);
});

test('parseCookies', () => {
  assert.deepEqual(parseCookies('a=1; session=x.y; b=2'), { a: '1', session: 'x.y', b: '2' });
  assert.deepEqual(parseCookies(undefined), {});
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test`
Expected: FAIL — cannot find module `../src/auth.js`.

- [ ] **Step 3: Implement auth.js**

```js
import { createHmac, timingSafeEqual } from 'node:crypto';

export const COOKIE_NAME = 'session';
export const SESSION_MAX_AGE_MS = 7 * 24 * 3600 * 1000;

function hmac(secret, data) {
  return createHmac('sha256', secret).update(data).digest();
}

export function safeEqual(a, b) {
  // Hash first so inputs of different length compare in constant time.
  return timingSafeEqual(hmac('cmp', String(a)), hmac('cmp', String(b)));
}

export function signSession(secret, now = Date.now()) {
  const exp = String(now + SESSION_MAX_AGE_MS);
  return `${exp}.${hmac(secret, exp).toString('hex')}`;
}

export function verifySession(secret, token, now = Date.now()) {
  if (typeof token !== 'string') return false;
  const [exp, sig] = token.split('.');
  if (!exp || !sig) return false;
  if (!safeEqual(sig, hmac(secret, exp).toString('hex'))) return false;
  return Number(exp) > now;
}

export function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

export function createLoginLimiter({ max = 5, windowMs = 15 * 60 * 1000 } = {}) {
  const attempts = new Map(); // ip -> { count, first }
  return {
    isBlocked(ip, now = Date.now()) {
      const a = attempts.get(ip);
      if (!a) return false;
      if (now - a.first >= windowMs) { attempts.delete(ip); return false; }
      return a.count >= max;
    },
    recordFailure(ip, now = Date.now()) {
      const a = attempts.get(ip);
      if (!a || now - a.first >= windowMs) attempts.set(ip, { count: 1, first: now });
      else a.count += 1;
    },
    clear(ip) { attempts.delete(ip); },
  };
}

export function createRequireAdmin(secret) {
  return function requireAdmin(req, res, next) {
    const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
    if (verifySession(secret, token)) return next();
    res.status(401).json({ error: 'נדרשת התחברות' });
  };
}
```

- [ ] **Step 4: Run tests**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/auth.js tests/auth.test.js
git commit -m "feat: admin session signing, login limiter, requireAdmin"
```

---

### Task 6: ffmpeg helpers (pure plan TDD + real integration)

**Files:**
- Create: `video-site/src/ffmpeg.js`
- Test: `video-site/tests/ffmpeg.test.js`

- [ ] **Step 1: Write failing tests**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { planRenditions, probe, transcode, thumbnail } from '../src/ffmpeg.js';

test('planRenditions never upscales', () => {
  assert.deepEqual(planRenditions(2160).map(r => r.name), ['1080p', '720p', '360p']);
  assert.deepEqual(planRenditions(1080).map(r => r.name), ['1080p', '720p', '360p']);
  assert.deepEqual(planRenditions(720).map(r => r.name), ['720p', '360p']);
  assert.deepEqual(planRenditions(480).map(r => r.name), ['360p']);
});

test('planRenditions falls back to source height when smaller than 360', () => {
  const r = planRenditions(241);
  assert.equal(r.length, 1);
  assert.equal(r[0].height, 240); // rounded down to even
  assert.equal(r[0].name, '240p');
});

function makeSample(dir, name, size = '640x360') {
  const file = path.join(dir, name);
  execFileSync('ffmpeg', [
    '-y', '-f', 'lavfi', '-i', `testsrc=duration=2:size=${size}:rate=25`,
    '-f', 'lavfi', '-i', 'sine=duration=2', '-shortest', '-pix_fmt', 'yuv420p', file,
  ], { stdio: 'ignore' });
  return file;
}

test('probe reads height and duration; rejects non-video', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ff-'));
  const sample = makeSample(dir, 'in.mp4');
  const info = await probe(sample);
  assert.equal(info.height, 360);
  assert.ok(info.duration > 1.5 && info.duration < 2.5);

  const txt = path.join(dir, 'x.txt');
  (await import('node:fs')).writeFileSync(txt, 'hello');
  await assert.rejects(() => probe(txt));
});

test('transcode and thumbnail produce files', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'ff-'));
  const sample = makeSample(dir, 'in.mp4');
  const out = path.join(dir, '360p.mp4');
  await transcode(sample, out, { name: '360p', height: 360, vbitrate: '800k' });
  assert.ok(statSync(out).size > 1000);
  assert.equal((await probe(out)).height, 360);

  const thumb = path.join(dir, 'thumb.jpg');
  await thumbnail(sample, thumb, 2);
  assert.ok(existsSync(thumb));
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test`
Expected: FAIL — cannot find module `../src/ffmpeg.js`.

- [ ] **Step 3: Implement ffmpeg.js**

```js
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const run = promisify(execFile);

export const LADDER = [
  { name: '1080p', height: 1080, vbitrate: '5000k' },
  { name: '720p', height: 720, vbitrate: '2800k' },
  { name: '360p', height: 360, vbitrate: '800k' },
];

export function planRenditions(sourceHeight) {
  const fit = LADDER.filter(r => r.height <= sourceHeight);
  if (fit.length) return fit;
  const even = Math.max(2, sourceHeight - (sourceHeight % 2));
  return [{ name: `${even}p`, height: even, vbitrate: '800k' }];
}

export async function probe(file) {
  let stdout;
  try {
    ({ stdout } = await run('ffprobe', [
      '-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file,
    ], { maxBuffer: 10 * 1024 * 1024 }));
  } catch {
    throw new Error('הקובץ אינו סרטון תקין');
  }
  const data = JSON.parse(stdout);
  const video = (data.streams ?? []).find(s => s.codec_type === 'video' && s.height);
  if (!video) throw new Error('הקובץ אינו סרטון תקין');
  return {
    height: video.height,
    duration: Number(data.format?.duration ?? video.duration ?? 0),
  };
}

export async function transcode(input, output, rendition) {
  const maxrate = rendition.vbitrate;
  const bufsize = `${parseInt(maxrate, 10) * 2}k`;
  await run('ffmpeg', [
    '-y', '-i', input,
    '-vf', `scale=-2:${rendition.height}`,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
    '-maxrate', maxrate, '-bufsize', bufsize, '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '128k',
    '-movflags', '+faststart',
    output,
  ], { maxBuffer: 10 * 1024 * 1024 });
}

export async function thumbnail(input, output, duration) {
  const at = Math.min(1, Math.max(0, duration / 2));
  await run('ffmpeg', [
    '-y', '-ss', String(at), '-i', input,
    '-frames:v', '1', '-vf', 'scale=480:-2', output,
  ], { maxBuffer: 10 * 1024 * 1024 });
}

export const ffmpeg = { probe, planRenditions, transcode, thumbnail };
```

- [ ] **Step 4: Run tests**

Run: `npm test`
Expected: PASS (needs ffmpeg/ffprobe on PATH — they are installed).

- [ ] **Step 5: Commit**

```bash
git add src/ffmpeg.js tests/ffmpeg.test.js
git commit -m "feat: ffmpeg probe, rendition plan, transcode, thumbnail"
```

---

### Task 7: Storage and worker (TDD with fake ffmpeg)

**Files:**
- Create: `video-site/src/storage.js`, `video-site/src/worker.js`
- Test: `video-site/tests/worker.test.js`

- [ ] **Step 1: Write failing tests**

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openDb } from '../src/db.js';
import { createVideoRepo } from '../src/videos.js';
import { createStorage } from '../src/storage.js';
import { createWorker } from '../src/worker.js';

function setup(fakeFfmpeg) {
  const repo = createVideoRepo(openDb(':memory:'));
  const storage = createStorage(mkdtempSync(path.join(tmpdir(), 'st-')));
  storage.init();
  const worker = createWorker({ repo, storage, ffmpeg: fakeFfmpeg, log: () => {} });
  return { repo, storage, worker };
}

const okFfmpeg = (calls = []) => ({
  probe: async () => ({ height: 720, duration: 9 }),
  planRenditions: h => [{ name: '720p', height: 720, vbitrate: '2800k' }, { name: '360p', height: 360, vbitrate: '800k' }],
  transcode: async (i, o, r) => { calls.push(r.name); },
  thumbnail: async () => {},
});

test('worker processes queued video to ready', async () => {
  const calls = [];
  const { repo, worker } = setup(okFfmpeg(calls));
  repo.create({ id: 'v1', title: 't' });
  worker.enqueue('v1');
  await worker.drain();
  const v = repo.get('v1');
  assert.equal(v.status, 'ready');
  assert.equal(v.duration, 9);
  assert.deepEqual(v.qualities, [{ name: '720p', height: 720 }, { name: '360p', height: 360 }]);
  assert.deepEqual(calls, ['720p', '360p']);
});

test('worker marks failed with message when ffmpeg throws, and continues with next', async () => {
  const ff = okFfmpeg();
  let n = 0;
  ff.probe = async () => { if (n++ === 0) throw new Error('הקובץ אינו סרטון תקין'); return { height: 720, duration: 1 }; };
  const { repo, worker } = setup(ff);
  repo.create({ id: 'bad', title: 't' });
  repo.create({ id: 'good', title: 't' });
  worker.enqueue('bad'); worker.enqueue('good');
  await worker.drain();
  assert.equal(repo.get('bad').status, 'failed');
  assert.equal(repo.get('bad').error, 'הקובץ אינו סרטון תקין');
  assert.equal(repo.get('good').status, 'ready');
});

test('recover re-enqueues videos stuck in processing', async () => {
  const { repo, worker } = setup(okFfmpeg());
  repo.create({ id: 'stuck', title: 't' });
  worker.recover();
  await worker.drain();
  assert.equal(repo.get('stuck').status, 'ready');
});

test('retry resets failed video and reprocesses', async () => {
  const ff = okFfmpeg();
  let fail = true;
  ff.probe = async () => { if (fail) throw new Error('x'); return { height: 720, duration: 1 }; };
  const { repo, worker } = setup(ff);
  repo.create({ id: 'v', title: 't' });
  worker.enqueue('v'); await worker.drain();
  assert.equal(repo.get('v').status, 'failed');
  fail = false;
  worker.retry('v'); await worker.drain();
  assert.equal(repo.get('v').status, 'ready');
});

test('storage removeVideo deletes all files for an id', async () => {
  const { storage } = setup(okFfmpeg());
  const fs = await import('node:fs');
  fs.writeFileSync(storage.originalPath('abc'), 'x');
  fs.writeFileSync(storage.originalPath('abc') + '.json', '{}');
  storage.ensureVideoDir('abc');
  fs.writeFileSync(storage.videoPath('abc', '720p'), 'x');
  fs.writeFileSync(storage.thumbPath('abc'), 'x');
  storage.removeVideo('abc');
  assert.equal(fs.existsSync(storage.originalPath('abc')), false);
  assert.equal(fs.existsSync(storage.originalPath('abc') + '.json'), false);
  assert.equal(fs.existsSync(storage.videoPath('abc', '720p')), false);
  assert.equal(fs.existsSync(storage.thumbPath('abc')), false);
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test`
Expected: FAIL — cannot find module `../src/storage.js`.

- [ ] **Step 3: Implement storage.js**

```js
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';

export function createStorage(root) {
  const dirs = {
    originals: path.join(root, 'originals'),
    videos: path.join(root, 'videos'),
    thumbs: path.join(root, 'thumbs'),
  };
  return {
    root,
    dirs,
    init() {
      for (const d of Object.values(dirs)) mkdirSync(d, { recursive: true });
    },
    originalPath: id => path.join(dirs.originals, id),
    videoPath: (id, quality) => path.join(dirs.videos, id, `${quality}.mp4`),
    thumbPath: id => path.join(dirs.thumbs, `${id}.jpg`),
    ensureVideoDir(id) {
      mkdirSync(path.join(dirs.videos, id), { recursive: true });
    },
    removeVideo(id) {
      rmSync(path.join(dirs.originals, id), { force: true });
      rmSync(path.join(dirs.originals, `${id}.json`), { force: true });
      rmSync(path.join(dirs.videos, id), { recursive: true, force: true });
      rmSync(path.join(dirs.thumbs, `${id}.jpg`), { force: true });
    },
  };
}
```

- [ ] **Step 4: Implement worker.js**

```js
export function createWorker({ repo, storage, ffmpeg, log = console.error }) {
  const queue = [];
  let current = Promise.resolve();
  let running = false;

  async function processOne(id) {
    try {
      const source = storage.originalPath(id);
      const info = await ffmpeg.probe(source);
      const renditions = ffmpeg.planRenditions(info.height);
      storage.ensureVideoDir(id);
      for (const r of renditions) {
        await ffmpeg.transcode(source, storage.videoPath(id, r.name), r);
      }
      await ffmpeg.thumbnail(source, storage.thumbPath(id), info.duration);
      repo.setReady(id, {
        duration: info.duration,
        qualities: renditions.map(r => ({ name: r.name, height: r.height })),
      });
    } catch (e) {
      log(`processing ${id} failed:`, e);
      repo.setFailed(id, String(e.message ?? e).slice(0, 500));
    }
  }

  async function loop() {
    try {
      while (queue.length) await processOne(queue.shift());
    } finally {
      running = false;
    }
  }

  return {
    enqueue(id) {
      if (!queue.includes(id)) queue.push(id);
      if (!running) {
        running = true;
        current = loop();
      }
    },
    retry(id) {
      repo.setProcessing(id);
      this.enqueue(id);
    },
    recover() {
      for (const v of repo.listProcessing()) this.enqueue(v.id);
    },
    drain: () => current,
  };
}
```

- [ ] **Step 5: Run tests**

Run: `npm test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/storage.js src/worker.js tests/worker.test.js
git commit -m "feat: local storage and serial processing worker"
```

---

### Task 8: HTTP app — auth, public API, media (TDD)

**Files:**
- Create: `video-site/src/routes/auth.js`, `src/routes/public.js`, `src/routes/media.js`, `src/routes/admin.js`, `src/app.js`, `tests/helpers.js`
- Test: `video-site/tests/api.test.js`

- [ ] **Step 1: Write test helper**

`tests/helpers.js`:
```js
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openDb } from '../src/db.js';
import { createVideoRepo } from '../src/videos.js';
import { createStorage } from '../src/storage.js';
import { createWorker } from '../src/worker.js';
import { createUploadServer } from '../src/uploads.js';
import { createApp } from '../src/app.js';
import { ffmpeg as realFfmpeg } from '../src/ffmpeg.js';

export function buildTestApp({ ffmpeg = realFfmpeg } = {}) {
  const config = {
    adminPassword: 'pw123',
    sessionSecret: 'test-secret',
    storageDir: mkdtempSync(path.join(tmpdir(), 'app-')),
    secureCookies: false,
  };
  const repo = createVideoRepo(openDb(':memory:'));
  const storage = createStorage(config.storageDir);
  storage.init();
  const worker = createWorker({ repo, storage, ffmpeg, log: () => {} });
  const tusServer = createUploadServer({ storage, repo, worker });
  const app = createApp({ config, repo, storage, worker, tusServer });
  return { app, repo, storage, worker, config };
}

export async function loginAgent(request, app) {
  const agent = request.agent(app);
  await agent.post('/api/login').send({ password: 'pw123' }).expect(200);
  return agent;
}

// Makes a ready video with fake files on disk (no ffmpeg needed).
export function seedReadyVideo({ repo, storage }, id, extra = {}) {
  repo.create({ id, title: extra.title ?? 'סרטון ' + id });
  storage.ensureVideoDir(id);
  writeFileSync(storage.videoPath(id, '720p'), Buffer.from('0123456789'));
  writeFileSync(storage.thumbPath(id), 'jpg');
  repo.setReady(id, { duration: 10, qualities: [{ name: '720p', height: 720 }] });
  if (extra.update) repo.update(id, extra.update);
}
```

- [ ] **Step 2: Write failing tests**

`tests/api.test.js`:
```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { buildTestApp, loginAgent, seedReadyVideo } from './helpers.js';

test('GET /api/session reports not admin by default', async () => {
  const { app } = buildTestApp();
  const res = await request(app).get('/api/session').expect(200);
  assert.deepEqual(res.body, { admin: false });
});

test('login: wrong password 401, right password sets cookie, session true', async () => {
  const { app } = buildTestApp();
  await request(app).post('/api/login').send({ password: 'nope' }).expect(401);
  const agent = request.agent(app);
  const res = await agent.post('/api/login').send({ password: 'pw123' }).expect(200);
  assert.match(res.headers['set-cookie'][0], /HttpOnly/);
  assert.deepEqual((await agent.get('/api/session')).body, { admin: true });
  await agent.post('/api/logout').expect(200);
  assert.deepEqual((await agent.get('/api/session')).body, { admin: false });
});

test('login is rate limited after repeated failures', async () => {
  const { app } = buildTestApp();
  for (let i = 0; i < 5; i++) await request(app).post('/api/login').send({ password: 'x' }).expect(401);
  await request(app).post('/api/login').send({ password: 'pw123' }).expect(429);
});

test('public list only shows ready videos and hides internal fields', async () => {
  const ctx = buildTestApp();
  seedReadyVideo(ctx, 'ready1');
  ctx.repo.create({ id: 'pending1', title: 'ממתין' });
  const res = await request(ctx.app).get('/api/videos').expect(200);
  assert.deepEqual(res.body.map(v => v.id), ['ready1']);
  assert.equal(res.body[0].error, undefined);
  assert.equal(res.body[0].originalName, undefined);
  assert.equal(res.body[0].status, undefined);
  await request(ctx.app).get('/api/videos/pending1').expect(404);
  await request(ctx.app).get('/api/videos/ready1').expect(200);
});

test('public list supports q, category and tag filters', async () => {
  const ctx = buildTestApp();
  const cat = ctx.repo.createCategory('משפחה');
  seedReadyVideo(ctx, 'a', { update: { title: 'חתונה', description: '', categoryId: cat.id, tags: ['קיץ'] } });
  seedReadyVideo(ctx, 'b', { update: { title: 'אחר', description: '', categoryId: null, tags: [] } });
  assert.deepEqual((await request(ctx.app).get('/api/videos?q=חתונה')).body.map(v => v.id), ['a']);
  assert.deepEqual((await request(ctx.app).get(`/api/videos?category=${cat.id}`)).body.map(v => v.id), ['a']);
  assert.deepEqual((await request(ctx.app).get('/api/videos?tag=קיץ')).body.map(v => v.id), ['a']);
  assert.deepEqual((await request(ctx.app).get('/api/categories')).body, [{ id: cat.id, name: 'משפחה' }]);
  assert.deepEqual((await request(ctx.app).get('/api/tags')).body, ['קיץ']);
});

test('media: serves ranges, thumbnail, rejects bad ids/qualities and unready', async () => {
  const ctx = buildTestApp();
  seedReadyVideo(ctx, 'abc123');
  const full = await request(ctx.app).get('/media/abc123/720p.mp4').expect(200);
  assert.equal(full.headers['accept-ranges'], 'bytes');
  const part = await request(ctx.app).get('/media/abc123/720p.mp4').set('Range', 'bytes=2-5').expect(206);
  assert.equal(part.headers['content-range'], 'bytes 2-5/10');
  await request(ctx.app).get('/media/abc123/thumb.jpg').expect(200);
  await request(ctx.app).get('/media/abc123/1080p.mp4').expect(404);
  await request(ctx.app).get('/media/..%2F..%2Fx/720p.mp4').expect(404);
  ctx.repo.create({ id: 'pend', title: 't' });
  await request(ctx.app).get('/media/pend/720p.mp4').expect(404);
});

test('admin endpoints require login', async () => {
  const { app } = buildTestApp();
  await request(app).get('/api/admin/videos').expect(401);
  await request(app).patch('/api/admin/videos/x').send({}).expect(401);
  await request(app).delete('/api/admin/videos/x').expect(401);
  await request(app).post('/api/admin/categories').send({ name: 'x' }).expect(401);
});

test('admin: list all, edit, categories, retry, delete', async () => {
  const ctx = buildTestApp();
  seedReadyVideo(ctx, 'v1');
  ctx.repo.create({ id: 'p1', title: 'ממתין' });
  const agent = await loginAgent(request, ctx.app);

  const all = await agent.get('/api/admin/videos').expect(200);
  assert.equal(all.body.length, 2);
  assert.ok(all.body.every(v => 'status' in v));

  const cat = (await agent.post('/api/admin/categories').send({ name: 'טיולים' }).expect(201)).body;
  await agent.post('/api/admin/categories').send({ name: 'טיולים' }).expect(409);

  const patched = await agent.patch('/api/admin/videos/v1')
    .send({ title: 'חדש', description: 'ד', categoryId: cat.id, tags: ['א', 'ב'] }).expect(200);
  assert.equal(patched.body.category, 'טיולים');
  assert.deepEqual(patched.body.tags, ['א', 'ב']);
  await agent.patch('/api/admin/videos/v1').send({ title: '', tags: [] }).expect(400);
  await agent.patch('/api/admin/videos/v1').send({ title: 'x', categoryId: 999, tags: [] }).expect(400);
  await agent.patch('/api/admin/videos/nope').send({ title: 'x', tags: [] }).expect(404);

  ctx.repo.setFailed('p1', 'boom');
  await agent.post('/api/admin/videos/p1/retry').expect(202);

  await agent.delete('/api/admin/videos/v1').expect(204);
  await request(ctx.app).get('/media/v1/720p.mp4').expect(404);
  await agent.delete(`/api/admin/categories/${cat.id}`).expect(204);
});
```

- [ ] **Step 3: Run to verify failure**

Run: `npm test`
Expected: FAIL — cannot find module (`uploads.js` / `app.js`). `uploads.js` is created in Task 9; to keep this task's tests running, create it now as a stub **and replace it in Task 9**:

`src/uploads.js` (temporary stub):
```js
export function createUploadServer() {
  return { handle(req, res) { res.statusCode = 501; res.end(); } };
}
```

- [ ] **Step 4: Implement routes/auth.js**

```js
import { Router } from 'express';
import {
  COOKIE_NAME, SESSION_MAX_AGE_MS, signSession, verifySession,
  safeEqual, createLoginLimiter, parseCookies,
} from '../auth.js';

export function authRoutes(config) {
  const router = Router();
  const limiter = createLoginLimiter();
  const secure = config.secureCookies ? '; Secure' : '';

  router.get('/api/session', (req, res) => {
    const token = parseCookies(req.headers.cookie)[COOKIE_NAME];
    res.json({ admin: verifySession(config.sessionSecret, token) });
  });

  router.post('/api/login', (req, res) => {
    const ip = req.ip;
    if (limiter.isBlocked(ip)) {
      return res.status(429).json({ error: 'יותר מדי ניסיונות, נסה שוב מאוחר יותר' });
    }
    const pw = req.body?.password;
    if (typeof pw !== 'string' || !config.adminPassword || !safeEqual(pw, config.adminPassword)) {
      limiter.recordFailure(ip);
      return res.status(401).json({ error: 'סיסמה שגויה' });
    }
    limiter.clear(ip);
    const token = signSession(config.sessionSecret);
    res.setHeader('Set-Cookie',
      `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_MAX_AGE_MS / 1000}${secure}`);
    res.json({ ok: true });
  });

  router.post('/api/logout', (req, res) => {
    res.setHeader('Set-Cookie', `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`);
    res.json({ ok: true });
  });

  return router;
}
```

- [ ] **Step 5: Implement routes/public.js**

```js
import { Router } from 'express';

export function toPublic(v) {
  return {
    id: v.id,
    title: v.title,
    description: v.description,
    category: v.category,
    categoryId: v.categoryId,
    tags: v.tags,
    duration: v.duration,
    qualities: v.qualities,
    createdAt: v.createdAt,
  };
}

export function publicRoutes(repo) {
  const router = Router();

  router.get('/api/videos', (req, res) => {
    const { q, category, tag } = req.query;
    const list = repo.list({
      q: typeof q === 'string' ? q.trim() : undefined,
      category: typeof category === 'string' ? category : undefined,
      tag: typeof tag === 'string' ? tag : undefined,
    });
    res.json(list.map(toPublic));
  });

  router.get('/api/videos/:id', (req, res) => {
    const v = repo.get(req.params.id);
    if (!v || v.status !== 'ready') return res.status(404).json({ error: 'לא נמצא' });
    res.json(toPublic(v));
  });

  router.get('/api/categories', (req, res) => res.json(repo.listCategories()));
  router.get('/api/tags', (req, res) => res.json(repo.listTags()));

  return router;
}
```

- [ ] **Step 6: Implement routes/media.js**

```js
import { Router } from 'express';
import { existsSync } from 'node:fs';

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const QUALITY_RE = /^\d{3,4}p$/;
const sendOpts = { acceptRanges: true, maxAge: '7d', headers: { 'Content-Disposition': 'inline' } };

export function mediaRoutes({ repo, storage }) {
  const router = Router();

  function readyVideo(id) {
    if (!ID_RE.test(id)) return null;
    const v = repo.get(id);
    return v && v.status === 'ready' ? v : null;
  }

  router.get('/media/:id/thumb.jpg', (req, res) => {
    if (!readyVideo(req.params.id)) return res.sendStatus(404);
    const file = storage.thumbPath(req.params.id);
    if (!existsSync(file)) return res.sendStatus(404);
    res.sendFile(file, sendOpts);
  });

  router.get('/media/:id/:quality.mp4', (req, res) => {
    const v = readyVideo(req.params.id);
    if (!v || !QUALITY_RE.test(req.params.quality)) return res.sendStatus(404);
    if (!v.qualities.some(q => q.name === req.params.quality)) return res.sendStatus(404);
    const file = storage.videoPath(v.id, req.params.quality);
    if (!existsSync(file)) return res.sendStatus(404);
    res.sendFile(file, sendOpts);
  });

  return router;
}
```

- [ ] **Step 7: Implement routes/admin.js**

```js
import { Router } from 'express';
import { parseVideoPatch, parseCategoryName } from '../validate.js';

export function adminRoutes({ repo, storage, worker }) {
  const router = Router();

  router.get('/videos', (req, res) => res.json(repo.list({ includeUnready: true })));

  router.patch('/videos/:id', (req, res) => {
    if (!repo.get(req.params.id)) return res.status(404).json({ error: 'לא נמצא' });
    const parsed = parseVideoPatch(req.body);
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    const { categoryId } = parsed.value;
    if (categoryId !== null && !repo.categoryExists(categoryId)) {
      return res.status(400).json({ error: 'קטגוריה לא קיימת' });
    }
    res.json(repo.update(req.params.id, parsed.value));
  });

  router.post('/videos/:id/retry', (req, res) => {
    const v = repo.get(req.params.id);
    if (!v) return res.status(404).json({ error: 'לא נמצא' });
    if (v.status !== 'failed') return res.status(409).json({ error: 'אפשר לנסות שוב רק סרטון שנכשל' });
    worker.retry(v.id);
    res.sendStatus(202);
  });

  router.delete('/videos/:id', (req, res) => {
    if (!repo.get(req.params.id)) return res.status(404).json({ error: 'לא נמצא' });
    repo.remove(req.params.id);
    storage.removeVideo(req.params.id);
    res.sendStatus(204);
  });

  router.post('/categories', (req, res) => {
    const parsed = parseCategoryName(req.body?.name);
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    try {
      res.status(201).json(repo.createCategory(parsed.value));
    } catch {
      res.status(409).json({ error: 'קטגוריה בשם הזה כבר קיימת' });
    }
  });

  router.delete('/categories/:id', (req, res) => {
    repo.deleteCategory(Number(req.params.id));
    res.sendStatus(204);
  });

  return router;
}
```

- [ ] **Step 8: Implement app.js**

```js
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequireAdmin } from './auth.js';
import { authRoutes } from './routes/auth.js';
import { publicRoutes } from './routes/public.js';
import { mediaRoutes } from './routes/media.js';
import { adminRoutes } from './routes/admin.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(here, '..', 'public');
const tusClient = path.join(here, '..', 'node_modules', 'tus-js-client', 'dist', 'tus.min.js');

export function createApp({ config, repo, storage, worker, tusServer }) {
  const app = express();
  app.disable('x-powered-by');
  const requireAdmin = createRequireAdmin(config.sessionSecret);

  // Mounted before body parsers: tus reads the raw request stream.
  app.all(['/uploads', '/uploads/*'], requireAdmin, (req, res) => tusServer.handle(req, res));

  app.use(express.json({ limit: '100kb' }));
  app.use(authRoutes(config));
  app.use(publicRoutes(repo));
  app.use(mediaRoutes({ repo, storage }));
  app.use('/api/admin', requireAdmin, adminRoutes({ repo, storage, worker }));

  app.get('/vendor/tus.js', (req, res) => res.sendFile(tusClient));
  app.use(express.static(publicDir));

  app.use((err, req, res, next) => {
    console.error(err);
    if (res.headersSent) return next(err);
    res.status(500).json({ error: 'שגיאת שרת' });
  });

  return app;
}
```

- [ ] **Step 9: Run tests**

Run: `npm test`
Expected: all `api.test.js` tests PASS.

- [ ] **Step 10: Commit**

```bash
git add src/routes src/app.js src/uploads.js tests/helpers.js tests/api.test.js
git commit -m "feat: express app with auth, public API, media streaming and admin API"
```

---

### Task 9: tus upload + entrypoint + end-to-end test

**Files:**
- Replace: `video-site/src/uploads.js`
- Create: `video-site/src/server.js`
- Test: `video-site/tests/e2e.test.js`

- [ ] **Step 1: Write failing end-to-end test**

`tests/e2e.test.js`:
```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { buildTestApp, loginAgent } from './helpers.js';

const b64 = s => Buffer.from(s, 'utf8').toString('base64');

function sampleVideo() {
  const file = path.join(mkdtempSync(path.join(tmpdir(), 'e2e-')), 'in.mp4');
  execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=640x360:rate=25',
    '-f', 'lavfi', '-i', 'sine=duration=2', '-shortest', '-pix_fmt', 'yuv420p', file], { stdio: 'ignore' });
  return readFileSync(file);
}

async function tusUpload(agent, data, metadata) {
  const create = await agent.post('/uploads')
    .set('Tus-Resumable', '1.0.0')
    .set('Upload-Length', String(data.length))
    .set('Upload-Metadata', metadata)
    .expect(201);
  const location = new URL(create.headers.location, 'http://x').pathname;
  await agent.patch(location)
    .set('Tus-Resumable', '1.0.0')
    .set('Upload-Offset', '0')
    .set('Content-Type', 'application/offset+octet-stream')
    .send(data)
    .expect(204);
  return location.split('/').pop();
}

test('uploads require login', async () => {
  const { app } = buildTestApp();
  await request(app).post('/uploads').set('Tus-Resumable', '1.0.0').set('Upload-Length', '10').expect(401);
});

test('upload -> processing -> ready -> playable from public API', async () => {
  const ctx = buildTestApp();
  const agent = await loginAgent(request, ctx.app);
  const id = await tusUpload(agent, sampleVideo(),
    `filename ${b64('trip.mp4')},title ${b64('טיול לים')}`);

  const admin = await agent.get('/api/admin/videos').expect(200);
  assert.equal(admin.body.length, 1);
  assert.equal(admin.body[0].title, 'טיול לים');

  await ctx.worker.drain();

  const pub = await request(ctx.app).get('/api/videos').expect(200);
  assert.equal(pub.body.length, 1);
  assert.equal(pub.body[0].id, id);
  assert.deepEqual(pub.body[0].qualities.map(q => q.name), ['360p']);
  await request(ctx.app).get(`/media/${id}/360p.mp4`).set('Range', 'bytes=0-99').expect(206);
  await request(ctx.app).get(`/media/${id}/thumb.jpg`).expect(200);
});

test('non-video upload ends as failed with a Hebrew message', async () => {
  const ctx = buildTestApp();
  const agent = await loginAgent(request, ctx.app);
  const id = await tusUpload(agent, Buffer.from('not a video at all'), `filename ${b64('x.txt')}`);
  await ctx.worker.drain();
  const v = ctx.repo.get(id);
  assert.equal(v.status, 'failed');
  assert.equal(v.error, 'הקובץ אינו סרטון תקין');
  assert.equal(v.title, 'x');
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm test`
Expected: FAIL — stub `uploads.js` responds 501.

- [ ] **Step 3: Replace uploads.js**

```js
import { Server } from '@tus/server';
import { FileStore } from '@tus/file-store';

const MAX_UPLOAD_BYTES = 20 * 1024 ** 3; // 20 GB

function stripExtension(name) {
  return name.replace(/\.[^./\\]+$/, '');
}

export function createUploadServer({ storage, repo, worker }) {
  return new Server({
    path: '/uploads',
    datastore: new FileStore({ directory: storage.dirs.originals }),
    maxSize: MAX_UPLOAD_BYTES,
    // @tus/server v1 signature: (req, res, upload) => res
    async onUploadFinish(req, res, upload) {
      const meta = upload.metadata ?? {};
      const filename = meta.filename ?? '';
      const title = (meta.title || stripExtension(filename) || 'ללא כותרת').slice(0, 200);
      repo.create({ id: upload.id, title, originalName: filename });
      worker.enqueue(upload.id);
      return res;
    },
  });
}
```

- [ ] **Step 4: Run tests**

Run: `npm test`
Expected: all tests PASS, including `e2e.test.js`. If tus returns a different status or `onUploadFinish` is not invoked, run `npm ls @tus/server` and confirm v1.x.

- [ ] **Step 5: Write server.js**

```js
import { openDb } from './db.js';
import { loadConfig } from './config.js';
import { createVideoRepo } from './videos.js';
import { createStorage } from './storage.js';
import { createWorker } from './worker.js';
import { createUploadServer } from './uploads.js';
import { createApp } from './app.js';
import { ffmpeg } from './ffmpeg.js';

try { process.loadEnvFile('.env'); } catch { /* .env is optional */ }

const config = loadConfig();
if (!config.adminPassword || !config.sessionSecret) {
  console.error('חסרים ADMIN_PASSWORD או SESSION_SECRET. העתק את .env.example ל-.env ומלא ערכים.');
  process.exit(1);
}

const storage = createStorage(config.storageDir);
storage.init();
const repo = createVideoRepo(openDb(config.dbFile));
const worker = createWorker({ repo, storage, ffmpeg });
worker.recover();
const tusServer = createUploadServer({ storage, repo, worker });
const app = createApp({ config, repo, storage, worker, tusServer });

app.listen(config.port, () => console.log(`האתר רץ על http://localhost:${config.port}`));
```

- [ ] **Step 6: Commit**

```bash
git add src/uploads.js src/server.js tests/e2e.test.js
git commit -m "feat: resumable tus uploads, server entrypoint, end-to-end test"
```

---

### Task 10: Frontend — shared styles and API client

> Before writing the UI, invoke the `frontend-design` skill and the `hebrew-rtl-best-practices` skill (logical CSS properties, `dir="rtl"`, Hebrew-capable font). Keep the stack plain HTML/CSS/ES modules, no framework. Never put server data into `innerHTML`; use `textContent` / DOM APIs.

**Files:**
- Create: `video-site/public/css/style.css`, `video-site/public/js/api.js`

- [ ] **Step 1: Write api.js**

```js
async function request(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error ?? 'שגיאה'), { status: res.status });
  return data;
}

export const api = {
  get: url => request('GET', url),
  post: (url, body) => request('POST', url, body ?? {}),
  patch: (url, body) => request('PATCH', url, body),
  del: url => request('DELETE', url),
};

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') node.className = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) node.append(c);
  return node;
}

export function formatDuration(sec) {
  const s = Math.round(sec ?? 0);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  const mm = String(m).padStart(h ? 2 : 1, '0'), rr = String(r).padStart(2, '0');
  return h ? `${h}:${mm}:${rr}` : `${mm}:${rr}`;
}

export function formatDate(iso) {
  return new Date(iso.replace(' ', 'T') + 'Z').toLocaleDateString('he-IL');
}
```

- [ ] **Step 2: Write style.css**

Requirements (implement with CSS custom properties on `:root`, dark-mode via `@media (prefers-color-scheme: dark)`, logical properties only — `margin-inline`, `padding-block`, `inset-inline-start`, `text-align: start`):
- Base: `html { direction: rtl }`, font stack `"Heebo", "Assistant", system-ui, sans-serif`, 16px base, 16px page gutter.
- `.container` max-width 1200px centered.
- `.topbar` with site title (start side) and nav links (end side).
- `.filters` row: search input, category `<select>`, tag chips (`.chip`, `.chip[aria-pressed="true"]`).
- `.grid` = `display:grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 16px`.
- `.card` with 16:9 `.thumb` (`aspect-ratio: 16/9; object-fit: cover`), `.duration` badge at `inset-inline-end`, title (2-line clamp), meta line.
- `.player` (`width:100%; aspect-ratio:16/9; background:#000`), `.watch-meta`, `.tags`.
- Admin: `.dropzone` (dashed border, `.dragover` state), `.progress` bar, `.table` for video rows, `.badge` variants `processing|ready|failed`, `dialog` styling for the edit form.
- Buttons `.btn`, `.btn-primary`, `.btn-danger`; focus-visible outline; `.sr-only`; `.empty` state text.
- Mobile: single-column grid under 480px, no horizontal scroll.

- [ ] **Step 3: Commit**

```bash
git add public/css public/js/api.js
git commit -m "feat: frontend shared styles and API helpers"
```

---

### Task 11: Frontend — gallery and watch pages

**Files:**
- Create: `video-site/public/index.html`, `public/js/gallery.js`, `public/watch.html`, `public/js/watch.js`

- [ ] **Step 1: Write index.html**

```html
<!doctype html>
<html lang="he" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>הסרטונים שלי</title>
  <link rel="stylesheet" href="/css/style.css">
</head>
<body>
  <header class="topbar container">
    <a class="brand" href="/">הסרטונים שלי</a>
    <nav><a href="/admin.html">ניהול</a></nav>
  </header>
  <main class="container">
    <form class="filters" id="filters" role="search">
      <label class="sr-only" for="q">חיפוש</label>
      <input id="q" type="search" placeholder="חיפוש סרטונים…" autocomplete="off">
      <label class="sr-only" for="category">קטגוריה</label>
      <select id="category"><option value="">כל הקטגוריות</option></select>
    </form>
    <div id="tags" class="tags" aria-label="תגיות"></div>
    <section id="grid" class="grid" aria-live="polite"></section>
    <p id="empty" class="empty" hidden>לא נמצאו סרטונים.</p>
  </main>
  <script type="module" src="/js/gallery.js"></script>
</body>
</html>
```

- [ ] **Step 2: Write gallery.js**

```js
import { api, el, formatDuration, formatDate } from './api.js';

const state = { q: '', category: '', tag: '' };
const grid = document.getElementById('grid');
const empty = document.getElementById('empty');
const qInput = document.getElementById('q');
const categorySel = document.getElementById('category');
const tagsBox = document.getElementById('tags');

function card(v) {
  return el('a', { class: 'card', href: `/watch.html?id=${encodeURIComponent(v.id)}` },
    el('div', { class: 'thumb-wrap' },
      el('img', { class: 'thumb', loading: 'lazy', alt: '', src: `/media/${v.id}/thumb.jpg` }),
      el('span', { class: 'duration' }, formatDuration(v.duration))),
    el('h3', { class: 'card-title' }, v.title),
    el('p', { class: 'card-meta' }, [v.category, formatDate(v.createdAt)].filter(Boolean).join(' · ')));
}

async function loadVideos() {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(state)) if (v) params.set(k, v);
  try {
    const list = await api.get('/api/videos?' + params);
    grid.replaceChildren(...list.map(card));
    empty.hidden = list.length > 0;
  } catch {
    grid.replaceChildren();
    empty.textContent = 'שגיאה בטעינת הסרטונים.';
    empty.hidden = false;
  }
}

function renderTags(tags) {
  tagsBox.replaceChildren(...tags.map(name =>
    el('button', {
      type: 'button', class: 'chip', 'aria-pressed': String(state.tag === name),
      onclick: () => { state.tag = state.tag === name ? '' : name; renderTags(tags); loadVideos(); },
    }, name)));
}

let timer;
qInput.addEventListener('input', () => {
  clearTimeout(timer);
  timer = setTimeout(() => { state.q = qInput.value.trim(); loadVideos(); }, 250);
});
categorySel.addEventListener('change', () => { state.category = categorySel.value; loadVideos(); });
document.getElementById('filters').addEventListener('submit', e => e.preventDefault());

(async () => {
  const [cats, tags] = await Promise.all([api.get('/api/categories'), api.get('/api/tags')]).catch(() => [[], []]);
  for (const c of cats) categorySel.append(el('option', { value: c.id }, c.name));
  renderTags(tags);
  loadVideos();
})();
```

- [ ] **Step 3: Write watch.html**

```html
<!doctype html>
<html lang="he" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>צפייה בסרטון</title>
  <link rel="stylesheet" href="/css/style.css">
</head>
<body>
  <header class="topbar container">
    <a class="brand" href="/">הסרטונים שלי</a>
    <nav><a href="/">חזרה לגלריה</a></nav>
  </header>
  <main class="container">
    <p id="error" class="empty" hidden>הסרטון לא נמצא.</p>
    <article id="watch" hidden>
      <video id="player" class="player" controls playsinline preload="metadata"
             controlsList="nodownload" disablePictureInPicture></video>
      <div class="watch-bar">
        <h1 id="title"></h1>
        <label>איכות <select id="quality"></select></label>
      </div>
      <p id="meta" class="card-meta"></p>
      <p id="desc"></p>
      <div id="tags" class="tags"></div>
    </article>
  </main>
  <script type="module" src="/js/watch.js"></script>
</body>
</html>
```

- [ ] **Step 4: Write watch.js**

```js
import { api, el, formatDate } from './api.js';

const id = new URLSearchParams(location.search).get('id');
const player = document.getElementById('player');
const qualitySel = document.getElementById('quality');

function pickDefault(qualities) {
  // Prefer 720p; otherwise the highest available.
  return qualities.find(q => q.name === '720p') ?? qualities[0];
}

function setQuality(video, name, keepPosition) {
  const t = keepPosition ? player.currentTime : 0;
  const wasPaused = player.paused;
  player.src = `/media/${video.id}/${name}.mp4`;
  player.addEventListener('loadedmetadata', () => {
    if (t) player.currentTime = t;
    if (keepPosition && !wasPaused) player.play().catch(() => {});
  }, { once: true });
}

(async () => {
  try {
    const v = await api.get(`/api/videos/${encodeURIComponent(id)}`);
    document.title = v.title;
    document.getElementById('title').textContent = v.title;
    document.getElementById('meta').textContent = [v.category, formatDate(v.createdAt)].filter(Boolean).join(' · ');
    document.getElementById('desc').textContent = v.description;
    document.getElementById('tags').replaceChildren(
      ...v.tags.map(t => el('a', { class: 'chip', href: `/?tag=${encodeURIComponent(t)}` }, t)));
    player.poster = `/media/${v.id}/thumb.jpg`;
    for (const q of v.qualities) qualitySel.append(el('option', { value: q.name }, q.name));
    const def = pickDefault(v.qualities);
    qualitySel.value = def.name;
    qualitySel.addEventListener('change', () => setQuality(v, qualitySel.value, true));
    setQuality(v, def.name, false);
    document.getElementById('watch').hidden = false;
  } catch {
    document.getElementById('error').hidden = false;
  }
})();
```

Note: tag chips link to `/?tag=…`; add to `gallery.js` start: read `new URLSearchParams(location.search).get('tag')` into `state.tag` before the first `loadVideos()`. Do it in this step:

```js
// at top of gallery.js, right after `const state = ...`
state.tag = new URLSearchParams(location.search).get('tag') ?? '';
```

- [ ] **Step 5: Manual check**

Run: `cp .env.example .env` then edit values, then `npm start`; open `http://localhost:3000` in the browser pane. Expected: empty gallery with "לא נמצאו סרטונים." in RTL, no console errors.

- [ ] **Step 6: Commit**

```bash
git add public/index.html public/watch.html public/js/gallery.js public/js/watch.js
git commit -m "feat: gallery and watch pages"
```

---

### Task 12: Frontend — login and admin pages

**Files:**
- Create: `video-site/public/login.html`, `public/js/login.js`, `public/admin.html`, `public/js/admin.js`

- [ ] **Step 1: Write login.html and login.js**

`login.html`:
```html
<!doctype html>
<html lang="he" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>כניסת מנהל</title>
  <link rel="stylesheet" href="/css/style.css">
</head>
<body>
  <main class="container narrow">
    <h1>כניסת מנהל</h1>
    <form id="form">
      <label for="password">סיסמה</label>
      <input id="password" type="password" autocomplete="current-password" required autofocus>
      <p id="error" class="form-error" role="alert" hidden></p>
      <button class="btn btn-primary" type="submit">כניסה</button>
    </form>
  </main>
  <script type="module" src="/js/login.js"></script>
</body>
</html>
```

`js/login.js`:
```js
import { api } from './api.js';

const form = document.getElementById('form');
const error = document.getElementById('error');

form.addEventListener('submit', async e => {
  e.preventDefault();
  error.hidden = true;
  try {
    await api.post('/api/login', { password: document.getElementById('password').value });
    location.href = '/admin.html';
  } catch (err) {
    error.textContent = err.message;
    error.hidden = false;
  }
});
```

- [ ] **Step 2: Write admin.html**

```html
<!doctype html>
<html lang="he" dir="rtl">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>ניהול סרטונים</title>
  <link rel="stylesheet" href="/css/style.css">
</head>
<body>
  <header class="topbar container">
    <a class="brand" href="/">הסרטונים שלי</a>
    <nav><button id="logout" class="btn" type="button">יציאה</button></nav>
  </header>
  <main class="container">
    <section>
      <h2>העלאה</h2>
      <label id="dropzone" class="dropzone" for="file">
        גרור לכאן קבצי וידאו, או לחץ לבחירה
        <input id="file" type="file" accept="video/*" multiple hidden>
      </label>
      <ul id="uploads" class="uploads"></ul>
    </section>

    <section>
      <h2>הסרטונים</h2>
      <table class="table">
        <thead><tr><th>כותרת</th><th>קטגוריה</th><th>סטטוס</th><th>פעולות</th></tr></thead>
        <tbody id="rows"></tbody>
      </table>
    </section>

    <section>
      <h2>קטגוריות</h2>
      <form id="cat-form" class="inline-form">
        <input id="cat-name" type="text" maxlength="40" placeholder="שם קטגוריה חדשה" required>
        <button class="btn" type="submit">הוסף</button>
      </form>
      <ul id="cats"></ul>
    </section>
  </main>

  <dialog id="edit">
    <form id="edit-form" method="dialog">
      <h2>עריכת סרטון</h2>
      <label>כותרת <input id="e-title" type="text" maxlength="200" required></label>
      <label>תיאור <textarea id="e-desc" rows="4" maxlength="5000"></textarea></label>
      <label>קטגוריה <select id="e-cat"></select></label>
      <label>תגיות (מופרדות בפסיק) <input id="e-tags" type="text"></label>
      <p id="e-error" class="form-error" role="alert" hidden></p>
      <div class="dialog-actions">
        <button class="btn btn-primary" type="submit">שמירה</button>
        <button class="btn" type="button" id="e-cancel">ביטול</button>
      </div>
    </form>
  </dialog>

  <script src="/vendor/tus.js"></script>
  <script type="module" src="/js/admin.js"></script>
</body>
</html>
```

- [ ] **Step 3: Write admin.js**

```js
import { api, el } from './api.js';

const STATUS_LABEL = { processing: 'בעיבוד…', ready: 'מוכן', failed: 'נכשל' };
const rows = document.getElementById('rows');
const cats = document.getElementById('cats');
const uploadsList = document.getElementById('uploads');
const dialog = document.getElementById('edit');
let categories = [];
let editingId = null;
let pollTimer;

// ---- auth gate ----
const session = await api.get('/api/session');
if (!session.admin) location.replace('/login.html');

document.getElementById('logout').addEventListener('click', async () => {
  await api.post('/api/logout');
  location.href = '/login.html';
});

// ---- videos table ----
async function loadVideos() {
  const list = await api.get('/api/admin/videos');
  rows.replaceChildren(...list.map(row));
  clearTimeout(pollTimer);
  if (list.some(v => v.status === 'processing')) pollTimer = setTimeout(loadVideos, 3000);
}

function row(v) {
  const actions = el('td', {},
    v.status === 'ready' && el('a', { class: 'btn', href: `/watch.html?id=${v.id}` }, 'צפייה'),
    ' ',
    el('button', { class: 'btn', type: 'button', onclick: () => openEdit(v) }, 'עריכה'),
    ' ',
    v.status === 'failed' && el('button', { class: 'btn', type: 'button', onclick: () => retry(v.id) }, 'נסה שוב'),
    ' ',
    el('button', { class: 'btn btn-danger', type: 'button', onclick: () => remove(v) }, 'מחיקה'));
  const status = el('td', {}, el('span', { class: `badge ${v.status}` }, STATUS_LABEL[v.status]),
    v.status === 'failed' && el('small', { class: 'form-error' }, ' ' + (v.error ?? '')));
  return el('tr', {}, el('td', {}, v.title), el('td', {}, v.category ?? '—'), status, actions);
}

async function retry(id) {
  await api.post(`/api/admin/videos/${id}/retry`);
  loadVideos();
}

async function remove(v) {
  if (!confirm(`למחוק את "${v.title}" לצמיתות? לא ניתן לשחזר.`)) return;
  await api.del(`/api/admin/videos/${v.id}`);
  loadVideos();
}

// ---- edit dialog ----
function openEdit(v) {
  editingId = v.id;
  document.getElementById('e-title').value = v.title;
  document.getElementById('e-desc').value = v.description;
  document.getElementById('e-tags').value = v.tags.join(', ');
  fillCategorySelect(document.getElementById('e-cat'), v.categoryId);
  document.getElementById('e-error').hidden = true;
  dialog.showModal();
}

function fillCategorySelect(select, selectedId) {
  select.replaceChildren(el('option', { value: '' }, 'ללא קטגוריה'),
    ...categories.map(c => el('option', { value: c.id }, c.name)));
  select.value = selectedId ?? '';
}

document.getElementById('e-cancel').addEventListener('click', () => dialog.close());
document.getElementById('edit-form').addEventListener('submit', async e => {
  e.preventDefault();
  const err = document.getElementById('e-error');
  try {
    const catVal = document.getElementById('e-cat').value;
    await api.patch(`/api/admin/videos/${editingId}`, {
      title: document.getElementById('e-title').value,
      description: document.getElementById('e-desc').value,
      categoryId: catVal ? Number(catVal) : null,
      tags: document.getElementById('e-tags').value.split(',').map(s => s.trim()).filter(Boolean),
    });
    dialog.close();
    loadVideos();
  } catch (ex) {
    err.textContent = ex.message;
    err.hidden = false;
  }
});

// ---- categories ----
async function loadCategories() {
  categories = await api.get('/api/categories');
  cats.replaceChildren(...categories.map(c => el('li', {}, c.name, ' ',
    el('button', {
      class: 'btn btn-danger', type: 'button',
      onclick: async () => {
        if (!confirm(`למחוק את הקטגוריה "${c.name}"? הסרטונים שלה יישארו בלי קטגוריה.`)) return;
        await api.del(`/api/admin/categories/${c.id}`);
        loadCategories(); loadVideos();
      },
    }, 'מחיקה'))));
}

document.getElementById('cat-form').addEventListener('submit', async e => {
  e.preventDefault();
  const input = document.getElementById('cat-name');
  try {
    await api.post('/api/admin/categories', { name: input.value });
    input.value = '';
    loadCategories();
  } catch (ex) { alert(ex.message); }
});

// ---- uploads (tus) ----
function startUpload(file) {
  const bar = el('progress', { max: 100, value: 0 });
  const status = el('span', {}, 'מעלה…');
  const item = el('li', {}, `${file.name} `, bar, ' ', status);
  uploadsList.prepend(item);

  const upload = new tus.Upload(file, {
    endpoint: '/uploads',
    retryDelays: [0, 1000, 3000, 5000, 10000],
    chunkSize: 8 * 1024 * 1024,
    metadata: { filename: file.name, filetype: file.type },
    onProgress: (sent, total) => { bar.value = (sent / total) * 100; },
    onError: err => { status.textContent = 'ההעלאה נכשלה: ' + err.message; },
    onSuccess: () => { status.textContent = 'הועלה, עובר עיבוד'; bar.value = 100; loadVideos(); },
  });
  upload.start();
}

const fileInput = document.getElementById('file');
const dropzone = document.getElementById('dropzone');
fileInput.addEventListener('change', () => { [...fileInput.files].forEach(startUpload); fileInput.value = ''; });
dropzone.addEventListener('dragover', e => { e.preventDefault(); dropzone.classList.add('dragover'); });
dropzone.addEventListener('dragleave', () => dropzone.classList.remove('dragover'));
dropzone.addEventListener('drop', e => {
  e.preventDefault();
  dropzone.classList.remove('dragover');
  [...e.dataTransfer.files].filter(f => f.type.startsWith('video/')).forEach(startUpload);
});

await loadCategories();
await loadVideos();
```

- [ ] **Step 4: Commit**

```bash
git add public/login.html public/js/login.js public/admin.html public/js/admin.js
git commit -m "feat: login and admin pages"
```

---

### Task 13: Manual end-to-end verification and README

**Files:**
- Create: `video-site/README.md`

- [ ] **Step 1: Run the full test suite**

Run: `npm test`
Expected: all tests PASS, zero failures.

- [ ] **Step 2: Start the server and verify in the browser pane**

Run: `npm start` (with a real `.env`). Then walk through:
1. `/login.html`: wrong password shows "סיסמה שגויה"; correct password redirects to `/admin.html`.
2. Admin: create category "בדיקה"; upload a real video (generate one if needed: `ffmpeg -f lavfi -i testsrc=duration=5:size=1280x720:rate=25 -f lavfi -i sine=duration=5 -shortest -pix_fmt yuv420p sample.mp4`). Progress bar fills, row goes "בעיבוד…" → "מוכן".
3. Edit the video: title, description, category, tags `חתונה, קיץ`.
4. Gallery `/`: card with thumbnail and duration appears; search by title finds it; category and tag filters work; no horizontal scroll at 375px width (use `resize_window` mobile preset).
5. Watch page: video plays, seeking works, quality selector switches 720p/360p keeping position, no download button in controls.
6. Upload `.txt` renamed to `.mp4`: ends as "נכשל" with "הקובץ אינו סרטון תקין"; "נסה שוב" works; delete removes it.
7. Logged out (clear cookie): `/admin.html` redirects to login; `GET /api/admin/videos` returns 401.
8. Layout is RTL everywhere: text aligned right, controls mirrored, no overlapping elements.

Expected: all steps behave as described. Record any defect, fix it with a failing test first where it is server-side.

- [ ] **Step 3: Write README.md**

```markdown
# אתר סרטונים

העלאה וניהול למנהל אחד, צפייה לכולם.

## הרצה
1. דרישות: Node 22.13+ ו-ffmpeg/ffprobe ב-PATH.
2. `npm install`
3. `cp .env.example .env` ומלא `ADMIN_PASSWORD` ו-`SESSION_SECRET` (מחרוזת אקראית ארוכה).
4. `npm start` ופתח http://localhost:3000
5. כניסת מנהל: http://localhost:3000/login.html

## בדיקות
`npm test` (הבדיקות מפעילות ffmpeg אמיתי על סרטון קצר שהן מייצרות).

## מבנה אחסון
`storage/` מכיל `app.db`, `originals/` (קבצי מקור), `videos/<id>/<איכות>.mp4`, `thumbs/<id>.jpg`.

## פרסום
מאחורי HTTPS הגדר `COOKIE_SECURE=1`. אין למנוע הורדה טכנית מדפדפן; הממשק פשוט לא מציע אותה.
```

- [ ] **Step 4: Commit**

```bash
git add README.md
git commit -m "docs: README with setup and verification notes"
```

---

## Self-Review

**Spec coverage**
- Public view / admin-only upload → Tasks 5, 8 (`requireAdmin`, login), 12.
- Single password from config, cookie session, rate limit → Tasks 5, 8.
- Hebrew RTL → Tasks 10-12 (`dir="rtl"`, logical CSS, Hebrew messages).
- Local storage behind interface → Task 7 (`createStorage`; the rest of the code only uses its methods).
- Mixed/large inputs, resumable uploads → Task 9 (tus, 20 GB cap, 8 MB chunks, retries).
- Originals kept → Task 7/9 (only removed on explicit delete).
- One category + many tags → Tasks 3, 4, 8, 12.
- Multiple qualities, no upscaling → Task 6 (`planRenditions`), 11 (selector).
- View-only, no download → Task 11 (`controlsList="nodownload"`, no link), spec caveat in README.
- Gallery/search/filter → Tasks 3, 8, 11.
- Status flow, failed/retry, recover on restart → Tasks 7, 8, 12.
- Security (timing-safe compare, HttpOnly/SameSite, path-traversal guard, ffprobe validation) → Tasks 5, 6, 8.
- Tests (API, real ffmpeg, Range, e2e) → Tasks 3-9; RTL/mobile manual check → Task 13.

**Placeholder scan:** no TBD/TODO. The only deliberately temporary file is the `uploads.js` stub in Task 8 Step 3, explicitly replaced in Task 9 Step 3. CSS in Task 10 Step 2 is specified as requirements rather than literal code because exact styling is a design decision made with the `frontend-design` skill.

**Type consistency:** `repo` methods (`create/get/list/update/setReady/setFailed/setProcessing/remove/listProcessing/listCategories/createCategory/deleteCategory/categoryExists/listTags`), `storage` methods (`init/originalPath/videoPath/thumbPath/ensureVideoDir/removeVideo/dirs`), `worker` methods (`enqueue/retry/recover/drain`), and ffmpeg exports (`probe/planRenditions/transcode/thumbnail`) are used with the same names and signatures across tasks. Public JSON uses camelCase (`categoryId`, `createdAt`, `qualities[{name,height}]`) consistently in routes, tests and frontend.

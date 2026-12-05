import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { BlobWriteConflict, blobStorageEnabled, readPrivateBlob, writePrivateBlob } from './server-blob';
import { acdcListeningArticle, demoContent, type Article, type Block, type Content, type Show, type Slot, type Track } from './content';

export type StudioRole = 'admin' | 'editor' | 'journalist' | 'scheduler';
export type StudioUser = { username: string; role: StudioRole };

let connection: DatabaseSync | undefined;
const studioDatabase = new AsyncLocalStorage<DatabaseSync>();
const studioSnapshot = 'studio/catalog.sqlite';

// Fingerprints of the original French seed rows, excluding anything saved by the user.
const legacyDemoFingerprints: Record<string, string> = {
  marea: '822582f3779fae184892c55777c09467c76ea212267649ff82076aa2ac4d8fdf',
  lignes: 'a5cd35995a13e31d17f6dec5e9110b9865143857b249508ddaaec1c144f521e3',
  nadir: '98b794447aec2a5cbfa396ab06fcd83aae57ee7b8d9a038d5fc981aeb60d0f92',
  lune: 'b0ab1655a9057157cdeb5d9b62c12aaba72e669089be6cbbca544f100ad77a6e',
  serein: '0405a9bb590a49686c6e2d5117ab415806246ac064daf80b4b887327675e635c',
  ima: '084fa4e4d7d82270895d3ac5167b26e2c4368988dd41f55ee3a390d20de709e4',
  derive: 'd0e805a97e69f7f6e7bf5716229577417f6f097205a6db3d17210b053c49e0d5',
  relais: '6030bfb3e46743a168a3809511c5f910e4f3fca38601a268c7a0cb5f18bd4282',
  matiere: 'c182a81179e1d213f08f517e00c9dd4f58529976a775a164fd80e87b94b4147f',
  'radios-libres': 'cea6368ba7dd083cebe6444f8315f476868fe8ec1706d6585e9040273531c263',
  'labels-sans-adresse': 'cc3eab40946f83b843363f44194c681dc80efab704c217cb859b795e2c899dca',
  'courants-contraires': '714d650d3f40678ca6957eddd61f9224461c6c89bf6ff07462100f4bd8588457',
  'apprendre-lecho': '6ad73b6e869633024042b2af6e48674c47b282880cd0d12c8f59de709e682564',
};

function matchesLegacyDemo(id: string, data: string) {
  return createHash('sha256').update(data).digest('hex') === legacyDemoFingerprints[id];
}

function migrateEnglishDemo(db: DatabaseSync) {
  const trackData = db.prepare('SELECT data FROM tracks WHERE id = ?');
  for (const track of demoContent.tracks) {
    const stored = trackData.get(track.id);
    if (stored && matchesLegacyDemo(track.id, String(stored.data))) saveTrackRow(db, track);
  }
  const showData = db.prepare('SELECT data FROM shows WHERE id = ?');
  for (const show of demoContent.shows) {
    const stored = showData.get(show.id);
    if (stored && matchesLegacyDemo(show.id, String(stored.data))) saveShowRow(db, show);
  }
  const articleData = db.prepare("SELECT data FROM articles WHERE slug = ? AND section = ? AND status = 'published' AND publish_at = ''");
  const blockData = db.prepare('SELECT data FROM article_blocks WHERE slug = ? ORDER BY position');
  for (const article of demoContent.articles) {
    const stored = articleData.get(article.slug, article.section);
    if (!stored) continue;
    const fingerprintInput = [stored.data, ...blockData.all(article.slug).map(row => row.data)].join('\0');
    if (matchesLegacyDemo(article.slug, fingerprintInput)) saveArticleRows(db, article);
  }
}

function database() {
  const request = studioDatabase.getStore();
  if (request) return request;
  if (connection) return connection;
  // Vercel's read-only application directory cannot hold the local SQLite file.
  const configuredPath = process.env.RADIO_DB_PATH || (process.env.VERCEL === '1' ? ':memory:' : undefined);
  const path = configuredPath === ':memory:' ? configuredPath : resolve(/* turbopackIgnore: true */ configuredPath || '.radio-data/radio.sqlite');
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  connection = openDatabase(path, 'WAL');
  return connection;
}

function openDatabase(path: string, journal: 'WAL' | 'DELETE') {
  const db = new DatabaseSync(path);
  try {
    db.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA journal_mode = ${journal};
      PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS tracks (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS shows (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS broadcast_slots (
        position INTEGER PRIMARY KEY,
        track_id TEXT NOT NULL REFERENCES tracks(id) ON DELETE RESTRICT,
        show_id TEXT NOT NULL REFERENCES shows(id) ON DELETE RESTRICT
      );
      CREATE TABLE IF NOT EXISTS articles (
        slug TEXT PRIMARY KEY, section TEXT NOT NULL CHECK (section IN ('press', 'magazine')),
        status TEXT NOT NULL CHECK (status IN ('draft', 'published')),
        publish_at TEXT NOT NULL, data TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS article_blocks (
        slug TEXT NOT NULL REFERENCES articles(slug) ON DELETE CASCADE,
        position INTEGER NOT NULL, data TEXT NOT NULL,
        PRIMARY KEY (slug, position)
      );
      CREATE TABLE IF NOT EXISTS users (
        username TEXT PRIMARY KEY, password_hash TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('admin', 'editor', 'journalist', 'scheduler'))
      );
      CREATE TABLE IF NOT EXISTS login_attempts (
        bucket TEXT PRIMARY KEY, attempts INTEGER NOT NULL, expires INTEGER NOT NULL
      );
    `);
    transaction(db, () => {
      if (!db.prepare("SELECT value FROM settings WHERE key = 'demo_english_v1'").get()) {
        if (db.prepare("SELECT value FROM settings WHERE key = 'anchor'").get()) {
          migrateEnglishDemo(db);
        } else {
          db.prepare("INSERT INTO settings (key, value) VALUES ('anchor', ?)").run(String(demoContent.anchor));
          for (const track of demoContent.tracks) saveTrackRow(db, track);
          for (const show of demoContent.shows) saveShowRow(db, show);
          saveSlots(db, demoContent.slots);
          for (const article of demoContent.articles) saveArticleRows(db, article);
        }
        db.exec("INSERT INTO settings (key, value) VALUES ('demo_english_v1', 'applied')");
      }
      if (!db.prepare("SELECT value FROM settings WHERE key = 'acdc_article_v1'").get()) {
        if (!db.prepare('SELECT slug FROM articles WHERE slug = ?').get(acdcListeningArticle.slug)) saveArticleRows(db, acdcListeningArticle);
        db.exec("INSERT INTO settings (key, value) VALUES ('acdc_article_v1', 'applied')");
      }
    });
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

export async function withStudioDatabase<T>(operation: () => T | Promise<T>, write = false): Promise<T> {
  if (!blobStorageEnabled() || studioDatabase.getStore()) return operation();
  const tempRoot = resolve(tmpdir());
  const snapshot = await readPrivateBlob(studioSnapshot);
  const directory = await mkdtemp(join(tempRoot, 'adhd-fm-studio-'));
  const file = join(directory, 'catalog.sqlite');
  try {
    if (snapshot) await writeFile(file, snapshot.body);
    // A standalone snapshot must contain every committed change without WAL sidecars.
    const db = openDatabase(file, 'DELETE');
    let result: T;
    let changed: boolean;
    try {
      const changes = db.prepare('SELECT total_changes() AS count');
      const before = changes.get()?.count;
      result = await studioDatabase.run(db, operation);
      changed = write && changes.get()?.count !== before;
    } finally {
      db.close();
    }
    if (changed) {
      try {
        await writePrivateBlob(studioSnapshot, await readFile(file), snapshot?.revision);
      } catch (error) {
        if (error instanceof BlobWriteConflict) throw new Error('Studio changed while you were editing. Reload before saving again.');
        throw new Error('Could not save your changes to Vercel.');
      }
    }
    return result;
  } finally {
    if (dirname(directory) === tempRoot) await rm(directory, { recursive: true, force: true });
  }
}

function transaction<T>(db: DatabaseSync, run: () => T, write = true): T {
  db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function saveTrackRow(db: DatabaseSync, track: Track) {
  db.prepare('INSERT INTO tracks (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data')
    .run(track.id, JSON.stringify(track));
}

function saveShowRow(db: DatabaseSync, show: Show) {
  db.prepare('INSERT INTO shows (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data')
    .run(show.id, JSON.stringify(show));
}

function saveSlots(db: DatabaseSync, slots: Slot[]) {
  if (!slots.length) throw new Error('The schedule must contain at least one entry.');
  db.exec('DELETE FROM broadcast_slots');
  const insert = db.prepare('INSERT INTO broadcast_slots (position, track_id, show_id) VALUES (?, ?, ?)');
  slots.forEach((slot, index) => insert.run(index, slot.trackId, slot.showId));
}

function saveArticleRows(db: DatabaseSync, article: Article) {
  const { blocks, ...metadata } = article;
  db.prepare(`
    INSERT INTO articles (slug, section, status, publish_at, data) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(slug) DO UPDATE SET section = excluded.section, status = excluded.status,
    publish_at = excluded.publish_at, data = excluded.data
  `).run(article.slug, article.section, article.status ?? 'published', article.publishAt ?? '', JSON.stringify(metadata));
  db.prepare('DELETE FROM article_blocks WHERE slug = ?').run(article.slug);
  const insert = db.prepare('INSERT INTO article_blocks (slug, position, data) VALUES (?, ?, ?)');
  blocks.forEach((block, index) => insert.run(article.slug, index, JSON.stringify(block)));
}

function readSchedule(db: DatabaseSync) {
  return {
    slots: db.prepare('SELECT track_id AS trackId, show_id AS showId FROM broadcast_slots ORDER BY position')
      .all().map(row => ({ trackId: String(row.trackId), showId: String(row.showId) })),
    anchor: Number(db.prepare("SELECT value FROM settings WHERE key = 'anchor'").get()?.value),
  };
}

function articleFromRow(db: DatabaseSync, data: unknown): Article {
  const article = JSON.parse(String(data)) as Omit<Article, 'blocks'>;
  const blocks = db.prepare('SELECT data FROM article_blocks WHERE slug = ? ORDER BY position')
    .all(article.slug).map(block => JSON.parse(String(block.data)) as Block);
  return { ...article, blocks };
}

function getContent(includeDrafts: boolean): Content {
  const db = database();
  return transaction(db, () => {
    const articleRows = includeDrafts
      ? db.prepare('SELECT data FROM articles ORDER BY rowid').all()
      : db.prepare("SELECT data FROM articles WHERE status = 'published' AND publish_at <= ? ORDER BY rowid")
        .all(new Date().toISOString());
    return {
      tracks: db.prepare('SELECT data FROM tracks ORDER BY rowid').all().map(row => JSON.parse(String(row.data)) as Track),
      shows: db.prepare('SELECT data FROM shows ORDER BY rowid').all().map(row => JSON.parse(String(row.data)) as Show),
      articles: articleRows.map(row => articleFromRow(db, row.data)),
      ...readSchedule(db),
    };
  }, false);
}

export function readContent() {
  return getContent(false);
}

export function readStudioContent() {
  return getContent(true);
}

export function writeTrack(track: Track) {
  saveTrackRow(database(), track);
}

export function removeTrack(id: string) {
  const db = database();
  transaction(db, () => {
    const usedInArticle = db.prepare('SELECT data FROM article_blocks').all()
      .some(row => (JSON.parse(String(row.data)) as Block).trackIds?.includes(id));
    if (usedInArticle) throw new Error('This track is used in an article.');
    db.prepare('DELETE FROM tracks WHERE id = ?').run(id);
  });
}

export function writeShow(show: Show) {
  saveShowRow(database(), show);
}

export function removeShow(id: string) {
  database().prepare('DELETE FROM shows WHERE id = ?').run(id);
}

export function writeSchedule(slots: Slot[], anchor: number, previous: { anchor: number; slots: Slot[] }) {
  const db = database();
  transaction(db, () => {
    const current = readSchedule(db);
    if (current.anchor !== previous.anchor || JSON.stringify(current.slots) !== JSON.stringify(previous.slots)) {
      throw new Error('The schedule has changed since you opened it.');
    }
    saveSlots(db, slots);
    db.prepare("UPDATE settings SET value = ? WHERE key = 'anchor'").run(String(anchor));
  });
}

function readArticle(db: DatabaseSync, slug: string) {
  const row = db.prepare('SELECT data FROM articles WHERE slug = ?').get(slug);
  return row ? articleFromRow(db, row.data) : undefined;
}

export function getArticle(slug: string) {
  const db = database();
  return transaction(db, () => readArticle(db, slug), false);
}

export function writeArticle(article: Article, previous?: Article) {
  const db = database();
  transaction(db, () => {
    const stored = readArticle(db, article.slug);
    if (JSON.stringify(stored) !== JSON.stringify(previous)) {
      throw new Error('This article has changed since you opened it.');
    }
    const trackExists = db.prepare('SELECT id FROM tracks WHERE id = ?');
    const missingTrack = article.blocks.some(block => block.trackIds?.some(id => !trackExists.get(id)));
    if (missingTrack) throw new Error('A selected track has been deleted.');
    saveArticleRows(db, article);
  });
}

export function removeArticle(slug: string, previous: Article) {
  const db = database();
  transaction(db, () => {
    if (JSON.stringify(readArticle(db, slug)) !== JSON.stringify(previous)) {
      throw new Error('This article has changed since you opened it.');
    }
    db.prepare('DELETE FROM articles WHERE slug = ?').run(slug);
  });
}

export function findStudioUser(username: string): (StudioUser & { passwordHash: string }) | undefined {
  const row = database().prepare('SELECT username, role, password_hash FROM users WHERE username = ?').get(username);
  return row ? {
    username: String(row.username),
    role: row.role as StudioRole,
    passwordHash: String(row.password_hash),
  } : undefined;
}

export function listStudioUsers(): StudioUser[] {
  return database().prepare('SELECT username, role FROM users ORDER BY username')
    .all().map(row => ({ username: String(row.username), role: row.role as StudioRole }));
}

export function writeStudioUser(user: StudioUser, passwordHash: string) {
  database().prepare(`
    INSERT INTO users (username, role, password_hash) VALUES (?, ?, ?)
    ON CONFLICT(username) DO UPDATE SET role = excluded.role, password_hash = excluded.password_hash
  `).run(user.username, user.role, passwordHash);
}

export function removeStudioUser(username: string) {
  database().prepare('DELETE FROM users WHERE username = ?').run(username);
}

export function registerLoginAttempt(username: string) {
  const db = database();
  return transaction(db, () => {
    const now = Date.now();
    db.prepare('DELETE FROM login_attempts WHERE expires <= ?').run(now);
    const increment = db.prepare(`
      INSERT INTO login_attempts (bucket, attempts, expires) VALUES (?, 1, ?)
      ON CONFLICT(bucket) DO UPDATE SET attempts = attempts + 1
      RETURNING attempts
    `);
    const expires = now + 5 * 60 * 1000;
    const global = Number(increment.get('$global', expires)?.attempts);
    if (global > 60) return false;
    return Number(increment.get(username, expires)?.attempts) <= 8;
  });
}

export function clearLoginAttempts(username: string) {
  database().prepare('DELETE FROM login_attempts WHERE bucket = ?').run(username);
}

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const MAX_SQUAD_USERS = 10;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function hashPassword(password, saltHex) {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return { hash: derived, salt };
}

export function verifyPassword(password, expectedHash, salt) {
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function createSquadDb(dbPath) {
  const resolved =
    dbPath ||
    process.env.POE2_DB_PATH ||
    path.join(os.homedir(), '.local', 'share', 'poe2helper', 'squad.db');

  if (resolved !== ':memory:') {
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
  }

  const db = new DatabaseSync(resolved);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      starter_build TEXT NOT NULL DEFAULT '바라쉬타의 제자 (진 소환)',
      current_act INTEGER NOT NULL DEFAULT 1,
      current_level INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at INTEGER NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS datasets (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      starter_build TEXT NOT NULL DEFAULT '',
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS shared_items (
      id TEXT PRIMARY KEY,
      author_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL DEFAULT '',
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  function countUsers() {
    const row = db.prepare('SELECT COUNT(*) as cnt FROM users').get();
    return Number(row?.cnt ?? 0);
  }

  function sanitizeUser(row) {
    if (!row) return null;
    return {
      id: row.id,
      username: row.username,
      displayName: row.display_name,
      starterBuild: row.starter_build,
      currentAct: row.current_act,
      currentLevel: row.current_level,
      createdAt: row.created_at,
      lastSeenAt: row.last_seen_at,
    };
  }

  function createSession(userId) {
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = Date.now() + SESSION_TTL_MS;
    db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(
      token,
      userId,
      expiresAt,
    );
    return { token, expiresAt };
  }

  function getUserByToken(token) {
    if (!token) return null;
    const row = db
      .prepare(
        `SELECT u.*, s.expires_at
         FROM sessions s
         JOIN users u ON u.id = s.user_id
         WHERE s.token = ?`,
      )
      .get(token);
    if (!row) return null;
    if (Number(row.expires_at) < Date.now()) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
      return null;
    }
    const nowIso = new Date().toISOString();
    db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(nowIso, row.id);
    return sanitizeUser({ ...row, last_seen_at: nowIso });
  }

  function registerUser({ username, displayName, password, starterBuild }) {
    const normalized = String(username || '').trim().toLowerCase();
    if (!/^[a-z0-9가-힣_-]{2,20}$/.test(normalized)) {
      throw new Error('아이디는 2~20자의 영문, 숫자, 한글, 밑줄(_), 하이픈(-)만 사용할 수 있습니다.');
    }
    if (String(password || '').length < 4) {
      throw new Error('비밀번호는 최소 4자 이상 입력해 주세요.');
    }
    if (countUsers() >= MAX_SQUAD_USERS) {
      throw new Error(`소규모 파티 정원(${MAX_SQUAD_USERS}명)이 가득 찼습니다.`);
    }
    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(normalized);
    if (existing) {
      throw new Error('이미 사용 중인 아이디입니다.');
    }

    const id = `usr-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const { hash, salt } = hashPassword(password);
    const cleanDisplay = String(displayName || normalized).trim().slice(0, 24) || normalized;
    const cleanStarter = String(starterBuild || '바라쉬타의 제자 (진 소환)').trim().slice(0, 60);

    db.prepare(
      `INSERT INTO users (id, username, display_name, password_hash, password_salt, starter_build, current_act, current_level, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`,
    ).run(id, normalized, cleanDisplay, hash, salt, cleanStarter, now, now);

    const defaultDatasetId = `ds-${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(
      `INSERT INTO datasets (id, user_id, name, starter_build, payload_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(defaultDatasetId, id, '1호기 스타터', cleanStarter, JSON.stringify({}), now);

    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    const session = createSession(id);
    return { user: sanitizeUser(userRow), token: session.token, defaultDatasetId };
  }

  function loginUser({ username, password }) {
    const normalized = String(username || '').trim().toLowerCase();
    const row = db.prepare('SELECT * FROM users WHERE username = ?').get(normalized);
    if (!row || !verifyPassword(String(password || ''), row.password_hash, row.password_salt)) {
      throw new Error('아이디 또는 비밀번호가 일치하지 않습니다.');
    }
    const now = new Date().toISOString();
    db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(now, row.id);
    const session = createSession(row.id);
    return { user: sanitizeUser({ ...row, last_seen_at: now }), token: session.token };
  }

  function logoutToken(token) {
    if (!token) return;
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  }

  function updateProfile(userId, { displayName, starterBuild, currentAct, currentLevel }) {
    const current = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    if (!current) throw new Error('사용자를 찾을 수 없습니다.');
    const nextDisplay = displayName !== undefined ? String(displayName).trim().slice(0, 24) || current.display_name : current.display_name;
    const nextStarter = starterBuild !== undefined ? String(starterBuild).trim().slice(0, 60) : current.starter_build;
    const nextAct = currentAct !== undefined ? Math.max(1, Math.min(6, Number(currentAct) || 1)) : current.current_act;
    const nextLevel = currentLevel !== undefined ? Math.max(1, Math.min(100, Number(currentLevel) || 1)) : current.current_level;
    const now = new Date().toISOString();

    db.prepare(
      `UPDATE users SET display_name = ?, starter_build = ?, current_act = ?, current_level = ?, last_seen_at = ?
       WHERE id = ?`,
    ).run(nextDisplay, nextStarter, nextAct, nextLevel, now, userId);

    return sanitizeUser(db.prepare('SELECT * FROM users WHERE id = ?').get(userId));
  }

  function listDatasets(userId) {
    return db
      .prepare('SELECT id, name, starter_build, payload_json, updated_at FROM datasets WHERE user_id = ? ORDER BY updated_at DESC')
      .all(userId)
      .map((r) => ({
        id: r.id,
        name: r.name,
        starterBuild: r.starter_build,
        payload: JSON.parse(r.payload_json || '{}'),
        updatedAt: r.updated_at,
      }));
  }

  function createDataset(userId, { name, starterBuild, payload }) {
    const id = `ds-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const cleanName = String(name || '새 데이터셋').trim().slice(0, 40) || '새 데이터셋';
    const cleanStarter = String(starterBuild || '').trim().slice(0, 60);
    const jsonStr = JSON.stringify(payload ?? {});
    db.prepare(
      `INSERT INTO datasets (id, user_id, name, starter_build, payload_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(id, userId, cleanName, cleanStarter, jsonStr, now);
    return { id, name: cleanName, starterBuild: cleanStarter, payload: payload ?? {}, updatedAt: now };
  }

  function saveDataset(userId, datasetId, { name, starterBuild, payload }) {
    const existing = db
      .prepare('SELECT * FROM datasets WHERE id = ? AND user_id = ?')
      .get(datasetId, userId);
    if (!existing) {
      throw new Error('데이터셋을 찾을 수 없거나 수정 권한이 없습니다.');
    }
    const now = new Date().toISOString();
    const nextName = name !== undefined ? String(name).trim().slice(0, 40) || existing.name : existing.name;
    const nextStarter = starterBuild !== undefined ? String(starterBuild).trim().slice(0, 60) : existing.starter_build;
    const nextPayload = payload !== undefined ? JSON.stringify(payload) : existing.payload_json;

    db.prepare(
      `UPDATE datasets SET name = ?, starter_build = ?, payload_json = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
    ).run(nextName, nextStarter, nextPayload, now, datasetId, userId);

    return {
      id: datasetId,
      name: nextName,
      starterBuild: nextStarter,
      payload: JSON.parse(nextPayload),
      updatedAt: now,
    };
  }

  function deleteDataset(userId, datasetId) {
    const all = db.prepare('SELECT id FROM datasets WHERE user_id = ?').all(userId);
    if (all.length <= 1) {
      throw new Error('최소 1개의 데이터셋은 유지되어야 합니다.');
    }
    const res = db
      .prepare('DELETE FROM datasets WHERE id = ? AND user_id = ?')
      .run(datasetId, userId);
    if (res.changes === 0) {
      throw new Error('삭제할 데이터셋을 찾을 수 없습니다.');
    }
    return { deleted: true };
  }

  function listSquadMembers() {
    return db
      .prepare('SELECT * FROM users ORDER BY last_seen_at DESC')
      .all()
      .map(sanitizeUser);
  }

  function listSharedItems(kind) {
    const rows = kind
      ? db
          .prepare('SELECT * FROM shared_items WHERE kind = ? ORDER BY created_at DESC LIMIT 100')
          .all(kind)
      : db.prepare('SELECT * FROM shared_items ORDER BY created_at DESC LIMIT 100').all();
    return rows.map((r) => ({
      id: r.id,
      authorId: r.author_id,
      authorName: r.author_name,
      kind: r.kind,
      title: r.title,
      subtitle: r.subtitle,
      payload: JSON.parse(r.payload_json || '{}'),
      createdAt: r.created_at,
    }));
  }

  function createSharedItem(user, { kind, title, subtitle, payload }) {
    const allowedKinds = ['poi', 'regex', 'build', 'snapshot', 'cheat'];
    if (!allowedKinds.includes(kind)) {
      throw new Error('지원하지 않는 공유 항목 유형입니다.');
    }
    const id = `sh-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const cleanTitle = String(title || '공유 항목').trim().slice(0, 80);
    const cleanSub = String(subtitle || '').trim().slice(0, 140);
    db.prepare(
      `INSERT INTO shared_items (id, author_id, author_name, kind, title, subtitle, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, user.id, user.displayName, kind, cleanTitle, cleanSub, JSON.stringify(payload ?? {}), now);

    return {
      id,
      authorId: user.id,
      authorName: user.displayName,
      kind,
      title: cleanTitle,
      subtitle: cleanSub,
      payload: payload ?? {},
      createdAt: now,
    };
  }

  function deleteSharedItem(userId, itemId) {
    const res = db
      .prepare('DELETE FROM shared_items WHERE id = ? AND author_id = ?')
      .run(itemId, userId);
    if (res.changes === 0) {
      throw new Error('본인이 등록한 공유 항목만 삭제할 수 있습니다.');
    }
    return { deleted: true };
  }

  return {
    db,
    close: () => db.close(),
    countUsers,
    registerUser,
    loginUser,
    logoutToken,
    getUserByToken,
    updateProfile,
    listDatasets,
    createDataset,
    saveDataset,
    deleteDataset,
    listSquadMembers,
    listSharedItems,
    createSharedItem,
    deleteSharedItem,
  };
}

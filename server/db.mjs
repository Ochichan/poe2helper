import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** 0 means unlimited total server users (configurable via MAX_USERS env or options.maxUsers). */
export const DEFAULT_MAX_USERS = 0;
/** Default max members per party room (0 means unlimited; configurable via MAX_SQUAD_MEMBERS). */
export const DEFAULT_MAX_SQUAD_MEMBERS = 50;
export const DEFAULT_SQUAD_ID = 'sq-default';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_PUBLIC_SHARE_BYTES = 512 * 1024;
const PUBLIC_SHARE_KINDS = new Set(['build', 'regex', 'cheat']);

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

function parseNonNegativeInt(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.floor(num);
}

function generateShortShareId() {
  return crypto.randomBytes(6).toString('base64url');
}

function generateRoomInviteCode() {
  return `wl-${crypto.randomBytes(8).toString('hex')}`;
}

export function createSquadDb(dbPath, options = {}) {
  const maxUsers = parseNonNegativeInt(options.maxUsers ?? process.env.MAX_USERS, DEFAULT_MAX_USERS);
  const maxSquadMembers = parseNonNegativeInt(
    options.maxSquadMembers ?? process.env.MAX_SQUAD_MEMBERS,
    DEFAULT_MAX_SQUAD_MEMBERS,
  );
  const minPasswordLength = Math.max(
    4,
    parseNonNegativeInt(options.minPasswordLength ?? process.env.MIN_PASSWORD_LENGTH, 4),
  );
  const defaultInviteCode =
    options.defaultInviteCode !== undefined
      ? String(options.defaultInviteCode).trim()
      : String(process.env.SQUAD_INVITE_CODE ?? 'wraeclast10').trim();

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

    CREATE TABLE IF NOT EXISTS squads (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      invite_code TEXT UNIQUE NOT NULL,
      owner_user_id TEXT,
      max_members INTEGER NOT NULL DEFAULT 50,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT UNIQUE NOT NULL,
      display_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      starter_build TEXT NOT NULL DEFAULT '소서리스 아크 번개 주문 스타터',
      current_act INTEGER NOT NULL DEFAULT 1,
      current_level INTEGER NOT NULL DEFAULT 1,
      squad_id TEXT NOT NULL DEFAULT 'sq-default',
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
      squad_id TEXT NOT NULL DEFAULT 'sq-default',
      author_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL DEFAULT '',
      payload_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS public_shares (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL DEFAULT '',
      author_name TEXT NOT NULL DEFAULT '익명 유배자',
      payload_json TEXT NOT NULL,
      views INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
  `);

  // Seamlessly migrate older SQLite schemas that predate multi-squad rooms.
  const ensureColumn = (table, column, definition) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all();
    if (!cols.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  };
  ensureColumn('users', 'squad_id', "TEXT NOT NULL DEFAULT 'sq-default'");
  ensureColumn('shared_items', 'squad_id', "TEXT NOT NULL DEFAULT 'sq-default'");

  const nowSeed = new Date().toISOString();
  const seedInvite = defaultInviteCode || 'open-lobby';
  const existingDefaultSquad = db.prepare('SELECT id, invite_code FROM squads WHERE id = ?').get(DEFAULT_SQUAD_ID);
  if (!existingDefaultSquad) {
    const collision = db.prepare('SELECT id FROM squads WHERE invite_code = ?').get(seedInvite);
    const safeInvite = collision ? `default-${crypto.randomBytes(4).toString('hex')}` : seedInvite;
    db.prepare(
      `INSERT INTO squads (id, name, invite_code, owner_user_id, max_members, created_at)
       VALUES (?, ?, ?, NULL, ?, ?)`,
    ).run(DEFAULT_SQUAD_ID, '기본 파티 로비', safeInvite, maxSquadMembers, nowSeed);
  } else {
    const collision = db
      .prepare('SELECT id FROM squads WHERE invite_code = ? AND id != ?')
      .get(seedInvite, DEFAULT_SQUAD_ID);
    if (collision) {
      db.prepare('UPDATE squads SET max_members = ? WHERE id = ?').run(maxSquadMembers, DEFAULT_SQUAD_ID);
    } else {
      db.prepare('UPDATE squads SET invite_code = ?, max_members = ? WHERE id = ?').run(
        seedInvite,
        maxSquadMembers,
        DEFAULT_SQUAD_ID,
      );
    }
  }

  function countUsers() {
    const row = db.prepare('SELECT COUNT(*) as cnt FROM users').get();
    return Number(row?.cnt ?? 0);
  }

  function countSquadMembers(squadId) {
    const row = db.prepare('SELECT COUNT(*) as cnt FROM users WHERE squad_id = ?').get(squadId);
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
      squadId: row.squad_id || DEFAULT_SQUAD_ID,
      createdAt: row.created_at,
      lastSeenAt: row.last_seen_at,
    };
  }

  function sanitizeSquad(row) {
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      inviteCode: row.invite_code,
      ownerUserId: row.owner_user_id ?? null,
      maxMembers: Number(row.max_members ?? 0),
      memberCount: countSquadMembers(row.id),
      createdAt: row.created_at,
    };
  }

  function findSquadByInviteCode(code) {
    const clean = String(code || '').trim();
    if (!clean) return null;
    const row = db.prepare('SELECT * FROM squads WHERE invite_code = ?').get(clean);
    return sanitizeSquad(row);
  }

  function getSquadInfo(squadId = DEFAULT_SQUAD_ID) {
    const row =
      db.prepare('SELECT * FROM squads WHERE id = ?').get(squadId) ??
      db.prepare('SELECT * FROM squads WHERE id = ?').get(DEFAULT_SQUAD_ID);
    return sanitizeSquad(row);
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

  function registerUser({ username, displayName, password, starterBuild, squadId }) {
    const normalized = String(username || '').trim().toLowerCase();
    if (!/^[a-z0-9가-힣_-]{2,20}$/.test(normalized)) {
      throw new Error('아이디는 2~20자의 영문, 숫자, 한글, 밑줄(_), 하이픈(-)만 사용할 수 있습니다.');
    }
    if (String(password || '').length < minPasswordLength) {
      throw new Error(`비밀번호는 최소 ${minPasswordLength}자 이상 입력해 주세요.`);
    }
    if (maxUsers > 0 && countUsers() >= maxUsers) {
      throw new Error(`서버 최대 사용자 정원(${maxUsers}명)이 가득 찼습니다.`);
    }
    const targetSquadId = squadId || DEFAULT_SQUAD_ID;
    const squadRow = db.prepare('SELECT * FROM squads WHERE id = ?').get(targetSquadId);
    if (!squadRow) {
      throw new Error('대상 파티 방을 찾을 수 없습니다.');
    }
    const roomLimit = Number(squadRow.max_members ?? 0);
    if (roomLimit > 0 && countSquadMembers(targetSquadId) >= roomLimit) {
      throw new Error(`파티 방 정원(${roomLimit}명)이 가득 찼습니다.`);
    }
    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(normalized);
    if (existing) {
      throw new Error('이미 사용 중인 아이디입니다.');
    }

    const id = `usr-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const { hash, salt } = hashPassword(password);
    const cleanDisplay = String(displayName || normalized).trim().slice(0, 24) || normalized;
    const cleanStarter = String(starterBuild || '소서리스 아크 번개 주문 스타터').trim().slice(0, 60);

    db.prepare(
      `INSERT INTO users (id, username, display_name, password_hash, password_salt, starter_build, current_act, current_level, squad_id, created_at, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, 1, 1, ?, ?, ?)`,
    ).run(id, normalized, cleanDisplay, hash, salt, cleanStarter, targetSquadId, now, now);

    const defaultDatasetId = `ds-${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(
      `INSERT INTO datasets (id, user_id, name, starter_build, payload_json, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(defaultDatasetId, id, '1호기 스타터', cleanStarter, JSON.stringify({}), now);

    const userRow = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    const session = createSession(id);
    return {
      user: sanitizeUser(userRow),
      token: session.token,
      defaultDatasetId,
      squad: getSquadInfo(targetSquadId),
    };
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
    const user = sanitizeUser({ ...row, last_seen_at: now });
    return { user, token: session.token, squad: getSquadInfo(user.squadId) };
  }

  function logoutToken(token) {
    if (!token) return;
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  }

  function createSquadRoom(userId, { name, maxMembers, inviteCode }) {
    const cleanName = String(name || '').trim().slice(0, 40) || '새 파티 방';
    const requestedMax = parseNonNegativeInt(maxMembers, maxSquadMembers);
    // When the server enforces a positive per-room cap, `0` must clamp to that cap rather than unlocking unlimited.
    const clampedMax =
      maxSquadMembers > 0
        ? requestedMax > 0
          ? Math.min(requestedMax, maxSquadMembers)
          : maxSquadMembers
        : requestedMax;

    let code = String(inviteCode || '').trim();
    if (code) {
      if (!/^[a-zA-Z0-9_-]{4,32}$/.test(code)) {
        throw new Error('초대코드는 4~32자의 영문, 숫자, 하이픈(-), 밑줄(_)만 사용할 수 있습니다.');
      }
      if (code === 'open-lobby' || (defaultInviteCode && code === defaultInviteCode)) {
        throw new Error('예약된 기본 초대코드는 새 파티 방에 사용할 수 없습니다.');
      }
      const dup = db.prepare('SELECT id FROM squads WHERE invite_code = ?').get(code);
      if (dup) throw new Error('이미 사용 중인 파티 초대코드입니다.');
    } else {
      code = generateRoomInviteCode();
    }

    const id = `sq-${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO squads (id, name, invite_code, owner_user_id, max_members, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(id, cleanName, code, userId, clampedMax, now);
    db.prepare('UPDATE users SET squad_id = ? WHERE id = ?').run(id, userId);
    return getSquadInfo(id);
  }

  function joinSquadRoom(userId, inviteCode) {
    const clean = String(inviteCode || '').trim();
    if (!clean) throw new Error('참가할 파티 초대코드를 입력해 주세요.');
    const squadRow = db.prepare('SELECT * FROM squads WHERE invite_code = ?').get(clean);
    if (!squadRow) throw new Error('해당 초대코드의 파티 방을 찾을 수 없습니다.');

    const currentUser = db.prepare('SELECT squad_id FROM users WHERE id = ?').get(userId);
    if (!currentUser) throw new Error('사용자를 찾을 수 없습니다.');
    if (currentUser.squad_id !== squadRow.id) {
      const roomLimit = Number(squadRow.max_members ?? 0);
      if (roomLimit > 0 && countSquadMembers(squadRow.id) >= roomLimit) {
        throw new Error(`파티 방 정원(${roomLimit}명)이 가득 찼습니다.`);
      }
      db.prepare('UPDATE users SET squad_id = ? WHERE id = ?').run(squadRow.id, userId);
    }
    return getSquadInfo(squadRow.id);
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

  function listSquadMembers(squadId = DEFAULT_SQUAD_ID) {
    return db
      .prepare('SELECT * FROM users WHERE squad_id = ? ORDER BY last_seen_at DESC')
      .all(squadId)
      .map(sanitizeUser);
  }

  function listSharedItems(kind, squadId = DEFAULT_SQUAD_ID) {
    const rows = kind
      ? db
          .prepare('SELECT * FROM shared_items WHERE squad_id = ? AND kind = ? ORDER BY created_at DESC, rowid DESC LIMIT 100')
          .all(squadId, kind)
      : db
          .prepare('SELECT * FROM shared_items WHERE squad_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 100')
          .all(squadId);
    return rows.map((r) => ({
      id: r.id,
      squadId: r.squad_id,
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
    const squadId = user.squadId || DEFAULT_SQUAD_ID;
    const cleanTitle = String(title || '공유 항목').trim().slice(0, 80);
    const cleanSub = String(subtitle || '').trim().slice(0, 140);
    db.prepare(
      `INSERT INTO shared_items (id, squad_id, author_id, author_name, kind, title, subtitle, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, squadId, user.id, user.displayName, kind, cleanTitle, cleanSub, JSON.stringify(payload ?? {}), now);

    return {
      id,
      squadId,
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

  function createPublicShare({ kind, title, subtitle, authorName, payload }) {
    const cleanKind = String(kind || 'build').trim();
    if (!PUBLIC_SHARE_KINDS.has(cleanKind)) {
      throw new Error('공개 공유는 build, regex, cheat 유형만 지원합니다.');
    }
    const jsonStr = JSON.stringify(payload ?? {});
    if (Buffer.byteLength(jsonStr, 'utf8') > MAX_PUBLIC_SHARE_BYTES) {
      throw new Error('공유 데이터 크기가 512KB 상한을 초과했습니다.');
    }
    const cleanTitle = String(title || '공유 스냅샷').trim().slice(0, 100) || '공유 스냅샷';
    const cleanSub = String(subtitle || '').trim().slice(0, 180);
    const cleanAuthor = String(authorName || '익명 유배자').trim().slice(0, 28) || '익명 유배자';
    const now = new Date().toISOString();

    let id = '';
    for (let attempt = 0; attempt < 5; attempt++) {
      const candidate = generateShortShareId();
      const exists = db.prepare('SELECT id FROM public_shares WHERE id = ?').get(candidate);
      if (!exists) {
        id = candidate;
        break;
      }
    }
    if (!id) throw new Error('단축 링크 ID 생성에 실패했습니다.');

    db.prepare(
      `INSERT INTO public_shares (id, kind, title, subtitle, author_name, payload_json, views, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
    ).run(id, cleanKind, cleanTitle, cleanSub, cleanAuthor, jsonStr, now);

    return {
      id,
      kind: cleanKind,
      title: cleanTitle,
      subtitle: cleanSub,
      authorName: cleanAuthor,
      payload: payload ?? {},
      views: 0,
      createdAt: now,
    };
  }

  function getPublicShare(id) {
    const cleanId = String(id || '').trim();
    if (!/^[A-Za-z0-9_-]{4,32}$/.test(cleanId)) return null;
    const row = db.prepare('SELECT * FROM public_shares WHERE id = ?').get(cleanId);
    if (!row) return null;
    db.prepare('UPDATE public_shares SET views = views + 1 WHERE id = ?').run(cleanId);
    return {
      id: row.id,
      kind: row.kind,
      title: row.title,
      subtitle: row.subtitle,
      authorName: row.author_name,
      payload: JSON.parse(row.payload_json || '{}'),
      views: Number(row.views ?? 0) + 1,
      createdAt: row.created_at,
    };
  }

  function listPublicShares(kind, limit = 30) {
    const safeLimit = Math.max(1, Math.min(100, Number(limit) || 30));
    const rows =
      kind && PUBLIC_SHARE_KINDS.has(kind)
        ? db
            .prepare(
              'SELECT id, kind, title, subtitle, author_name, views, created_at FROM public_shares WHERE kind = ? ORDER BY created_at DESC, rowid DESC LIMIT ?',
            )
            .all(kind, safeLimit)
        : db
            .prepare(
              'SELECT id, kind, title, subtitle, author_name, views, created_at FROM public_shares ORDER BY created_at DESC, rowid DESC LIMIT ?',
            )
            .all(safeLimit);
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      title: r.title,
      subtitle: r.subtitle,
      authorName: r.author_name,
      views: Number(r.views ?? 0),
      createdAt: r.created_at,
    }));
  }

  return {
    db,
    maxUsers,
    maxSquadMembers,
    close: () => db.close(),
    countUsers,
    findSquadByInviteCode,
    getSquadInfo,
    createSquadRoom,
    joinSquadRoom,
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
    createPublicShare,
    getPublicShare,
    listPublicShares,
  };
}

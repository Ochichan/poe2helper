import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const __dbDir = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_TIMELESS_CATALOG_PATH = path.resolve(__dbDir, '..', 'public', 'data', 'poe2-timeless-catalog.json');

let cachedTimelessCatalogIndex = null;

function buildTimelessCatalogIndex(rawCatalog) {
  if (!rawCatalog || typeof rawCatalog !== 'object') return null;
  const socketsByTree = { '1_0': new Map(), '0_5': new Map() };
  for (const tv of ['1_0', '0_5']) {
    const rawSockets = rawCatalog.sockets?.[tv];
    if (rawSockets && typeof rawSockets === 'object') {
      for (const [sid, sock] of Object.entries(rawSockets)) {
        if (sock && Array.isArray(sock.notableIds)) {
          socketsByTree[tv].set(sid, new Set(sock.notableIds));
        }
      }
    }
  }
  const notablesByFamily = { heroic: new Set(), hate: new Set() };
  for (const fam of ['heroic', 'hate']) {
    const list = rawCatalog.families?.[fam]?.notables;
    if (Array.isArray(list)) {
      for (const n of list) {
        if (n && typeof n.id === 'string') notablesByFamily[fam].add(n.id);
      }
    }
  }
  return { socketsByTree, notablesByFamily };
}

function getDefaultTimelessCatalogIndex() {
  if (cachedTimelessCatalogIndex !== null) return cachedTimelessCatalogIndex;
  try {
    const raw = JSON.parse(fs.readFileSync(DEFAULT_TIMELESS_CATALOG_PATH, 'utf8'));
    cachedTimelessCatalogIndex = buildTimelessCatalogIndex(raw);
  } catch {
    cachedTimelessCatalogIndex = null;
  }
  return cachedTimelessCatalogIndex;
}

function createItemError(message, statusCode = 400) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.isTimelessItemError = true;
  return err;
}

/** 0 means unlimited total server users (configurable via MAX_USERS env or options.maxUsers). */
export const DEFAULT_MAX_USERS = 0;
/** Default max members per party room (0 means unlimited; configurable via MAX_SQUAD_MEMBERS). */
export const DEFAULT_MAX_SQUAD_MEMBERS = 50;
export const DEFAULT_SQUAD_ID = 'sq-default';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_PUBLIC_SHARE_BYTES = 512 * 1024;
const PUBLIC_SHARE_KINDS = new Set(['build', 'regex', 'craft_recipe', 'cheat']);
const COMMUNITY_ENTRY_KINDS = new Set(['build', 'craft_recipe', 'regex', 'cheat_note']);
const COMMUNITY_BUDGET_TIERS = new Set(['starter', 'budget', 'mid', 'endgame']);
const MAX_COMMUNITY_COMMENT_CHARS = 500;
const TIMELESS_TREE_VERSIONS = new Set(['1_0', '0_5']);
const TIMELESS_SEED_BOUNDS = {
  heroic: { min: 100, max: 8000 },
  hate: { min: 79, max: 30977 },
};
const TIMELESS_LEADERS = {
  heroic: new Set(['Vorana', 'Medved', 'Olroth']),
  hate: new Set(['Amanamu', 'Kulemak', 'Kurgal', 'Tecrod', 'Ulaman']),
};
const MAX_TIMELESS_SEED_BATCH = 200;
const MAX_TIMELESS_NOTABLES_PER_SEED = 64;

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
  const timelessCatalogIndex = options.timelessCatalog
    ? buildTimelessCatalogIndex(options.timelessCatalog)
    : getDefaultTimelessCatalogIndex();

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

    CREATE TABLE IF NOT EXISTS community_entries (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      league TEXT NOT NULL DEFAULT 'Conquerors of Wraeclast',
      patch TEXT NOT NULL DEFAULT '1.0.0',
      title TEXT NOT NULL,
      subtitle TEXT NOT NULL DEFAULT '',
      author_id TEXT,
      author_name TEXT NOT NULL DEFAULT '익명 유배자',
      class_id TEXT NOT NULL DEFAULT '',
      ascendancy_id TEXT NOT NULL DEFAULT '',
      main_skill TEXT NOT NULL DEFAULT '',
      tags_json TEXT NOT NULL DEFAULT '[]',
      budget_tier TEXT NOT NULL DEFAULT 'mid',
      metrics_json TEXT NOT NULL DEFAULT '{}',
      payload_json TEXT NOT NULL DEFAULT '{}',
      forked_from_id TEXT,
      votes_count INTEGER NOT NULL DEFAULT 0,
      views INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_community_kind_league ON community_entries (kind, league, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_community_votes ON community_entries (votes_count DESC, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_community_class_asc ON community_entries (class_id, ascendancy_id);

    CREATE TABLE IF NOT EXISTS community_votes (
      entry_id TEXT NOT NULL,
      voter_key TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (entry_id, voter_key),
      FOREIGN KEY (entry_id) REFERENCES community_entries(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS community_comments (
      id TEXT PRIMARY KEY,
      entry_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (entry_id) REFERENCES community_entries(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS community_reports (
      id TEXT PRIMARY KEY,
      entry_id TEXT NOT NULL,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (entry_id) REFERENCES community_entries(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS timeless_seeds (
      squad_id TEXT NOT NULL,
      tree_version TEXT NOT NULL,
      socket_id TEXT NOT NULL,
      family TEXT NOT NULL,
      seed INTEGER NOT NULL,
      leader TEXT,
      notables_json TEXT NOT NULL,
      author_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      confirmers_json TEXT NOT NULL DEFAULT '[]',
      confirmations INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (squad_id, tree_version, socket_id, family, seed),
      FOREIGN KEY (author_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_timeless_seeds_lookup
      ON timeless_seeds (squad_id, tree_version, socket_id, family, seed);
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
          .prepare('SELECT * FROM shared_items WHERE squad_id = ? AND kind = ? ORDER BY created_at DESC LIMIT 100')
          .all(squadId, kind)
      : db
          .prepare('SELECT * FROM shared_items WHERE squad_id = ? ORDER BY created_at DESC LIMIT 100')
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
      throw new Error('공개 공유는 build, regex, craft_recipe, cheat 유형만 지원합니다.');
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
              'SELECT id, kind, title, subtitle, author_name, views, created_at FROM public_shares WHERE kind = ? ORDER BY created_at DESC LIMIT ?',
            )
            .all(kind, safeLimit)
        : db
            .prepare(
              'SELECT id, kind, title, subtitle, author_name, views, created_at FROM public_shares ORDER BY created_at DESC LIMIT ?',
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

  function safeJsonParse(raw, fallback) {
    try {
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  function sanitizeMetrics(raw) {
    if (!raw || typeof raw !== 'object') return {};
    const out = {};
    for (const key of ['dps', 'ehp', 'life', 'es', 'eleResPct', 'chaosResPct', 'physMaxHit', 'eleMaxHit', 'spirit']) {
      if (raw[key] !== undefined && raw[key] !== null && raw[key] !== '') {
        const num = Number(raw[key]);
        if (Number.isFinite(num)) out[key] = Math.round(num * 10) / 10;
      }
    }
    if (raw.completeDpsAvailable === false) return { completeDpsAvailable: false };
    if (typeof raw.completeDpsAvailable === 'boolean') {
      out.completeDpsAvailable = raw.completeDpsAvailable;
    }
    return out;
  }

  function sanitizeTags(raw) {
    if (!Array.isArray(raw)) return [];
    const seen = new Set();
    const out = [];
    for (const item of raw) {
      const clean = String(item || '').trim().slice(0, 32);
      if (!clean || seen.has(clean.toLowerCase())) continue;
      seen.add(clean.toLowerCase());
      out.push(clean);
      if (out.length >= 12) break;
    }
    return out;
  }

  function mapCommunityRow(row) {
    const tags = safeJsonParse(row.tags_json || '[]', []);
    const metrics = safeJsonParse(row.metrics_json || '{}', {});
    const payload = safeJsonParse(row.payload_json || '{}', {});
    return {
      id: row.id,
      kind: row.kind,
      league: row.league,
      patch: row.patch,
      title: row.title,
      subtitle: row.subtitle,
      authorId: row.author_id ?? null,
      authorName: row.author_name,
      classId: row.class_id,
      ascendancyId: row.ascendancy_id,
      mainSkill: row.main_skill,
      tags: Array.isArray(tags) ? tags : [],
      budgetTier: row.budget_tier,
      metrics: metrics && typeof metrics === 'object' ? metrics : {},
      payload: payload && typeof payload === 'object' ? payload : {},
      forkedFromId: row.forked_from_id ?? null,
      votesCount: Number(row.votes_count ?? 0),
      views: Number(row.views ?? 0),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function createCommunityEntry({
    kind,
    league,
    patch,
    title,
    subtitle,
    authorId,
    authorName,
    classId,
    ascendancyId,
    mainSkill,
    tags,
    budgetTier,
    metrics,
    payload,
    forkedFromId,
  }) {
    const cleanKind = String(kind || 'build').trim();
    if (!COMMUNITY_ENTRY_KINDS.has(cleanKind)) {
      throw new Error('지원하지 않는 커뮤니티 항목 유형입니다.');
    }
    const cleanTitle = String(title || '').trim().slice(0, 120);
    if (!cleanTitle) {
      throw new Error('제목을 입력해 주세요.');
    }
    const cleanSub = String(subtitle || '').trim().slice(0, 240);
    const cleanLeague = String(league || 'Conquerors of Wraeclast').trim().slice(0, 64) || 'Conquerors of Wraeclast';
    const cleanPatch = String(patch || '1.0.0').trim().slice(0, 24) || '1.0.0';
    const cleanAuthor = String(authorName || '익명 유배자').trim().slice(0, 32) || '익명 유배자';
    const cleanClass = String(classId || '').trim().slice(0, 40);
    const cleanAsc = String(ascendancyId || '').trim().slice(0, 48);
    const cleanSkill = String(mainSkill || '').trim().slice(0, 80);
    const cleanBudget = COMMUNITY_BUDGET_TIERS.has(String(budgetTier || '').trim())
      ? String(budgetTier).trim()
      : 'mid';
    const cleanTags = sanitizeTags(tags);
    const cleanMetrics = sanitizeMetrics(metrics);
    const payloadObj = payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {};
    const payloadStr = JSON.stringify(payloadObj);
    if (Buffer.byteLength(payloadStr, 'utf8') > MAX_PUBLIC_SHARE_BYTES) {
      throw new Error('커뮤니티 등록 데이터 크기가 512KB 상한을 초과했습니다.');
    }
    const cleanFork = forkedFromId ? String(forkedFromId).trim().slice(0, 80) : null;
    if (cleanFork && !/^[A-Za-z0-9_-]{3,80}$/.test(cleanFork)) {
      throw new Error('유효하지 않은 포크 원본 ID입니다.');
    }

    const id = `ce-${crypto.randomBytes(6).toString('base64url')}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO community_entries (
        id, kind, league, patch, title, subtitle, author_id, author_name,
        class_id, ascendancy_id, main_skill, tags_json, budget_tier,
        metrics_json, payload_json, forked_from_id, votes_count, views, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
    ).run(
      id,
      cleanKind,
      cleanLeague,
      cleanPatch,
      cleanTitle,
      cleanSub,
      authorId || null,
      cleanAuthor,
      cleanClass,
      cleanAsc,
      cleanSkill,
      JSON.stringify(cleanTags),
      cleanBudget,
      JSON.stringify(cleanMetrics),
      payloadStr,
      cleanFork,
      now,
      now,
    );

    return mapCommunityRow(db.prepare('SELECT * FROM community_entries WHERE id = ?').get(id));
  }

  function listCommunityEntries(filters = {}) {
    const clauses = [];
    const params = [];

    if (filters.kind && filters.kind !== 'all' && COMMUNITY_ENTRY_KINDS.has(String(filters.kind))) {
      clauses.push('kind = ?');
      params.push(String(filters.kind));
    }
    if (filters.league && filters.league !== 'all') {
      clauses.push('LOWER(league) = ?');
      params.push(String(filters.league).trim().toLowerCase());
    }
    if (filters.classId && filters.classId !== 'all') {
      clauses.push('LOWER(class_id) = ?');
      params.push(String(filters.classId).trim().toLowerCase());
    }
    if (filters.ascendancyId && filters.ascendancyId !== 'all') {
      clauses.push('LOWER(ascendancy_id) = ?');
      params.push(String(filters.ascendancyId).trim().toLowerCase());
    }
    if (filters.budgetTier && filters.budgetTier !== 'all' && COMMUNITY_BUDGET_TIERS.has(String(filters.budgetTier))) {
      clauses.push('budget_tier = ?');
      params.push(String(filters.budgetTier));
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rawRows = db.prepare(`SELECT * FROM community_entries ${whereSql}`).all(...params);
    let entries = rawRows.map(mapCommunityRow);

    const tagFilter = String(filters.tag || '').trim().toLowerCase();
    if (tagFilter && tagFilter !== 'all') {
      entries = entries.filter((e) => e.tags.some((t) => t.toLowerCase() === tagFilter));
    }

    const q = String(filters.q || '').trim().toLowerCase();
    if (q) {
      const terms = q.split(/\s+/).filter(Boolean);
      entries = entries.filter((e) => {
        const haystack = [
          e.title,
          e.subtitle,
          e.mainSkill,
          e.classId,
          e.ascendancyId,
          e.authorName,
          ...e.tags,
        ]
          .join(' ')
          .toLowerCase();
        return terms.every((t) => haystack.includes(t));
      });
    }

    const sort = String(filters.sort || 'popular').trim();
    entries.sort((a, b) => {
      if (sort === 'newest') {
        return b.createdAt.localeCompare(a.createdAt);
      }
      if (sort === 'views') {
        if (b.views !== a.views) return b.views - a.views;
        return b.votesCount - a.votesCount;
      }
      if (sort === 'dps') {
        const ad = Number(a.metrics?.dps ?? 0);
        const bd = Number(b.metrics?.dps ?? 0);
        if (bd !== ad) return bd - ad;
        return b.votesCount - a.votesCount;
      }
      if (b.votesCount !== a.votesCount) return b.votesCount - a.votesCount;
      if (b.views !== a.views) return b.views - a.views;
      return b.createdAt.localeCompare(a.createdAt);
    });

    const total = entries.length;
    const offset = Math.max(0, Number(filters.offset) || 0);
    const limit = Math.max(1, Math.min(100, Number(filters.limit) || 40));
    return {
      entries: entries.slice(offset, offset + limit),
      total,
    };
  }

  function getCommunityEntry(id, options = {}) {
    const cleanId = String(id || '').trim();
    if (!/^[A-Za-z0-9_-]{3,80}$/.test(cleanId)) return null;
    const row = db.prepare('SELECT * FROM community_entries WHERE id = ?').get(cleanId);
    if (!row) return null;
    const incrementView = options.incrementView !== false;
    if (incrementView) {
      db.prepare('UPDATE community_entries SET views = views + 1 WHERE id = ?').run(cleanId);
    }
    const comments = db
      .prepare('SELECT id, entry_id, author_name, body, created_at FROM community_comments WHERE entry_id = ? ORDER BY created_at ASC')
      .all(cleanId)
      .map((c) => ({
        id: c.id,
        entryId: c.entry_id,
        authorName: c.author_name,
        body: c.body,
        createdAt: c.created_at,
      }));
    const entry = mapCommunityRow({ ...row, views: Number(row.views ?? 0) + (incrementView ? 1 : 0) });
    return { entry, comments };
  }

  function voteCommunityEntry(id, voterKey) {
    const cleanId = String(id || '').trim();
    const cleanVoter = String(voterKey || '').trim().slice(0, 128);
    if (!cleanId || !cleanVoter) throw new Error('추천 대상 또는 사용자 식별 정보가 올바르지 않습니다.');

    db.exec('BEGIN IMMEDIATE');
    try {
      const row = db.prepare('SELECT id, votes_count FROM community_entries WHERE id = ?').get(cleanId);
      if (!row) {
        throw new Error('존재하지 않는 커뮤니티 게시글입니다.');
      }
      const existing = db
        .prepare('SELECT 1 FROM community_votes WHERE entry_id = ? AND voter_key = ?')
        .get(cleanId, cleanVoter);

      let voted;
      let votesCount;
      if (existing) {
        db.prepare('DELETE FROM community_votes WHERE entry_id = ? AND voter_key = ?').run(cleanId, cleanVoter);
        votesCount = Math.max(0, Number(row.votes_count ?? 0) - 1);
        voted = false;
      } else {
        db.prepare('INSERT INTO community_votes (entry_id, voter_key, created_at) VALUES (?, ?, ?)').run(
          cleanId,
          cleanVoter,
          new Date().toISOString(),
        );
        votesCount = Number(row.votes_count ?? 0) + 1;
        voted = true;
      }
      db.prepare('UPDATE community_entries SET votes_count = ? WHERE id = ?').run(votesCount, cleanId);
      db.exec('COMMIT');
      return { entryId: cleanId, voted, votesCount };
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  function addCommunityComment(id, { authorName, body }) {
    const cleanId = String(id || '').trim();
    const entry = db.prepare('SELECT id FROM community_entries WHERE id = ?').get(cleanId);
    if (!entry) {
      throw new Error('존재하지 않는 커뮤니티 게시글입니다.');
    }
    const cleanBody = String(body || '').trim();
    if (!cleanBody) {
      throw new Error('댓글 내용을 입력해 주세요.');
    }
    if (cleanBody.length > MAX_COMMUNITY_COMMENT_CHARS) {
      throw new Error(`댓글은 최대 ${MAX_COMMUNITY_COMMENT_CHARS}자까지 작성할 수 있습니다.`);
    }
    const cleanAuthor = String(authorName || '익명 유배자').trim().slice(0, 32) || '익명 유배자';
    const commentId = `cc-${crypto.randomBytes(6).toString('base64url')}`;
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO community_comments (id, entry_id, author_name, body, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(commentId, cleanId, cleanAuthor, cleanBody, now);
    db.prepare('UPDATE community_entries SET updated_at = ? WHERE id = ?').run(now, cleanId);

    return {
      id: commentId,
      entryId: cleanId,
      authorName: cleanAuthor,
      body: cleanBody,
      createdAt: now,
    };
  }

  function reportCommunityEntry(id, reason) {
    const cleanId = String(id || '').trim();
    const entry = db.prepare('SELECT id FROM community_entries WHERE id = ?').get(cleanId);
    if (!entry) {
      throw new Error('존재하지 않는 커뮤니티 게시글입니다.');
    }
    const cleanReason = String(reason || '').trim().slice(0, 240);
    if (!cleanReason) {
      throw new Error('신고 사유를 입력해 주세요.');
    }
    const reportId = `cr-${crypto.randomBytes(6).toString('base64url')}`;
    const now = new Date().toISOString();
    db.prepare('INSERT INTO community_reports (id, entry_id, reason, created_at) VALUES (?, ?, ?, ?)').run(
      reportId,
      cleanId,
      cleanReason,
      now,
    );
    return { id: reportId, entryId: cleanId, reason: cleanReason, createdAt: now };
  }

  function medianOf(nums) {
    const valid = nums.filter((n) => typeof n === 'number' && Number.isFinite(n)).sort((a, b) => a - b);
    if (valid.length === 0) return null;
    const mid = Math.floor(valid.length / 2);
    if (valid.length % 2 === 1) return Math.round(valid[mid] * 10) / 10;
    return Math.round(((valid[mid - 1] + valid[mid]) / 2) * 10) / 10;
  }

  function computeMedianMetrics(items) {
    const pick = (key) => items.filter(m => m?.completeDpsAvailable !== false).map((m) => m?.[key]).filter((v) => typeof v === 'number' && Number.isFinite(v));
    return {
      dps: medianOf(pick('dps')),
      ehp: medianOf(pick('ehp')),
      life: medianOf(pick('life')),
      es: medianOf(pick('es')),
      eleResPct: medianOf(pick('eleResPct')),
    };
  }

  function getCommunityMetaSummary(options = {}) {
    const cleanLeague = String(options.league || '').trim();
    const allRows =
      cleanLeague && cleanLeague.toLowerCase() !== 'all'
        ? db.prepare('SELECT * FROM community_entries WHERE LOWER(league) = ?').all(cleanLeague.toLowerCase())
        : db.prepare('SELECT * FROM community_entries').all();
    const entries = allRows.map(mapCommunityRow);
    const builds = entries.filter((e) => e.kind === 'build');
    const totalBuilds = builds.length;

    const byAsc = new Map();
    const bySkill = new Map();
    const byTag = new Map();

    for (const b of builds) {
      const ascKey = b.ascendancyId || b.classId || '미지정';
      if (!byAsc.has(ascKey)) {
        byAsc.set(ascKey, { ascendancyId: ascKey, classId: b.classId || '', count: 0, metricsList: [] });
      }
      const ascBucket = byAsc.get(ascKey);
      ascBucket.count += 1;
      ascBucket.metricsList.push(b.metrics);

      if (b.mainSkill) {
        bySkill.set(b.mainSkill, (bySkill.get(b.mainSkill) ?? 0) + 1);
      }
    }

    for (const e of entries) {
      for (const tag of e.tags) {
        byTag.set(tag, (byTag.get(tag) ?? 0) + 1);
      }
    }

    const pct = (count, denom) => (denom > 0 ? Math.round((count / denom) * 1000) / 10 : 0);

    const ascendancyShares = [...byAsc.values()]
      .map((b) => ({
        ascendancyId: b.ascendancyId,
        classId: b.classId,
        count: b.count,
        sharePct: pct(b.count, totalBuilds),
        medianMetrics: computeMedianMetrics(b.metricsList),
      }))
      .sort((a, b) => b.count - a.count || a.ascendancyId.localeCompare(b.ascendancyId));

    const skillShares = [...bySkill.entries()]
      .map(([mainSkill, count]) => ({ mainSkill, count, sharePct: pct(count, totalBuilds) }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 15);

    const tagDistribution = [...byTag.entries()]
      .map(([tag, count]) => ({ tag, count, sharePct: pct(count, entries.length) }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 20);

    return {
      league: cleanLeague || 'all',
      totalBuilds,
      totalEntries: entries.length,
      ascendancyShares,
      skillShares,
      tagDistribution,
      overallMedianMetrics: computeMedianMetrics(builds.map((b) => b.metrics)),
    };
  }

  function sanitizeTimelessSeedInput(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw createItemError('군단주얼 시드 데이터가 올바른 객체가 아닙니다.');
    }
    const treeVersion = String(raw.treeVersion || '').trim();
    if (!TIMELESS_TREE_VERSIONS.has(treeVersion)) {
      throw createItemError('지원하지 않는 트리 버전입니다 (1_0 또는 0_5).');
    }
    const socketId = String(raw.socketId || '').trim();
    if (!/^\d{1,10}$/.test(socketId)) {
      throw createItemError('소켓 ID가 올바르지 않습니다.');
    }
    const allowedSocketNodes = timelessCatalogIndex
      ? timelessCatalogIndex.socketsByTree[treeVersion]?.get(socketId) ?? null
      : null;
    if (timelessCatalogIndex && !allowedSocketNodes) {
      throw createItemError(`소켓 #${socketId}이(가) ${treeVersion} 트리에 존재하지 않습니다.`);
    }
    const family = String(raw.family || '').trim();
    if (family !== 'heroic' && family !== 'hate') {
      throw createItemError('군단주얼 패밀리는 heroic 또는 hate여야 합니다.');
    }
    const seed = Number(raw.seed);
    const bounds = TIMELESS_SEED_BOUNDS[family];
    if (!Number.isInteger(seed) || seed < bounds.min || seed > bounds.max) {
      throw createItemError(`시드 번호는 ${bounds.min}~${bounds.max} 사이의 정수여야 합니다.`);
    }
    let leader = null;
    if (raw.leader !== undefined && raw.leader !== null && String(raw.leader).trim() !== '') {
      const candidate = String(raw.leader).trim();
      if (!TIMELESS_LEADERS[family].has(candidate)) {
        throw createItemError(`유효하지 않은 정복자입니다: ${candidate}`);
      }
      leader = candidate;
    }
    if (!raw.notables || typeof raw.notables !== 'object' || Array.isArray(raw.notables)) {
      throw createItemError('정복 주요 패시브 매핑(`notables`)이 필요합니다.');
    }
    const legionRe = family === 'heroic' ? /^kalguur_notable\d{1,2}$/ : /^abyss_notable_\d{1,2}$/;
    const allowedNotables = timelessCatalogIndex ? timelessCatalogIndex.notablesByFamily[family] : null;
    const entries = Object.entries(raw.notables);
    if (entries.length === 0 || entries.length > MAX_TIMELESS_NOTABLES_PER_SEED) {
      throw createItemError(`정복 주요 패시브는 1~${MAX_TIMELESS_NOTABLES_PER_SEED}개 사이여야 합니다.`);
    }
    const parsedEntries = entries.map(([k, v]) => [String(k).trim(), String(v ?? '').trim()]);
    const sortedEntries = parsedEntries
      .filter(([k]) => /^\d{1,10}$/.test(k))
      .sort((a, b) => Number(a[0]) - Number(b[0]));
    if (sortedEntries.length !== parsedEntries.length) {
      throw createItemError('정복 주요 패시브 노드 ID가 올바르지 않습니다.');
    }
    const cleanNotables = {};
    for (const [nodeId, val] of sortedEntries) {
      if (allowedSocketNodes && !allowedSocketNodes.has(nodeId)) {
        throw createItemError(`노드 #${nodeId}이(가) 소켓 #${socketId} 반경 내에 존재하지 않습니다.`);
      }
      if (!legionRe.test(val) || (allowedNotables && !allowedNotables.has(val))) {
        throw createItemError(`유효하지 않은 군단 주요 패시브 ID입니다: ${val}`);
      }
      cleanNotables[nodeId] = val;
    }
    if (Object.keys(cleanNotables).length === 0) {
      throw createItemError('유효한 정복 주요 패시브 매핑이 1개 이상 필요합니다.');
    }
    return {
      treeVersion,
      socketId,
      family,
      seed,
      leader,
      notables: cleanNotables,
      notablesJson: JSON.stringify(cleanNotables),
    };
  }

  function mapTimelessSeedRow(row) {
    let notables = {};
    try {
      notables = JSON.parse(row.notables_json || '{}');
    } catch {
      notables = {};
    }
    const updatedMs = Date.parse(row.updated_at);
    return {
      squadId: row.squad_id,
      treeVersion: row.tree_version,
      socketId: row.socket_id,
      family: row.family,
      seed: Number(row.seed),
      ...(row.leader ? { leader: row.leader } : {}),
      notables,
      source: 'squad',
      authorId: row.author_id,
      authorName: row.author_name,
      confirmations: Number(row.confirmations ?? 1),
      updatedAt: Number.isFinite(updatedMs) ? updatedMs : Date.now(),
      updatedAtIso: row.updated_at,
    };
  }

  function upsertTimelessSeedInternal(user, raw) {
    const clean = sanitizeTimelessSeedInput(raw);
    const squadId = user.squadId || DEFAULT_SQUAD_ID;
    const now = new Date().toISOString();
    const existing = db
      .prepare(
        `SELECT leader, notables_json, author_id, author_name, confirmers_json, confirmations
         FROM timeless_seeds
         WHERE squad_id = ? AND tree_version = ? AND socket_id = ? AND family = ? AND seed = ?`,
      )
      .get(squadId, clean.treeVersion, clean.socketId, clean.family, clean.seed);

    let confirmers = [user.id];
    let leader = clean.leader;
    let authorId = user.id;
    let authorName = user.displayName;
    if (existing) {
      const sameMapping = existing.notables_json === clean.notablesJson;
      if (sameMapping) {
        let prev = [];
        try {
          prev = JSON.parse(existing.confirmers_json || '[]');
        } catch {
          prev = [];
        }
        const set = new Set(Array.isArray(prev) ? prev.filter((x) => typeof x === 'string') : []);
        set.add(existing.author_id);
        set.add(user.id);
        confirmers = [...set];
        authorId = existing.author_id;
        authorName = existing.author_name;
        if (!leader && existing.leader) {
          leader = existing.leader;
        }
      } else {
        const squad = db.prepare('SELECT owner_user_id FROM squads WHERE id = ?').get(squadId);
        const isOwner = Boolean(squad?.owner_user_id && squad.owner_user_id === user.id);
        if (existing.author_id !== user.id && !isOwner) {
          throw createItemError(
            `시드 #${clean.seed}은(는) 이미 ${existing.author_name}님이 등록한 다른 매핑(검증 ${existing.confirmations}명)이 있습니다. 작성자 또는 방장만 덮어쓸 수 있습니다.`,
            409,
          );
        }
        // Author/owner updating the mapping: preserve author ownership if owner updated another's row? Keep editor as author for the new mapping, and do NOT carry over stale leader from the replaced mapping.
        confirmers = [user.id];
        authorId = user.id;
        authorName = user.displayName;
        leader = clean.leader;
      }
      db.prepare(
        `UPDATE timeless_seeds
         SET leader = ?, notables_json = ?, author_id = ?, author_name = ?,
             confirmers_json = ?, confirmations = ?, updated_at = ?
         WHERE squad_id = ? AND tree_version = ? AND socket_id = ? AND family = ? AND seed = ?`,
      ).run(
        leader,
        clean.notablesJson,
        authorId,
        authorName,
        JSON.stringify(confirmers),
        confirmers.length,
        now,
        squadId,
        clean.treeVersion,
        clean.socketId,
        clean.family,
        clean.seed,
      );
    } else {
      db.prepare(
        `INSERT INTO timeless_seeds (
          squad_id, tree_version, socket_id, family, seed, leader,
          notables_json, author_id, author_name, confirmers_json, confirmations, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        squadId,
        clean.treeVersion,
        clean.socketId,
        clean.family,
        clean.seed,
        leader,
        clean.notablesJson,
        authorId,
        authorName,
        JSON.stringify(confirmers),
        confirmers.length,
        now,
      );
    }
    const savedRow = db
      .prepare(
        `SELECT * FROM timeless_seeds
         WHERE squad_id = ? AND tree_version = ? AND socket_id = ? AND family = ? AND seed = ?`,
      )
      .get(squadId, clean.treeVersion, clean.socketId, clean.family, clean.seed);
    return mapTimelessSeedRow(savedRow);
  }

  function upsertTimelessSeed(user, payload) {
    return upsertTimelessSeedInternal(user, payload);
  }

  function upsertTimelessSeedsBatch(user, rawRecords) {
    if (!Array.isArray(rawRecords) || rawRecords.length === 0) {
      throw createItemError('저장할 시드 배열(`records`)이 비어 있습니다.');
    }
    if (rawRecords.length > MAX_TIMELESS_SEED_BATCH) {
      throw createItemError(`한 번에 최대 ${MAX_TIMELESS_SEED_BATCH}개의 시드만 업로드할 수 있습니다.`);
    }
    const savedRecords = [];
    const errors = [];
    let skipped = 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      for (let i = 0; i < rawRecords.length; i += 1) {
        const item = rawRecords[i];
        try {
          savedRecords.push(upsertTimelessSeedInternal(user, item));
        } catch (err) {
          if (err && typeof err === 'object' && err.isTimelessItemError) {
            skipped += 1;
            const rawSeed = item && typeof item === 'object' && typeof item.seed === 'number' ? item.seed : undefined;
            errors.push({
              index: i,
              ...(rawSeed !== undefined ? { seed: rawSeed } : {}),
              status: err.statusCode ?? 400,
              error: err.message,
            });
          } else {
            // Unexpected SQLite/runtime failure: abort and roll back the entire transaction.
            if (err && typeof err === 'object' && !err.statusCode) {
              err.statusCode = 500;
            }
            throw err;
          }
        }
      }
      db.exec('COMMIT');
    } catch (err) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Ignore rollback errors if SQLite already rolled back.
      }
      throw err;
    }
    return { saved: savedRecords.length, skipped, records: savedRecords, errors };
  }

  function listTimelessSeeds(squadId, filters = {}) {
    const cleanSquad = squadId || DEFAULT_SQUAD_ID;
    const baseWhere = ['squad_id = ?'];
    const baseParams = [cleanSquad];

    if (filters.treeVersion !== undefined && filters.treeVersion !== null && String(filters.treeVersion).trim() !== '') {
      const tv = String(filters.treeVersion).trim();
      if (!TIMELESS_TREE_VERSIONS.has(tv)) {
        throw createItemError('지원하지 않는 트리 버전 필터입니다 (1_0 또는 0_5).');
      }
      baseWhere.push('tree_version = ?');
      baseParams.push(tv);
    }
    if (filters.socketId !== undefined && filters.socketId !== null && String(filters.socketId).trim() !== '') {
      const sid = String(filters.socketId).trim();
      if (!/^\d{1,10}$/.test(sid)) {
        throw createItemError('소켓 ID 필터가 올바르지 않습니다.');
      }
      baseWhere.push('socket_id = ?');
      baseParams.push(sid);
    }
    if (filters.family !== undefined && filters.family !== null && String(filters.family).trim() !== '') {
      const fam = String(filters.family).trim();
      if (fam !== 'heroic' && fam !== 'hate') {
        throw createItemError('군단주얼 패밀리 필터는 heroic 또는 hate여야 합니다.');
      }
      baseWhere.push('family = ?');
      baseParams.push(fam);
    }
    if (filters.seed !== undefined && filters.seed !== null && String(filters.seed).trim() !== '') {
      const s = Number(filters.seed);
      if (!Number.isInteger(s) || s <= 0) {
        throw createItemError('시드 번호 필터가 올바르지 않습니다.');
      }
      baseWhere.push('seed = ?');
      baseParams.push(s);
    }

    const pageWhere = [...baseWhere];
    const pageParams = [...baseParams];
    if (filters.afterSeed !== undefined && filters.afterSeed !== null && String(filters.afterSeed).trim() !== '') {
      const after = Number(filters.afterSeed);
      if (!Number.isInteger(after) || after < 0) {
        throw createItemError('페이지네이션 커서(`afterSeed`)가 올바르지 않습니다.');
      }
      pageWhere.push('seed > ?');
      pageParams.push(after);
    }

    const limit = Math.max(1, Math.min(2000, parseNonNegativeInt(filters.limit, 500) || 500));
    const countRow = db
      .prepare(`SELECT COUNT(*) as cnt FROM timeless_seeds WHERE ${baseWhere.join(' AND ')}`)
      .get(...baseParams);
    const rawRows = db
      .prepare(`SELECT * FROM timeless_seeds WHERE ${pageWhere.join(' AND ')} ORDER BY seed ASC LIMIT ?`)
      .all(...pageParams, limit + 1);
    const hasMore = rawRows.length > limit;
    const pageRows = hasMore ? rawRows.slice(0, limit) : rawRows;
    const records = pageRows.map(mapTimelessSeedRow);
    const nextAfterSeed = hasMore && records.length > 0 ? records[records.length - 1].seed : null;
    return {
      total: Number(countRow?.cnt ?? records.length),
      records,
      hasMore,
      nextAfterSeed,
    };
  }

  function deleteTimelessSeed(user, { treeVersion, socketId, family, seed }) {
    const squadId = user.squadId || DEFAULT_SQUAD_ID;
    const cleanTree = String(treeVersion || '').trim();
    const cleanSocket = String(socketId || '').trim();
    const cleanFamily = String(family || '').trim();
    const rawSeed = seed === null || seed === undefined ? '' : String(seed).trim();
    const cleanSeed = rawSeed === '' ? Number.NaN : Number(rawSeed);
    if (
      !TIMELESS_TREE_VERSIONS.has(cleanTree) ||
      !/^\d{1,10}$/.test(cleanSocket) ||
      (cleanFamily !== 'heroic' && cleanFamily !== 'hate') ||
      !Number.isInteger(cleanSeed) ||
      cleanSeed <= 0
    ) {
      throw new Error('삭제할 시드 식별자가 올바르지 않습니다.');
    }
    const squad = db.prepare('SELECT owner_user_id FROM squads WHERE id = ?').get(squadId);
    const isOwner = Boolean(squad?.owner_user_id && squad.owner_user_id === user.id);
    const res = isOwner
      ? db
          .prepare(
            `DELETE FROM timeless_seeds
             WHERE squad_id = ? AND tree_version = ? AND socket_id = ? AND family = ? AND seed = ?`,
          )
          .run(squadId, cleanTree, cleanSocket, cleanFamily, cleanSeed)
      : db
          .prepare(
            `DELETE FROM timeless_seeds
             WHERE squad_id = ? AND tree_version = ? AND socket_id = ? AND family = ? AND seed = ? AND author_id = ?`,
          )
          .run(squadId, cleanTree, cleanSocket, cleanFamily, cleanSeed, user.id);
    if (res.changes === 0) {
      throw new Error('본인이 등록한 시드(또는 방장 권한)만 삭제할 수 있습니다.');
    }
    return { deleted: true };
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
    upsertTimelessSeed,
    upsertTimelessSeedsBatch,
    listTimelessSeeds,
    deleteTimelessSeed,
    createPublicShare,
    getPublicShare,
    listPublicShares,
    createCommunityEntry,
    listCommunityEntries,
    getCommunityEntry,
    voteCommunityEntry,
    addCommunityComment,
    reportCommunityEntry,
    getCommunityMetaSummary,
  };
}

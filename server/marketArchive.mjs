/**
 * Optional SQLite Long-Term Market History Archiver (WP-21).
 * Stores hourly currency & unique price snapshots in Node 24's built-in `node:sqlite`
 * so self-hosted instances can serve 7d/30d/90d history via `GET /api/market/history`
 * without ever interpolating across missing time gaps.
 */
import { DatabaseSync } from 'node:sqlite';

export function createMarketArchive(dbPath = ':memory:') {
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE IF NOT EXISTS market_archive_points (
      league TEXT NOT NULL,
      item_id TEXT NOT NULL,
      item_name TEXT NOT NULL,
      bucket_hour INTEGER NOT NULL,
      price_ex REAL NOT NULL,
      volume_level TEXT,
      source TEXT NOT NULL,
      PRIMARY KEY (league, item_id, bucket_hour)
    );
    CREATE INDEX IF NOT EXISTS idx_market_archive_lookup
      ON market_archive_points (league, item_id, bucket_hour);
  `);

  const insertStmt = db.prepare(`
    INSERT INTO market_archive_points (league, item_id, item_name, bucket_hour, price_ex, volume_level, source)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(league, item_id, bucket_hour) DO UPDATE SET
      item_name = excluded.item_name,
      price_ex = excluded.price_ex,
      volume_level = excluded.volume_level,
      source = excluded.source
  `);

  const queryStmt = db.prepare(`
    SELECT league, item_id AS itemId, item_name AS itemName, bucket_hour AS bucketHour,
           price_ex AS priceEx, volume_level AS volumeLevel, source
    FROM market_archive_points
    WHERE league = ? AND item_id = ? AND bucket_hour >= ?
    ORDER BY bucket_hour ASC
  `);

  const listItemsStmt = db.prepare(`
    SELECT DISTINCT item_id AS itemId, item_name AS itemName
    FROM market_archive_points
    WHERE league = ?
    ORDER BY item_name ASC
  `);

  function recordRatesPayload(payload, timestampMs = Date.now()) {
    if (!payload || !Array.isArray(payload.items) || !payload.league) return 0;
    const bucketHour = Math.floor(timestampMs / 3_600_000) * 3600;
    let written = 0;
    db.exec('BEGIN');
    try {
      for (const item of payload.items) {
        if (!item?.id || !Number.isFinite(item.priceEx) || item.priceEx <= 0) continue;
        insertStmt.run(
          String(payload.league),
          String(item.id),
          String(item.nameKo || item.nameEn || item.id),
          bucketHour,
          Number(item.priceEx),
          item.volumeLevel ? String(item.volumeLevel) : null,
          String(payload.source || 'archive'),
        );
        written += 1;
      }
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
    return written;
  }

  function queryHistory({ league, itemId, days = 30, nowMs = Date.now() }) {
    const cleanDays = Math.max(1, Math.min(365, Number(days) || 30));
    const cutoffHour = Math.floor((nowMs - cleanDays * 86_400_000) / 3_600_000) * 3600;
    const rows = queryStmt.all(String(league), String(itemId), cutoffHour);
    return {
      league: String(league),
      itemId: String(itemId),
      days: cleanDays,
      points: rows,
    };
  }

  function listArchivedItems(league) {
    return listItemsStmt.all(String(league));
  }

  function close() {
    db.close();
  }

  return { recordRatesPayload, queryHistory, listArchivedItems, close };
}

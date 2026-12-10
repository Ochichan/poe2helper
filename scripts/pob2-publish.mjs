import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function withPublishLock(lockPath, fn, options = {}) {
  const timeoutMs = options.timeoutMs ?? 300_000;
  const retryMs = options.retryMs ?? 100;
  const started = Date.now();
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  // Keep the database inode stable. SQLite releases its OS lock even on process death.
  const db = new DatabaseSync(lockPath);
  try {
    while (true) {
      try {
        db.exec('BEGIN IMMEDIATE');
        break;
      } catch (error) {
        if (error.errcode !== 5) throw error; // SQLITE_BUSY
        if (Date.now() - started >= timeoutMs) throw new Error(`timed out waiting for PoB2 publication lock: ${lockPath}`);
        await delay(retryMs);
      }
    }
    return await fn();
  } finally {
    db.close();
  }
}

export function publishFileSet(files, options = {}) {
  if (!files.length) return;
  if (new Set(files.map(({ target }) => path.resolve(target))).size !== files.length) {
    throw new Error('PoB2 publication target list contains duplicates');
  }
  const tx = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const prepareRoot = options.prepareRoot ?? path.dirname(path.dirname(files[0].target));
  fs.mkdirSync(prepareRoot, { recursive: true });
  const preparedDir = fs.mkdtempSync(path.join(prepareRoot, `.pob2-publish-${tx}-`));
  let backupDir;
  const originals = [];
  const published = [];
  let preserveRecovery = false;

  try {
    backupDir = fs.mkdtempSync(path.join(options.tempRoot ?? os.tmpdir(), 'poe2-publish-backup-'));
    for (let i = 0; i < files.length; i++) {
      const { source, target } = files[i];
      if (!fs.statSync(source).isFile()) throw new Error(`PoB2 staged output is not a file: ${source}`);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      if (fs.statSync(path.dirname(target)).dev !== fs.statSync(preparedDir).dev) {
        throw new Error(`PoB2 publication staging and target are on different filesystems: ${target}`);
      }
      const existed = fs.existsSync(target);
      const backup = path.join(backupDir, String(i));
      const prepared = path.join(preparedDir, String(i));
      if (existed) fs.copyFileSync(target, backup);
      fs.copyFileSync(source, prepared);
      originals.push({ target, backup, prepared, existed });
    }

    for (let i = 0; i < files.length; i++) {
      options.beforeReplace?.(i, files[i]);
      // Prepared output is outside the served/final directory but on the target filesystem.
      // rename(2) replaces an existing regular file atomically; never unlink the live target first.
      fs.renameSync(originals[i].prepared, originals[i].target);
      published.push(originals[i]);
    }
  } catch (publishError) {
    const rollbackErrors = [];
    for (const original of published.reverse()) {
      try {
        if (original.existed) {
          const preparedRollback = path.join(preparedDir, `rollback-${path.basename(original.backup)}`);
          fs.copyFileSync(original.backup, preparedRollback);
          fs.renameSync(preparedRollback, original.target);
        } else {
          fs.rmSync(original.target, { force: true });
        }
      } catch (error) {
        rollbackErrors.push(`${original.target}: ${error}`);
      }
    }
    if (rollbackErrors.length) {
      preserveRecovery = true;
      throw new AggregateError(
        [publishError, ...rollbackErrors.map((message) => new Error(message))],
        `PoB2 publication and rollback failed; recovery files preserved in ${backupDir} and ${preparedDir}`,
      );
    }
    throw publishError;
  } finally {
    if (!preserveRecovery) {
      if (backupDir) fs.rmSync(backupDir, { recursive: true, force: true });
      fs.rmSync(preparedDir, { recursive: true, force: true });
    }
  }
}

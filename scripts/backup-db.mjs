// Respaldo y restauración cifrados de la base SQLite de Aula Foco.
//
// Formato binario AFBK1:
//   [magic: 5 bytes "AFBK1"][iv: 12 bytes][authTag: 16 bytes][ciphertext]
// Donde ciphertext = AES-256-GCM(key, iv, aad="AFBK1", [sha256(snapshot): 32 bytes][snapshot SQLite]).
// El snapshot se toma con `VACUUM INTO` (consistente aun con WAL activo).
//
// Uso:
//   node scripts/backup-db.mjs backup <dbPath> <outPath> [keyB64u]
//   node scripts/backup-db.mjs restore <backupPath> <destPath> [keyB64u]
//   node scripts/backup-db.mjs verify <backupPath> [keyB64u]
// Si no se pasa [keyB64u], se lee AF_BACKUP_KEY o AF_ENCRYPTION_KEY del entorno.

import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const MAGIC = Buffer.from('AFBK1', 'ascii');
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const DIGEST_BYTES = 32;
const HEADER_BYTES = MAGIC.length + IV_BYTES + TAG_BYTES;
const B64U_RE = /^[A-Za-z0-9_-]{43}$/;

function parseKey(keyB64u) {
  if (typeof keyB64u !== 'string' || !B64U_RE.test(keyB64u.trim())) {
    throw new Error('La clave de respaldo debe ser exactamente 32 bytes en base64url (43 caracteres)');
  }
  const key = Buffer.from(keyB64u.trim(), 'base64url');
  if (key.length !== KEY_BYTES) {
    throw new Error('La clave de respaldo debe medir exactamente 32 bytes');
  }
  return key;
}

function sqlString(value) {
  return `'${value.replaceAll("'", "''")}'`;
}

function decryptPayload(backupPath, keyB64u) {
  const key = parseKey(keyB64u);
  if (!existsSync(backupPath)) {
    throw new Error(`No existe el archivo de respaldo: ${backupPath}`);
  }
  const data = readFileSync(backupPath);
  if (data.length < HEADER_BYTES + DIGEST_BYTES) {
    throw new Error('Archivo de respaldo truncado o inválido');
  }
  if (!data.subarray(0, MAGIC.length).equals(MAGIC)) {
    throw new Error('Formato de respaldo inválido (magic distinto de AFBK1)');
  }
  const iv = data.subarray(MAGIC.length, MAGIC.length + IV_BYTES);
  const tag = data.subarray(MAGIC.length + IV_BYTES, HEADER_BYTES);
  const ciphertext = data.subarray(HEADER_BYTES);

  const decipher = createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(MAGIC);
  decipher.setAuthTag(tag);

  let plaintext;
  try {
    plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error('No se pudo descifrar el respaldo: clave incorrecta o archivo alterado');
  }

  if (plaintext.length < DIGEST_BYTES) {
    throw new Error('Contenido descifrado inválido');
  }
  const expectedDigest = plaintext.subarray(0, DIGEST_BYTES);
  const sqliteBytes = plaintext.subarray(DIGEST_BYTES);
  const actualDigest = createHash('sha256').update(sqliteBytes).digest();
  if (!timingSafeEqual(expectedDigest, actualDigest)) {
    throw new Error('Integridad SHA-256 inválida en el respaldo');
  }
  return { sqliteBytes, sha256: actualDigest.toString('hex') };
}

function inspectSqlite(filePath) {
  const db = new DatabaseSync(filePath, { readOnly: true });
  try {
    const check = db.prepare('PRAGMA integrity_check').get();
    if (!check || check.integrity_check !== 'ok') {
      throw new Error(`SQLite integrity_check falló: ${JSON.stringify(check)}`);
    }
    const ver = db.prepare('PRAGMA user_version').get();
    return { schemaVersion: ver ? Number(ver.user_version) : 0 };
  } finally {
    db.close();
  }
}

export function createEncryptedBackup(dbPath, outPath, keyB64u) {
  const key = parseKey(keyB64u);
  if (!existsSync(dbPath)) {
    throw new Error(`No existe la base de datos: ${dbPath}`);
  }
  const tmpDir = mkdtempSync(join(tmpdir(), 'af-backup-'));
  const snapshotPath = join(tmpDir, 'snapshot.db');
  try {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      db.exec('PRAGMA busy_timeout = 5000;');
      db.exec(`VACUUM INTO ${sqlString(snapshotPath)}`);
    } finally {
      db.close();
    }
    const sqliteBytes = readFileSync(snapshotPath);
    const digest = createHash('sha256').update(sqliteBytes).digest();
    const plaintext = Buffer.concat([digest, sqliteBytes]);
    const iv = randomBytes(IV_BYTES);

    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(MAGIC);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const tag = cipher.getAuthTag();

    const targetDir = dirname(resolve(outPath));
    if (!existsSync(targetDir)) mkdirSync(targetDir, { recursive: true });
    writeFileSync(outPath, Buffer.concat([MAGIC, iv, tag, ciphertext]), { mode: 0o600 });
    chmodSync(outPath, 0o600);
    return { outPath, bytes: sqliteBytes.length, sha256: digest.toString('hex') };
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

export function verifyEncryptedBackup(backupPath, keyB64u) {
  const { sqliteBytes, sha256 } = decryptPayload(backupPath, keyB64u);
  const tmpDir = mkdtempSync(join(tmpdir(), 'af-verify-'));
  const tmpDb = join(tmpDir, 'verify.db');
  try {
    writeFileSync(tmpDb, sqliteBytes, { mode: 0o600 });
    const { schemaVersion } = inspectSqlite(tmpDb);
    return { ok: true, bytes: sqliteBytes.length, sha256, schemaVersion };
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
}

export function restoreEncryptedBackup(backupPath, destPath, keyB64u) {
  const { sqliteBytes, sha256 } = decryptPayload(backupPath, keyB64u);
  const resolvedDest = resolve(destPath);
  const destDir = dirname(resolvedDest);
  if (!existsSync(destDir)) mkdirSync(destDir, { recursive: true });
  const tempDest = `${resolvedDest}.restore-${process.pid}-${randomBytes(6).toString('hex')}`;
  try {
    writeFileSync(tempDest, sqliteBytes, { mode: 0o600 });
    const { schemaVersion } = inspectSqlite(tempDest);
    // Elimina WAL/SHM previos si existieran para evitar aplicar frames viejos sobre el restore.
    rmSync(`${resolvedDest}-wal`, { force: true });
    rmSync(`${resolvedDest}-shm`, { force: true });
    renameSync(tempDest, resolvedDest);
    chmodSync(resolvedDest, 0o600);
    return { destPath: resolvedDest, bytes: sqliteBytes.length, sha256, schemaVersion };
  } catch (err) {
    rmSync(tempDest, { force: true });
    throw err;
  }
}

function main() {
  const [command, arg1, arg2, arg3] = process.argv.slice(2);
  const envKey = process.env.AF_BACKUP_KEY ?? process.env.AF_ENCRYPTION_KEY;
  try {
    if (command === 'backup' && arg1 && arg2) {
      const result = createEncryptedBackup(arg1, arg2, arg3 ?? envKey);
      console.log(JSON.stringify({ ok: true, action: 'backup', ...result }));
      return;
    }
    if (command === 'restore' && arg1 && arg2) {
      const result = restoreEncryptedBackup(arg1, arg2, arg3 ?? envKey);
      console.log(JSON.stringify({ ok: true, action: 'restore', ...result }));
      return;
    }
    if (command === 'verify' && arg1) {
      const result = verifyEncryptedBackup(arg1, arg2 ?? envKey);
      console.log(JSON.stringify({ action: 'verify', ...result }));
      return;
    }
    console.error(
      'Uso:\n' +
        '  node scripts/backup-db.mjs backup <dbPath> <outPath> [keyB64u]\n' +
        '  node scripts/backup-db.mjs restore <backupPath> <destPath> [keyB64u]\n' +
        '  node scripts/backup-db.mjs verify <backupPath> [keyB64u]',
    );
    process.exit(1);
  } catch (err) {
    console.error(`[backup-db] Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}

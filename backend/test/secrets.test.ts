import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { loadSecrets, open, seal, SecretsError } from '../src/crypto/secrets.ts';
import { PSEUDONYM_RE, studentPseudonym } from '../src/crypto/pseudonym.ts';
import { testSecrets } from './helpers.ts';

const key = () => randomBytes(32).toString('base64url');

test('sin AF_ENCRYPTION_KEY o AF_PEPPER_KEY no hay secretos fuera de desarrollo', () => {
  assert.throws(() => loadSecrets({}, { dev: false }), SecretsError);
  assert.throws(() => loadSecrets({ AF_ENCRYPTION_KEY: key() }, { dev: false }), /AF_PEPPER_KEY/);
  assert.throws(() => loadSecrets({ AF_PEPPER_KEY: key() }, { dev: false }), /AF_ENCRYPTION_KEY/);
});

test('las claves deben medir 32 bytes y ser distintas', () => {
  assert.throws(() => loadSecrets({ AF_ENCRYPTION_KEY: 'corta', AF_PEPPER_KEY: key() }, { dev: false }), /32 bytes/);
  const same = key();
  assert.throws(() => loadSecrets({ AF_ENCRYPTION_KEY: same, AF_PEPPER_KEY: same }, { dev: false }), /distintas/);
  assert.equal(loadSecrets({ AF_ENCRYPTION_KEY: key(), AF_PEPPER_KEY: key() }, { dev: false }).dev, false);
});

test('en desarrollo arranca sin claves, pero si se da una se exigen las dos', () => {
  assert.equal(loadSecrets({}, { dev: true }).dev, true);
  assert.throws(() => loadSecrets({ AF_ENCRYPTION_KEY: key() }, { dev: true }), /AF_PEPPER_KEY/);
});

test('el servidor no arranca sin secretos', () => {
  const index = fileURLToPath(new URL('../src/index.ts', import.meta.url));
  const env = { ...process.env, PORT: '0', DB_PATH: ':memory:' };
  delete env.AF_ENCRYPTION_KEY;
  delete env.AF_PEPPER_KEY;
  const result = spawnSync(process.execPath, [index], { env, encoding: 'utf8', timeout: 20_000 });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /No arranca: Falta AF_ENCRYPTION_KEY/);
});

test('seal/open: ida y vuelta, ligado al aad y a la clave', () => {
  const secrets = testSecrets();
  const sealed = seal(secrets, '{"d":"secreto"}', 'school-key:esc-1');
  assert.ok(!sealed.includes('secreto'));
  assert.equal(open(secrets, sealed, 'school-key:esc-1'), '{"d":"secreto"}');
  assert.throws(() => open(secrets, sealed, 'school-key:esc-2'), SecretsError);
  assert.throws(() => open(testSecrets(), sealed, 'school-key:esc-1'), SecretsError);
  const tampered = sealed.slice(0, -2) + (sealed.endsWith('A') ? 'BB' : 'AA');
  assert.throws(() => open(secrets, tampered, 'school-key:esc-1'), SecretsError);
});

test('seudónimo: estable, por escuela, y depende del pepper', () => {
  const secrets = testSecrets();
  const a = studentPseudonym(secrets, 'esc-1', 'legajo 1234');
  assert.match(a, PSEUDONYM_RE);
  assert.equal(studentPseudonym(secrets, 'esc-1', 'legajo 1234'), a);
  assert.notEqual(studentPseudonym(secrets, 'esc-2', 'legajo 1234'), a);
  assert.notEqual(studentPseudonym(testSecrets(), 'esc-1', 'legajo 1234'), a);
  assert.ok(!a.includes('1234'));
});

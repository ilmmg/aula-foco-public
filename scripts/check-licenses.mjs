// Verifica la licencia de Aula Foco y la de cada dependencia instalada por npm.
// Uso (desde la raíz): npm run licenses
//
// Falla si:
//   - LICENSE no es Apache 2.0, o algún package.json / package-lock.json propio no declara Apache-2.0;
//   - una dependencia (directa o transitiva, de producción o desarrollo) no tiene una licencia de ALLOWED.
// Una expresión SPDX con OR se acepta si alguna alternativa está permitida; con AND, si lo están todas.
// Sin dependencias: lee los package-lock.json, así que no hace falta `npm install`.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const PACKAGES = ['core', 'backend', 'web', 'android'];

// Licencias compatibles con distribuir Aula Foco bajo Apache-2.0.
const ALLOWED = new Map([
  ['MIT', 'permisiva'],
  ['ISC', 'permisiva'],
  ['Apache-2.0', 'permisiva'],
  ['BSD', 'permisiva (BSD sin versión)'],
  ['BSD-2-Clause', 'permisiva'],
  ['BSD-3-Clause', 'permisiva'],
  ['0BSD', 'permisiva'],
  ['BlueOak-1.0.0', 'permisiva'],
  ['Unlicense', 'dominio público'],
  ['CC0-1.0', 'dominio público'],
  ['Python-2.0', 'permisiva (argparse)'],
  ['CC-BY-4.0', 'datos con atribución (caniuse-lite)'],
  // Copyleft débil por archivo: se puede usar sin modificar. Si se modifica un archivo MPL, ese
  // archivo debe publicarse bajo MPL. Hoy solo la usa lightningcss, una herramienta de build.
  ['MPL-2.0', 'copyleft débil por archivo'],
]);

// Paquetes cuyo package.json no declara licencia, verificados a mano contra su archivo LICENSE.
// La clave incluye la versión: al actualizar el paquete hay que volver a verificarlo.
const VERIFIED = new Map([
  ['@segment/loosely-validate-event@2.0.0', 'MIT'],
  ['qrcode-terminal@0.11.0', 'Apache-2.0'],
  ['requireg@0.2.2', 'MIT'],
]);

const errors = [];

function allowed(expr) {
  const clean = expr.replace(/[()]/g, ' ').trim();
  return clean.split(/\s+OR\s+/).some((alt) => alt.split(/\s+AND\s+/).every((id) => ALLOWED.has(id.trim())));
}

function readJson(path) {
  return JSON.parse(readFileSync(join(root, path), 'utf8'));
}

// 1. La licencia propia.
const license = existsSync(join(root, 'LICENSE')) ? readFileSync(join(root, 'LICENSE'), 'utf8') : '';
if (!/^\s*Apache License\s+Version 2\.0, January 2004/.test(license)) {
  errors.push('LICENSE no existe o no es el texto de Apache License 2.0');
}
for (const path of ['package.json', ...PACKAGES.map((p) => `${p}/package.json`)]) {
  const got = readJson(path).license;
  if (got !== 'Apache-2.0') errors.push(`${path}: "license" es ${JSON.stringify(got)}, se esperaba "Apache-2.0"`);
}

// 2. Las dependencias.
let total = 0;
const counts = new Map();
for (const pkg of PACKAGES) {
  const lock = readJson(`${pkg}/package-lock.json`);
  for (const [key, meta] of Object.entries(lock.packages)) {
    if (key === '') {
      if (meta.license !== 'Apache-2.0') errors.push(`${pkg}/package-lock.json: el paquete raíz no declara Apache-2.0`);
      continue;
    }
    if (meta.link) continue;
    total++;
    const name = meta.name ?? key.slice(key.lastIndexOf('node_modules/') + 'node_modules/'.length);
    const id = `${name}@${meta.version}`;
    let expr = typeof meta.license === 'string' ? meta.license : VERIFIED.get(id);
    if (expr === undefined) {
      errors.push(`${pkg}: ${id} no declara licencia. Verificarla a mano y agregarla a VERIFIED.`);
      continue;
    }
    counts.set(expr, (counts.get(expr) ?? 0) + 1);
    if (!allowed(expr)) {
      errors.push(`${pkg}: ${id} usa "${expr}"${meta.dev ? ' (dev)' : ''}, que no está en la lista permitida`);
    }
  }
}

const summary = [...counts].sort((a, b) => b[1] - a[1]).map(([l, n]) => `${l} ${n}`).join(' · ');
console.log(`${total} dependencias revisadas: ${summary}`);
if (errors.length > 0) {
  console.error(`\n${errors.length} problema(s) de licencias:`);
  for (const e of errors) console.error(`  - ${e}`);
  console.error('\nVer THIRD_PARTY_NOTICES.md y la regla de licencias en docs/plan-implementacion.md §3.');
  process.exit(1);
}
console.log('Licencias OK: Aula Foco es Apache-2.0 y todas las dependencias son compatibles.');

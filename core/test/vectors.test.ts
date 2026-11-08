// Verifica que los vectores de conformidad guardados en el repositorio sigan siendo válidos para la
// implementación de referencia. Swift y Kotlin deben pasar exactamente los mismos vectores.

import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { replayVector, type Vector } from './helpers.ts';
import { SCENARIOS } from './scenarios.ts';

const file = new URL('../vectors/conformance.json', import.meta.url);

test('vectores de conformidad guardados', (t) => {
  if (!existsSync(file)) {
    t.skip('falta vectors/conformance.json: generarlo con "npm run vectors"');
    return;
  }
  const doc = JSON.parse(readFileSync(file, 'utf8')) as { format: string; version: number; vectors: Vector[] };
  assert.equal(doc.format, 'aula-foco-conformance');
  assert.equal(doc.version, 1);
  assert.deepEqual(
    doc.vectors.map((v) => v.name).sort(),
    SCENARIOS.map((s) => s.name).sort(),
    'los vectores guardados no coinciden con los escenarios: regenerar con "npm run vectors"',
  );
  for (const vector of doc.vectors) {
    assert.deepEqual(replayVector(vector), [], vector.name);
  }
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { replayVector } from './helpers.ts';
import { SCENARIOS } from './scenarios.ts';

for (const def of SCENARIOS) {
  test(`escenario ${def.name}`, () => {
    const scenario = def.build();
    assert.equal(scenario.name, def.name);
    // La grabación debe reproducirse idéntica desde cero: detecta estado oculto o mutaciones.
    assert.deepEqual(replayVector(scenario.toVector()), []);
  });
}

test('los nombres de escenario son únicos', () => {
  const names = SCENARIOS.map((s) => s.name);
  assert.equal(new Set(names).size, names.length);
});

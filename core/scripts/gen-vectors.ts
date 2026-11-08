// Genera vectors/conformance.json a partir de los escenarios de prueba.
// Cada escenario verifica sus resultados esperados (escritos a mano) mientras se graba.
// Uso: npm run vectors

import { writeFileSync } from 'node:fs';
import { DEFAULT_POLICY } from '../src/policy.ts';
import { replayVector } from '../test/helpers.ts';
import { SCENARIOS } from '../test/scenarios.ts';

const vectors = SCENARIOS.map((def) => {
  const vector = def.build().toVector();
  const failures = replayVector(vector);
  if (failures.length > 0) throw new Error(`el vector ${vector.name} no se reproduce:\n${failures.join('\n')}`);
  return vector;
});

const doc = {
  format: 'aula-foco-conformance',
  version: 1,
  description:
    'Vectores de conformidad del núcleo de Aula Foco. Para cada vector: crear el estado con createDeviceState(enrollment, policy) ' +
    'y ejecutar los pasos en orden. "expect" de ingest compara {ok, effect|error}; el de decide compara solo las claves presentes ' +
    '(quality, wallTrusted y wallTampered corresponden a decision.clock); el de plan compara la lista completa.',
  defaultPolicy: DEFAULT_POLICY,
  vectors,
};

const out = new URL('../vectors/conformance.json', import.meta.url);
writeFileSync(out, `${JSON.stringify(doc, null, 2)}\n`, 'utf8');
const steps = vectors.reduce((n, v) => n + v.steps.length, 0);
console.log(`${vectors.length} vectores, ${steps} pasos → ${out.pathname}`);

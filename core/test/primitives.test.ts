import assert from 'node:assert/strict';
import { createPublicKey, generateKeyPairSync } from 'node:crypto';
import { describe, test } from 'node:test';
import { b64uDecode, b64uEncode } from '../src/base64url.ts';
import { canonicalize, parseCanonicalJson } from '../src/canonical-json.ts';
import { clip, containing, intersect, intersectAll, normalize, unionAll } from '../src/intervals.ts';
import { jwkThumbprint, parsePublicJwk } from '../src/jwk.ts';
import { parseJws, signJws, verifySignature } from '../src/jws.ts';
import { DEFAULT_POLICY, resolvePolicy } from '../src/policy.ts';
import { newKey } from './helpers.ts';

const bytes = (s: string) => new TextEncoder().encode(s);

describe('base64url', () => {
  test('ida y vuelta', () => {
    const data = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    assert.deepEqual(b64uDecode(b64uEncode(data)), data);
  });
  test('rechaza relleno, alfabeto estándar y bits sobrantes', () => {
    assert.equal(b64uDecode('AA=='), null);
    assert.equal(b64uDecode('a+b/'), null);
    assert.equal(b64uDecode('AB'), null); // mismo byte que "AA" con bits sobrantes ≠ 0
    assert.notEqual(b64uDecode('AA'), null);
    assert.equal(b64uDecode('A'), null);
  });
});

describe('JSON canónico', () => {
  test('ordena claves y no deja espacios', () => {
    assert.equal(canonicalize({ b: 1, a: [true, null, 'x'], c: { z: 0, y: -5 } }), '{"a":[true,null,"x"],"b":1,"c":{"y":-5,"z":0}}');
  });
  test('solo enteros seguros', () => {
    assert.throws(() => canonicalize(1.5));
    assert.throws(() => canonicalize(2 ** 53));
    assert.equal(canonicalize(-0), '0');
  });
  test('rechaza bytes que no estén ya en forma canónica', () => {
    assert.deepEqual(parseCanonicalJson(bytes('{"a":1,"b":2}')), { a: 1, b: 2 });
    for (const bad of ['{"b":2,"a":1}', '{ "a":1}', '{"a":1,"a":1}', '{"a":1.0}', '{"a":1e3}', '{"a":9007199254740993}', '﻿{"a":1}']) {
      assert.equal(parseCanonicalJson(bytes(bad)), null, bad);
    }
    assert.equal(parseCanonicalJson(new Uint8Array([0x7b, 0xff, 0x7d])), null); // UTF-8 inválido
  });
  test('escapes como JSON.stringify (los puertos nativos deben coincidir)', () => {
    assert.equal(canonicalize('a"b\\c\n\u0001é€'), '"a\\"b\\\\c\\n\\u0001é€"');
  });
});

describe('claves JWK', () => {
  test('acepta P-256 público y calcula una huella de 43 caracteres', () => {
    const { jwk, kid } = newKey();
    assert.deepEqual(parsePublicJwk(jwk), jwk);
    assert.match(kid, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(jwkThumbprint(jwk), kid);
  });
  test('rechaza claves privadas, otras curvas y puntos fuera de la curva', () => {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const priv = privateKey.export({ format: 'jwk' });
    assert.equal(parsePublicJwk(priv), null);
    const p384 = generateKeyPairSync('ec', { namedCurve: 'P-384' }).publicKey.export({ format: 'jwk' });
    assert.equal(parsePublicJwk(p384), null);
    const { jwk } = newKey();
    const y = b64uDecode(jwk.y) as Uint8Array;
    const tweaked = new Uint8Array(y);
    tweaked[31] = (tweaked[31] as number) ^ 1;
    assert.equal(parsePublicJwk({ ...jwk, y: b64uEncode(tweaked) }), null);
    assert.equal(parsePublicJwk({ ...jwk, x: 'AA' }), null);
  });
});

describe('JWS ES256', () => {
  test('firma y verifica; otra clave o un bit cambiado fallan', () => {
    const k = newKey();
    const other = newKey();
    const token = signJws('af-time+jws', k.kid, { v: 1, t: 123 }, k.priv);
    const parsed = parseJws(token, 10_000);
    assert.ok(parsed.ok);
    if (!parsed.ok) return;
    assert.equal(parsed.value.typ, 'af-time+jws');
    assert.equal(parsed.value.kid, k.kid);
    const keyOf = (jwk: typeof k.jwk) => createPublicKey({ key: { ...jwk }, format: 'jwk' });
    assert.equal(verifySignature(parsed.value, keyOf(k.jwk)), true);
    assert.equal(verifySignature(parsed.value, keyOf(other.jwk)), false);
    const sig = new Uint8Array(parsed.value.signature);
    sig[10] = (sig[10] as number) ^ 0x40;
    assert.equal(verifySignature({ ...parsed.value, signature: sig }, keyOf(k.jwk)), false);
  });
  test('cabeceras no permitidas', () => {
    assert.deepEqual(parseJws(42, 100), { ok: false, error: 'MALFORMED', detail: 'el token no es texto' });
    const r = parseJws('a.b', 100);
    assert.equal(r.ok, false);
  });
});

describe('intervalos', () => {
  test('normaliza, une, intersecta y busca', () => {
    assert.deepEqual(normalize([[5, 7], [1, 3], [2, 4], [7, 8], [9, 9]]), [[1, 4], [5, 8]]);
    assert.deepEqual(unionAll([[[1, 2]], [[2, 3]], [[10, 11]]]), [[1, 3], [10, 11]]);
    assert.deepEqual(intersect([[0, 10], [20, 30]], [[5, 25]]), [[5, 10], [20, 25]]);
    assert.deepEqual(intersectAll([[[0, 10]], [[2, 12]], [[4, 8]]]), [[4, 8]]);
    assert.deepEqual(intersectAll([]), []);
    assert.deepEqual(containing([[0, 10]], 10), null);
    assert.deepEqual(containing([[0, 10]], 0), [0, 10]);
    assert.deepEqual(clip([[0, 10], [20, 30]], 5, 22), [[5, 10], [20, 22]]);
  });
});

describe('política', () => {
  test('valores por defecto válidos y rechazo de valores fuera de rango', () => {
    assert.deepEqual(resolvePolicy(), DEFAULT_POLICY);
    assert.equal(resolvePolicy({ maxSessionMs: 1000 }).maxSessionMs, 1000);
    assert.throws(() => resolvePolicy({ clockDriftPpm: -1 }));
    assert.throws(() => resolvePolicy({ maxSessionMs: 1.5 }));
    assert.throws(() => resolvePolicy({ inventada: 1 } as never));
    assert.throws(() => resolvePolicy({ trustWallAfterReboot: 'si' } as never));
  });
});

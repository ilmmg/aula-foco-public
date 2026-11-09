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
const LONE_SURROGATE = String.fromCharCode(0xd800);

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
    assert.equal(
      canonicalize({ b: 1, a: [true, null, 'x'], c: { z: 0, y: -5 } }),
      '{"a":[true,null,"x"],"b":1,"c":{"y":-5,"z":0}}',
    );
  });

  test('solo enteros seguros y cadenas en ASCII imprimible sin comillas ni barra invertida', () => {
    assert.throws(() => canonicalize(1.5));
    assert.throws(() => canonicalize(2 ** 53));
    assert.equal(canonicalize(-0), '0');
    const unsafe = ['é', 'a"b', 'a\\b', 'a\nb', String.fromCharCode(0), String.fromCharCode(0x7f), LONE_SURROGATE];
    for (const value of unsafe) assert.throws(() => canonicalize(value), JSON.stringify(value));
    assert.equal(canonicalize(' !#~'), '" !#~"');
  });

  test('profundidad máxima 8', () => {
    assert.equal(canonicalize([[[[[[[[1]]]]]]]]), '[[[[[[[[1]]]]]]]]');
    assert.throws(() => canonicalize([[[[[[[[[1]]]]]]]]]));
  });

  test('acepta solo bytes que ya estén en forma canónica (resultado explícito, también para null)', () => {
    assert.deepEqual(parseCanonicalJson(bytes('{"a":1,"b":2}')), { ok: true, value: { a: 1, b: 2 } });
    assert.deepEqual(parseCanonicalJson(bytes('null')), { ok: true, value: null });
    const bad = [
      '{"b":2,"a":1}',
      '{ "a":1}',
      '{"a":1,"a":1}',
      '{"a":1.0}',
      '{"a":1e3}',
      '{"a":9007199254740993}',
      `${String.fromCharCode(0xfeff)}{"a":1}`,
      '{"a":"é"}',
      '{"a":"\\n"}',
      '{"a":"\\ud800"}',
      '[[[[[[[[[1]]]]]]]]]',
      '['.repeat(100_000),
    ];
    for (const text of bad) assert.deepEqual(parseCanonicalJson(bytes(text)), { ok: false }, text.slice(0, 30));
    assert.deepEqual(parseCanonicalJson(new Uint8Array([0x7b, 0xff, 0x7d])), { ok: false }); // UTF-8 inválido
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
    assert.equal(parsePublicJwk(privateKey.export({ format: 'jwk' })), null);
    const p384 = generateKeyPairSync('ec', { namedCurve: 'P-384' }).publicKey.export({ format: 'jwk' });
    assert.equal(parsePublicJwk(p384), null);
    const { jwk } = newKey();
    const y = new Uint8Array(b64uDecode(jwk.y) as Uint8Array);
    y[31] = (y[31] as number) ^ 1;
    assert.equal(parsePublicJwk({ ...jwk, y: b64uEncode(y) }), null);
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

  test('nunca lanza: tokens raros devuelven error', () => {
    assert.deepEqual(parseJws(42, 100), { ok: false, error: 'MALFORMED', detail: 'el token no es texto' });
    assert.equal(parseJws('a.b', 100).ok, false);
    const enc = (x: string) => b64uEncode(new TextEncoder().encode(x));
    const zeros = b64uEncode(new Uint8Array(64));
    const weird = [
      `${enc('{"alg":{"toString":1},"kid":"x","typ":"y"}')}.${enc('{}')}.${zeros}`,
      `${enc(`{"alg":"ES256","kid":"${'a'.repeat(43)}","typ":{"toString":1}}`)}.${enc('{}')}.${zeros}`,
      `${enc('{"alg":[{"toString":1}],"kid":"x","typ":"y"}')}.${enc('{}')}.AA`,
      `${'a'.repeat(10)}é.b.c`,
    ];
    for (const token of weird) assert.equal(parseJws(token, 10_000).ok, false, token.slice(0, 20));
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
    assert.equal(DEFAULT_POLICY.trustWallAfterReboot, false);
    assert.equal(resolvePolicy({ maxSessionMs: 1000 }).maxSessionMs, 1000);
    assert.throws(() => resolvePolicy({ clockDriftPpm: -1 }));
    assert.throws(() => resolvePolicy({ maxSessionMs: 1.5 }));
    assert.throws(() => resolvePolicy({ inventada: 1 } as never));
    assert.throws(() => resolvePolicy({ trustWallAfterReboot: 'si' } as never));
  });
});

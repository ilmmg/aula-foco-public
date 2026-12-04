// Prueba de mutantes de los vectores de conformidad. Aplica, uno por vez, errores plausibles de un
// porte (Swift/Kotlin) a una copia de src/ y verifica que reproducir vectors/conformance.json los
// detecte. Si un mutante sobrevive, los vectores no alcanzan para certificar un porte: hay que
// agregar un escenario que lo distinga.
// Uso: npm run mutants

import { spawn } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

interface Mutant {
  readonly name: string;
  readonly file: string;
  readonly from: string;
  readonly to: string;
}

const M = (name: string, file: string, from: string, to: string): Mutant => ({ name, file, from, to });

const MUTANTS: readonly Mutant[] = [
  // reloj
  M('deriva siempre 0', 'clock.ts', 'return q * ppm + Math.floor((r * ppm + 999_999) / 1_000_000);', 'return 0;'),
  M('deriva truncada en vez de redondeada hacia arriba', 'clock.ts', 'Math.floor((r * ppm + 999_999) / 1_000_000)', 'Math.floor((r * ppm) / 1_000_000)'),
  M('deriva con signo equivocado en lo', 'clock.ts', 'return anchor.t + elapsed - driftAllowance(elapsed, ppm);', 'return anchor.t + elapsed + driftAllowance(elapsed, ppm);'),
  M('lectura vieja tratada como reinicio', 'clock.ts', "return last.mono - env.monoMs <= policy.staleEnvToleranceMs ? 'stale' : 'reboot';", "return 'reboot';"),
  M('bootId nuevo sin reinicio tratado como reinicio', 'clock.ts', "return env.monoMs >= last.mono ? 'ambiguous' : 'reboot';", "return 'reboot';"),
  M('sin tope de uptime acreditado tras reiniciar', 'clock.ts', 'anchorMono = Math.max(0, mono - policy.maxBootCreditMs);', 'anchorMono = 0;'),
  M('no detecta reloj atrasado al arrancar', 'clock.ts', 'tampered = wall - mono < last.wall - policy.wallToleranceMs;', 'tampered = false;'),
  M('no detecta saltos del reloj', 'clock.ts', 'if (Math.abs(skew) > jumpAllowance(Math.max(0, mono - wallRef.mono), policy)) {', 'if (false) {'),
  M('tolerancia de salto sin tope', 'clock.ts', 'Math.min(driftAllowance(elapsedMs, policy.clockDriftPpm), policy.wallJumpToleranceMs)', 'driftAllowance(elapsedMs, policy.clockDriftPpm)'),
  M('confía en el reloj tras reiniciar', 'clock.ts', '(clock.wallVerifiedBootId === env.bootId || policy.trustWallAfterReboot)', 'true'),
  M('no recorta el reloj a hi', 'clock.ts', 'Math.min(Math.max(wall, lo), hi ?? MAX_INSTANT_MS)', 'Math.max(wall, lo)'),
  M('no exige hora automática', 'clock.ts', 'env.autoTime === true &&', 'env.autoTime !== false &&'),
  M('acepta sincronización que contradice lo', 'clock.ts', 'if (currentLo !== null && upper < currentLo) {', 'if (false) {'),
  M('verifica el reloj con todo el rtt', 'clock.ts', 'payload.t + Math.floor(rtt / 2) + policy.wallToleranceMs', 'payload.t + rtt + policy.wallToleranceMs'),
  M('ignora maxSyncRttMs', 'clock.ts', 'if (measured >= 0 && measured <= policy.maxSyncRttMs) rtt = measured;', 'if (measured >= 0) rtt = measured;'),
  M('cota inferior puede bajar', 'clock.ts', 'payload.t > currentLo ||', 'payload.t !== currentLo ||'),
  M('no descarta hi contradicha', 'clock.ts', 'if (currentHi !== null && payload.t > currentHi) hi = null;', ''),
  // tutores
  M('ignora revocaciones', 'authorization.ts', "if (statements.some((s) => s?.kind === 'revoke')) return { ok: false, reason: 'REVOKED_BY_GUARDIAN' };", ''),
  M('no busca declaraciones por clave', 'authorization.ts', 'if (!own && statement.kid !== guardian.kid) continue;', 'if (!own) continue;'),
  M('autorización de clave rotada cuenta', 'authorization.ts', 'return chosen.kid === guardian.kid ? chosen : null;', 'return chosen;'),
  M('empate no favorece la revocación', 'authorization.ts', "(a.seq === b.seq && a.kind === 'revoke' && b.kind === 'grant') ||", ''),
  M('política all como any', 'authorization.ts', "if (roster.grantPolicy === 'all') {", 'if (false) {'),
  M('suspendidos cuentan', 'authorization.ts', "roster.guardians.filter((g) => g.status === 'active')", 'roster.guardians.filter(() => true)'),
  M('ignora alcance por aula', 'authorization.ts', 'if (s.classroomIds !== null && !s.classroomIds.includes(classroomId)) return null;', ''),
  M('sin REVOCATION_HELD', 'engine.ts', "if (existing.kind === 'revoke' && existing.kid !== jws.kid) {", 'if (false) {'),
  M('sin tope de salto de seq', 'engine.ts', 'if (statement.seq > (existing?.seq ?? 0) + MAX_SEQ_STEP) {', 'if (false) {'),
  M('acepta seq viejo', 'engine.ts', 'if (statement.seq < existing.seq) return reject', 'if (false) return reject'),
  M('no poda declaraciones de tutores dados de baja', 'engine.ts', 'if (gids.includes(gid) || kids.includes(statement.kid)) statements[gid] = statement;', 'statements[gid] = statement;'),
  M('gid no se compara con la clave', 'engine.ts', "if (payload.gid !== guardian.gid) return reject(state, type, 'UNKNOWN_SIGNER'", "if (false) return reject(state, type, 'UNKNOWN_SIGNER'"),
  M('declaración de otro alumno aceptada', 'engine.ts', 'if (payload.schoolId !== state.enrollment.schoolId || payload.studentId !== state.enrollment.studentId) {', 'if (false) {'),
  M('sin tope de vigencia', 'engine.ts', 'if (grant.validUntil - grant.validFrom > policy.maxGrantValidityMs) {', 'if (false) {'),
  M('sin tope de ventanas', 'engine.ts', "if (grant.windows.length > policy.maxWindowsPerGrant) return reject(state, type, 'POLICY_LIMIT'", "if (false) return reject(state, type, 'POLICY_LIMIT'"),
  M('sin tope de largo de ventana', 'engine.ts', 'if (grant.windows.some(([s, e]) => e - s > policy.maxWindowMs)) {', 'if (false) {'),
  // padrones
  M('padrón de tutores de otro alumno aceptado', 'engine.ts', 'if (roster.schoolId !== enrollment.schoolId || roster.studentId !== enrollment.studentId) {', 'if (false) {'),
  M('padrón de aula de otra escuela aceptado', 'engine.ts', "if (roster.schoolId !== enrollment.schoolId) return reject(state, type, 'WRONG_SCOPE', 'el aula es de otra escuela');", ''),
  M('rollback de padrón de tutores', 'engine.ts', 'if (current !== null && roster.version < current.version) {', 'if (false) {'),
  M('rollback de padrón de aula', 'engine.ts', 'if (current !== undefined && roster.version < current.version) {', 'if (false) {'),
  M('guarda aulas ajenas', 'engine.ts', "if (!member && current === undefined) return accept(state, type, 'no-op');", ''),
  M('no termina sesiones al cambiar el aula', 'engine.ts', '.filter((s) => s.classroomId === roster.classroomId && (!member || !teacherIds.includes(s.tid)))', '.filter(() => false)'),
  // órdenes y sesiones
  M('docente puede usar otro tid', 'engine.ts', 'if (teacher === undefined || teacher.tid !== cmd.tid) {', 'if (teacher === undefined) {'),
  M('orden de otra escuela aceptada', 'engine.ts', "if (cmd.schoolId !== state.enrollment.schoolId) return reject(state, type, 'WRONG_SCOPE', 'la orden es de otra escuela');", ''),
  M('registro de finalizadas sin aula', 'engine.ts', 'state.ended.some((e) => e.classroomId === classroomId && e.sessionId === sessionId)', 'state.ended.some((e) => e.sessionId === sessionId)'),
  M('finalizadas se recuerdan solo hasta exp', 'engine.ts', 'keepUntil: keepUntilFrom(now, state.policy, s.exp),', 'keepUntil: s.exp,'),
  M('poda sin priorizar anticipadas', 'engine.ts', 'if (ka !== kb) return ka - kb;', ''),
  M('no fija keepUntil pendientes', 'engine.ts', '.map((e) => (e.keepUntil === null ? { ...e, keepUntil: keepUntilFrom(now, next.policy) } : e))', '.map((e) => e)'),
  M('desbloqueo anticipado no se recuerda', 'engine.ts', "return accept(trimEnded({ ...state, ended: [...state.ended, tombstone] }), type, 'no-op');", "return accept(state, type, 'no-op');"),
  M('acepta bloqueo de sesión terminada', 'engine.ts', "if (ended) return reject(state, type, 'SESSION_ENDED'", "if (false) return reject(state, type, 'SESSION_ENDED'"),
  M('acepta bloqueo sin hora', 'engine.ts', "if (now === null) return reject(state, type, 'NO_TRUSTED_TIME'", "if (false) return reject(state, type, 'NO_TRUSTED_TIME'"),
  M('sin tope de sesión', 'engine.ts', "if (cmd.exp - start > policy.maxSessionMs) return reject", 'if (false) return reject'),
  M('sin tope de anticipación', 'engine.ts', 'if (cmd.nbf !== undefined && cmd.nbf - cmd.iat > policy.maxPlanAheadMs) {', 'if (false) {'),
  M('iat futuro contra la cota inferior', 'engine.ts', 'const upper = reading.hi ?? (reading.wallTrusted ? now : null);', 'const upper = now;'),
  M('sin control de iat futuro', 'engine.ts', 'if (upper !== null && cmd.iat > upper + policy.maxClockSkewMs) {', 'if (false) {'),
  M('acepta órdenes vencidas', 'engine.ts', "if (cmd.exp <= now) return reject(state, type, 'EXPIRED'", "if (false) return reject(state, type, 'EXPIRED'"),
  M('otro docente extiende la sesión', 'engine.ts', "if (active.tid !== cmd.tid) return reject(state, type, 'WRONG_SCOPE'", "if (false) return reject(state, type, 'WRONG_SCOPE'"),
  M('extensión con iat igual', 'engine.ts', "if (cmd.iat <= active.iat) return accept(state, type, 'no-op');", "if (cmd.iat < active.iat) return accept(state, type, 'no-op');"),
  M('sin tope de sesiones guardadas', 'engine.ts', 'if (Object.keys(state.sessions).length >= policy.maxActiveSessions) {', 'if (false) {'),
  // decisión y plan
  M('sesión empieza antes de su iat', 'engine.ts', 'const start = session.nbf ?? session.iat;\n    if (now < start) {', 'const start = session.nbf ?? session.iat;\n    if (session.nbf !== null && now < start) {'),
  M('lockedUntil = máximo de sesiones activas', 'engine.ts', 'const lockedUntil = locked && current !== null ? current[1] : null;', 'const lockedUntil = locked ? Math.max(...locks.map((l) => l.until)) : null;'),
  M('no recorta el fin a la ventana', 'engine.ts', 'until: Math.min(session.exp, interval[1])', 'until: session.exp'),
  M('nextChangeAt sin próxima ventana', 'engine.ts', 'const nextStart = merged.find(([s]) => s > now)?.[0] ?? null;', 'const nextStart = null;'),
  M('plan ignora ventanas del tutor', 'engine.ts', 'clip(sessionSegments(session, authorization.intervals, now), now, now + horizonMs)', 'clip([[Math.max(now, session.nbf ?? session.iat), session.exp]], now, now + horizonMs)'),
  M('prioridad de motivos alterada', 'engine.ts', "  'OUTSIDE_AUTHORIZED_WINDOW',\n  'SESSION_PENDING',", "  'SESSION_PENDING',\n  'OUTSIDE_AUTHORIZED_WINDOW',"),
  // formato
  M('acepta cualquier alg', 'jws.ts', "if (header.alg !== 'ES256')", "if (header.alg === 'none')"),
  M('acepta claves extra en la cabecera', 'jws.ts', "if (headerKeys !== 'alg,kid,typ') {", 'if (false) {'),
  M('no exige 64 bytes de firma', 'jws.ts', 'if (signature.length !== 64)', 'if (false)'),
  M('largo antes que alfabeto', 'jws.ts', 'if (!TOKEN_CHARS.test(token))', 'if (false)'),
  M('kid sin validar', 'jws.ts', "if (typeof kid !== 'string' || !KID_RE.test(kid)) return", "if (typeof kid !== 'string') return"),
  M('JSON no canónico aceptado', 'canonical-json.ts', 'return canonical === text ? { ok: true, value: parsed } : { ok: false };', 'return { ok: true, value: parsed };'),
  M('cadenas no ASCII aceptadas', 'canonical-json.ts', "if (!SAFE_STRING.test(value)) throw new TypeError('cadena fuera del ASCII imprimible permitido');", ''),
  M('base64url no canónico aceptado', 'base64url.ts', "if (buf.toString('base64url') !== text) return null;", ''),
  M('punto fuera de la curva aceptado', 'jwk.ts', 'return publicKeyObject(jwk) === null ? null : jwk;', 'return jwk;'),
  M('ventanas contiguas aceptadas', 'schema.ts', 'if (start <= previousEnd)', 'if (start < previousEnd)'),
  M('aulas repetidas aceptadas', 'schema.ts', "if (new Set(out).size !== out.length) fail(`${where}: IDs repetidos`);", ''),
  M('nbf anterior a iat aceptado', 'schema.ts', "if (nbf !== undefined && nbf < iat) fail('orden: nbf no puede ser anterior a iat');", ''),
];

const root = fileURLToPath(new URL('..', import.meta.url));
const vectorsPath = join(root, 'vectors', 'conformance.json');
const RUNNER = `import { readFileSync } from 'node:fs';
import { replayVector } from './test/helpers.ts';
const doc = JSON.parse(readFileSync(new URL('./vectors/conformance.json', import.meta.url), 'utf8'));
for (const v of doc.vectors) {
  if (replayVector(v).length > 0) process.exit(1);
}
process.exit(0);
`;

function prepare(mutant: Mutant | null): string {
  const dir = mkdtempSync(join(tmpdir(), 'aulafoco-mutante-'));
  cpSync(join(root, 'src'), join(dir, 'src'), { recursive: true });
  cpSync(join(root, 'test', 'helpers.ts'), join(dir, 'test', 'helpers.ts'));
  cpSync(vectorsPath, join(dir, 'vectors', 'conformance.json'));
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
  writeFileSync(join(dir, 'run.ts'), RUNNER);
  if (mutant !== null) {
    const file = join(dir, 'src', mutant.file);
    // Con core.autocrlf=true (Windows) la copia trae CRLF; los textos de los mutantes usan \n.
    const text = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    const count = text.split(mutant.from).length - 1;
    if (count !== 1) throw new Error(`mutante "${mutant.name}": el texto aparece ${count} veces en ${mutant.file}`);
    writeFileSync(file, text.replace(mutant.from, mutant.to));
  }
  return dir;
}

function run(dir: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['run.ts'], { cwd: dir, stdio: 'ignore' });
    child.on('close', (code) => resolve(code === 0));
  });
}

const baselineDir = prepare(null);
const baselinePasses = await run(baselineDir);
rmSync(baselineDir, { recursive: true, force: true });
if (!baselinePasses) {
  console.error('Sin mutaciones los vectores no pasan: regenerar con "npm run vectors".');
  process.exit(2);
}

const survivors: string[] = [];
let next = 0;
async function worker(): Promise<void> {
  while (next < MUTANTS.length) {
    const mutant = MUTANTS[next++] as Mutant;
    const dir = prepare(mutant);
    const passes = await run(dir);
    rmSync(dir, { recursive: true, force: true });
    console.log(`${passes ? 'SOBREVIVE' : 'detectado'}  ${mutant.name}`);
    if (passes) survivors.push(mutant.name);
  }
}
await Promise.all(Array.from({ length: Math.max(1, Math.min(8, availableParallelism() - 1)) }, worker));

console.log(`\n${MUTANTS.length - survivors.length}/${MUTANTS.length} mutantes detectados por los vectores.`);
if (survivors.length > 0) {
  console.log(`Sobreviven: ${survivors.join('; ')}`);
  process.exit(1);
}

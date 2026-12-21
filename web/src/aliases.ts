// Nombres visibles de los alumnos. El servidor solo conoce seudónimos (s + 22 caracteres): el nombre
// vive únicamente en el navegador de la escuela, el docente o el tutor, y se comparte como archivo
// local ("aulafoco-alias-<escuela>.json"), nunca por la API.

type AliasMap = Record<string, string>;

const storageKey = (schoolId: string) => `af_aliases_${schoolId}`;
const MAX_ALIAS_LENGTH = 80;
const PSEUDONYM_RE = /^s[A-Za-z0-9_-]{22}$/;

export function getAliases(schoolId: string): AliasMap {
  try {
    const parsed = JSON.parse(localStorage.getItem(storageKey(schoolId)) ?? '{}');
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as AliasMap) : {};
  } catch {
    return {};
  }
}

export function setAlias(schoolId: string, studentId: string, name: string) {
  const aliases = getAliases(schoolId);
  const cleaned = name.trim().slice(0, MAX_ALIAS_LENGTH);
  if (cleaned) {
    aliases[studentId] = cleaned;
  } else {
    delete aliases[studentId];
  }
  localStorage.setItem(storageKey(schoolId), JSON.stringify(aliases));
}

export function aliasOf(schoolId: string, studentId: string): string | null {
  return getAliases(schoolId)[studentId] ?? null;
}

/** Descarga el archivo de alias para pasarlo al docente o al tutor (en mano, no por el servidor). */
export function exportAliases(schoolId: string) {
  const blob = new Blob([JSON.stringify({ v: 1, schoolId, aliases: getAliases(schoolId) }, null, 2)], {
    type: 'application/json',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `aulafoco-alias-${schoolId}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Importa un archivo de alias. Devuelve cuántos nombres válidos se importaron. */
export async function importAliases(schoolId: string, file: File): Promise<number> {
  let data: unknown;
  try {
    data = JSON.parse(await file.text());
  } catch {
    throw new Error('El archivo no tiene formato JSON válido.');
  }
  const rec = data as { v?: unknown; schoolId?: unknown; aliases?: unknown };
  if (rec?.v !== 1 || rec.schoolId !== schoolId || typeof rec.aliases !== 'object' || rec.aliases === null || Array.isArray(rec.aliases)) {
    throw new Error('Archivo de alias inválido o perteneciente a otra escuela.');
  }
  let count = 0;
  for (const [studentId, rawName] of Object.entries(rec.aliases as Record<string, unknown>)) {
    if (PSEUDONYM_RE.test(studentId) && typeof rawName === 'string' && rawName.trim().length > 0) {
      setAlias(schoolId, studentId, rawName);
      count++;
    }
  }
  return count;
}

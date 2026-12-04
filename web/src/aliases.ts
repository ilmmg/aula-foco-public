// Nombres visibles de los alumnos. El servidor solo conoce seudónimos (s + 22 caracteres): el nombre
// vive únicamente en el navegador de la escuela, el docente o el tutor, y se comparte como archivo
// local ("aulafoco-alias-<escuela>.json"), nunca por la API.

type AliasMap = Record<string, string>;

const storageKey = (schoolId: string) => `af_aliases_${schoolId}`;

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
  aliases[studentId] = name;
  localStorage.setItem(storageKey(schoolId), JSON.stringify(aliases));
}

export function aliasOf(schoolId: string, studentId: string): string | null {
  return getAliases(schoolId)[studentId] ?? null;
}

/** Descarga el archivo de alias para pasarlo al docente o al tutor (en mano, no por el servidor). */
export function exportAliases(schoolId: string) {
  const blob = new Blob([JSON.stringify({ v: 1, schoolId, aliases: getAliases(schoolId) }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `aulafoco-alias-${schoolId}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

/** Importa un archivo de alias. Devuelve cuántos nombres agregó. */
export async function importAliases(schoolId: string, file: File): Promise<number> {
  const data = JSON.parse(await file.text());
  if (data?.v !== 1 || data.schoolId !== schoolId || typeof data.aliases !== 'object') {
    throw new Error('Archivo de alias inválido o de otra escuela');
  }
  let count = 0;
  for (const [studentId, name] of Object.entries(data.aliases)) {
    if (/^s[A-Za-z0-9_-]{22}$/.test(studentId) && typeof name === 'string') {
      setAlias(schoolId, studentId, name);
      count++;
    }
  }
  return count;
}

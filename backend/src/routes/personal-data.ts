// El servidor no acepta datos personales. Si un cliente viejo manda un nombre, se rechaza con un
// error claro en vez de ignorarlo en silencio: los nombres visibles viven solo en el navegador de la
// escuela, el docente o el tutor (archivo local de alias).

const PERSONAL_FIELDS = ['name', 'fullName', 'firstName', 'lastName', 'email', 'phone', 'dni', 'document', 'address'];

export function personalDataError(body: Record<string, unknown>): string | null {
  const found = PERSONAL_FIELDS.filter((f) => f in body);
  return found.length > 0
    ? `El servidor no guarda datos personales (${found.join(', ')}). Los nombres se guardan solo en el archivo local de alias.`
    : null;
}

// El servidor no acepta datos personales. Si un cliente viejo manda un nombre, se rechaza con un
// error claro en vez de ignorarlo en silencio: los nombres visibles viven solo en el navegador de la
// escuela, el docente o el tutor (archivo local de alias).

const PERSONAL_FIELDS = new Set([
  'name',
  'fullname',
  'firstname',
  'lastname',
  'surname',
  'nombre',
  'apellido',
  'email',
  'mail',
  'phone',
  'telefono',
  'dni',
  'document',
  'documento',
  'cuil',
  'cuit',
  'birth',
  'birthdate',
  'nacimiento',
  'address',
  'direccion',
  'domicilio',
  'location',
  'ubicacion',
  'gps',
  'lat',
  'lng',
  'lon',
  'photo',
  'foto',
  'legajo',
  'imei',
  'serial',
  'mac',
]);

export function personalDataError(body: Record<string, unknown>): string | null {
  const found = Object.keys(body).filter((k) => PERSONAL_FIELDS.has(k.toLowerCase()));
  return found.length > 0
    ? `El servidor no guarda datos personales (${found.join(', ')}). Los nombres se guardan solo en el archivo local de alias.`
    : null;
}

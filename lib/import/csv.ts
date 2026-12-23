/**
 * Lectura de listados exportados de otros programas (pacientes y citas).
 *
 * Funciones puras y sin Prisma: las usa la pantalla para enseñar la vista previa, y el
 * servidor vuelve a validar cada fila.
 */
import { zonedTimeToInstant } from '@/lib/time/zoned';

export type ImportKind = 'patients' | 'appointments';
export type ImportField = 'name' | 'lastName' | 'phone' | 'email' | 'date' | 'time' | 'service' | 'professional';
export type Mapping = Partial<Record<ImportField, number>>;
export type ImportRow = { line: number } & Partial<Record<Exclude<ImportField, 'lastName'>, string>>;

/** Excel en español guarda los CSV en Windows-1252; leídos como UTF-8, las tildes se rompen. */
export function decodeCsv(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export function parseCsv(input: string): string[][] {
  let text = input.replace(/^\uFEFF/, '');
  const sep = /^sep=(.)\r?\n/i.exec(text);
  if (sep) text = text.slice(sep[0].length);
  const firstLine = text.slice(0, text.search(/\r?\n|$/));
  const delimiter = sep?.[1] ?? [';', '\t', ','].reduce((best, d) =>
    firstLine.split(d).length > firstLine.split(best).length ? d : best);

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  const endRow = () => {
    row.push(field.trim());
    if (row.some(Boolean)) rows.push(row);
    row = [];
    field = '';
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && !field.trim()) { quoted = true; field = ''; }
    else if (c === delimiter) { row.push(field.trim()); field = ''; }
    else if (c === '\n') endRow();
    else if (c !== '\r') field += c;
  }
  endRow();
  return rows;
}

export const FIELDS: Record<ImportKind, ImportField[]> = {
  patients: ['name', 'lastName', 'phone', 'email'],
  appointments: ['date', 'time', 'name', 'lastName', 'phone', 'service', 'professional'],
};

/** Sin tildes, en minúsculas y sin signos: para comparar cabeceras y nombres. */
export function plain(v: string): string {
  return v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

const PATTERNS: Record<ImportField, RegExp> = {
  lastName: /^(apellidos?|primer apellido|last name|surname)\b/,
  name: /^(nombre( completo| y apellidos| del? (paciente|cliente))?|paciente|cliente|name|full name|patient)$/,
  phone: /\b(tel|telefono|movil|celular|whatsapp|phone|mobile)\b/,
  email: /\b(e ?mail|correo)\b/,
  date: /^(fecha|dia|date|inicio|start)\b(?!.*\b(nac|nacimiento|alta|birth|creacion)\b)/,
  time: /^(hora|time)\b(?!.*\b(fin|end)\b)/,
  service: /\b(servicio|tratamiento|motivo|service|treatment)\b/,
  professional: /\b(profesional|doctora?|dra?|especialista|professional|provider)\b/,
};

export function guessMapping(headers: string[], kind: ImportKind): Mapping {
  const mapping: Mapping = {};
  const used = new Set<number>();
  const order = (Object.keys(PATTERNS) as ImportField[]).filter((f) => FIELDS[kind].includes(f));
  for (const f of order) {
    const i = headers.findIndex((h, k) => !used.has(k) && PATTERNS[f].test(plain(h)));
    if (i >= 0) { mapping[f] = i; used.add(i); }
  }
  return mapping;
}

/** Filas con sus campos. `line` es la fila que se ve al abrir el fichero en Excel. */
export function toRows(table: string[][], mapping: Mapping): ImportRow[] {
  return table.slice(1).map((cells, i) => {
    const row: ImportRow = { line: i + 2 };
    for (const [f, col] of Object.entries(mapping) as [ImportField, number][]) {
      const v = cells[col];
      if (v && f !== 'lastName') row[f] = v;
    }
    const last = mapping.lastName !== undefined ? cells[mapping.lastName] : '';
    if (last) row.name = [row.name, last].filter(Boolean).join(' ');
    return row;
  });
}

/**
 * Fecha y hora de una cita en la zona de la clínica. Día/mes/año, o año-mes-día.
 *
 * Una fecha en orden estadounidense (`02/25/2027`) no se reinterpreta: adivinarla movería
 * a otro mes las que son ambiguas. Sin hora tampoco vale: no se inventa.
 */
export function parseImportDateTime(date: string, time: string | undefined, timezone: string): Date | null {
  const m = /^(?:(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})|(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2}))(?:[T\s,]+(.+))?$/.exec(date.trim());
  if (!m) return null;
  const [y, mo, d] = m[1] ? [+m[1], +m[2], +m[3]] : [+m[6] < 100 ? 2000 + +m[6] : +m[6], +m[5], +m[4]];
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) return null;

  const t = /^(\d{1,2})[:.h](\d{2})(?::\d{2}(?:\.\d+)?)?\s*(?:([ap])\.?\s*m\.?)?$/i.exec((time?.trim() || m[7] || '').trim());
  if (!t) return null;
  let h = +t[1];
  if (t[3]) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (t[3].toLowerCase() === 'p' ? 12 : 0);
  }
  if (h > 23 || +t[2] > 59) return null;
  const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return zonedTimeToInstant(iso, h * 60 + +t[2], timezone);
}

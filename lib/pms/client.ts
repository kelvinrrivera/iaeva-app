/**
 * Cliente de las API de Dentalink y Medilink (mismo fabricante, Healthatom).
 *
 * Documentación: https://api.dentalink.healthatom.com/docs/ y
 * https://api.medilink2.healthatom.com/docs/. Las dos se parecen, pero no son iguales:
 *
 *  - Dentalink habla de «dentistas» y sirve las citas en v1; Medilink, de «profesionales»
 *    y en v5.
 *  - Dentalink sabe mover una cita (`changeDate`); Medilink no.
 *
 * Aquí no se registra nunca el cuerpo de una respuesta ni el token: llevan datos de
 * pacientes de la clínica.
 */
import { parseDays, type DayCells } from './grid';

export type PmsProvider = 'dentalink' | 'medilink';
export const PMS_LABEL: Record<PmsProvider, string> = { dentalink: 'Dentalink', medilink: 'Medilink' };
export const isPmsProvider = (v: unknown): v is PmsProvider => v === 'dentalink' || v === 'medilink';

const BASE: Record<PmsProvider, string> = {
  dentalink: 'https://api.dentalink.healthatom.com/api/',
  medilink: 'https://api.medilink2.healthatom.com/api/',
};
const REQUEST_TIMEOUT_MS = 8_000;
const MAX_PAGES = 20;

/**
 * - `auth`: token caducado o sin permiso.
 * - `rate`: demasiadas peticiones; el límite es de toda la clínica.
 * - `rejected`: entendió la petición y dijo que no.
 * - `unavailable`: no contestó o contestó algo ilegible. Una escritura puede haberse hecho.
 */
export type PmsErrorKind = 'auth' | 'rate' | 'rejected' | 'unavailable';
export class PmsError extends Error {
  constructor(public kind: PmsErrorKind, public status: number | null = null) {
    super(`pms_${kind}${status ? `_${status}` : ''}`);
    this.name = 'PmsError';
  }
}

export interface PmsBranch { id: number; name: string }
export interface PmsPro { id: number; name: string; intervalMinutes: number; branchIds: number[] }
export interface PmsState { id: number; name: string; cancels: boolean; confirms: boolean; reserved: boolean }
export interface PmsPatient { id: number; fullName: string }
export interface PmsAppointment {
  id: number;
  stateId: number;
  /** Solo Dentalink lo dice en la propia cita; en Medilink hay que mirar el estado. */
  cancelled: boolean | null;
  professionalId: number;
  branchId: number;
  chairId: number | null;
  patientId: number | null;
  date: string;
  time: string;
  minutes: number;
  comment: string;
}
export interface NewPmsAppointment {
  professionalId: number;
  branchId: number;
  chairId: number;
  patientId: number;
  date: string;
  time: string;
  minutes: number;
  comment: string;
}

type Row = Record<string, unknown>;
const num = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
const flag = (v: unknown): boolean => v === true || num(v) === 1;
const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter((r): r is Row => !!r && typeof r === 'object') : []);
const ids = (v: unknown): number[] => (Array.isArray(v) ? v.flatMap((x) => {
  const n = num(x && typeof x === 'object' ? (x as Row).id ?? (x as Row).id_sucursal : x);
  return n === null ? [] : [n];
}) : []);

export class PmsClient {
  readonly movesInPlace: boolean;
  private readonly base: string;
  private readonly v: string;
  private readonly proPath: string;
  private readonly proField: 'id_dentista' | 'id_profesional';

  /** `deadline` acota todas las llamadas juntas: quien reserva está esperando. */
  constructor(readonly provider: PmsProvider, private readonly token: string, private readonly deadline?: AbortSignal) {
    const dentalink = provider === 'dentalink';
    this.base = BASE[provider];
    this.v = dentalink ? 'v1' : 'v5';
    this.proPath = dentalink ? 'dentistas' : 'profesionales';
    this.proField = dentalink ? 'id_dentista' : 'id_profesional';
    this.movesInPlace = dentalink;
  }

  private async request(method: 'GET' | 'POST' | 'PUT', path: string, body?: Row): Promise<{ data: unknown; next: string | null }> {
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    let res: Response;
    let json: unknown;
    try {
      res = await fetch(new URL(path, this.base), {
        method,
        headers: {
          Authorization: `Token ${this.token}`,
          Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: this.deadline ? AbortSignal.any([timeout, this.deadline]) : timeout,
        // Una redirección llevaría el token a otro sitio.
        redirect: 'error',
        cache: 'no-store',
      });
      json = await res.json().catch(() => null);
    } catch {
      throw new PmsError('unavailable');
    }
    if (!res.ok) {
      const s = res.status;
      throw new PmsError(s === 401 || s === 403 ? 'auth' : s === 429 ? 'rate' : s >= 500 || s === 408 ? 'unavailable' : 'rejected', s);
    }
    if (!json || typeof json !== 'object' || !('data' in json)) throw new PmsError('unavailable', res.status);
    const links = (json as Row).links;
    return { data: (json as Row).data, next: links && typeof links === 'object' && !Array.isArray(links) ? str((links as Row).next) || null : null };
  }

  private async list(path: string, q?: Row): Promise<Row[]> {
    const out: Row[] = [];
    let url: string | null = q ? `${path}?q=${encodeURIComponent(JSON.stringify(q))}` : path;
    for (let page = 0; url && page < MAX_PAGES; page++) {
      const { data, next }: { data: unknown; next: string | null } = await this.request('GET', url);
      out.push(...rows(data));
      url = next && this.sameApi(next);
    }
    return out;
  }

  /** Página siguiente, solo si sigue siendo la misma API: la petición lleva el token. */
  private sameApi(next: string): string | null {
    try {
      const u = new URL(next, this.base);
      const base = new URL(this.base);
      if (u.hostname !== base.hostname || !u.pathname.startsWith(base.pathname)) return null;
      return `${u.pathname.slice(base.pathname.length)}${u.search}`;
    } catch {
      return null;
    }
  }

  async branches(): Promise<PmsBranch[]> {
    return (await this.list('v1/sucursales')).flatMap((r) => {
      const id = num(r.id);
      return id === null || ('habilitada' in r && !flag(r.habilitada)) ? [] : [{ id, name: str(r.nombre) || `Sucursal ${id}` }];
    });
  }

  async professionals(): Promise<PmsPro[]> {
    return (await this.list(`${this.v}/${this.proPath}`)).flatMap((r) => {
      const id = num(r.id);
      if (id === null || ('habilitado' in r && !flag(r.habilitado))) return [];
      return [{
        id,
        name: `${str(r.nombre)} ${str(r.apellidos)}`.trim() || `Profesional ${id}`,
        intervalMinutes: Math.max(5, num(r.intervalo) ?? 15),
        branchIds: [...new Set([...ids(r.contratos_sucursal), ...ids(r.horarios_sucursal)])],
      }];
    });
  }

  async states(): Promise<PmsState[]> {
    const usable = (r: Row) => num(r.id) !== null && !flag(r.uso_interno) && (!('habilitado' in r) || flag(r.habilitado));
    const all = await this.list('v1/citas/estados');
    // Qué estados confirman solo se sabe filtrando: no viene en la lista.
    const confirming = new Set((await this.list('v1/citas/estados', { confirmacion: { eq: 1 } }).catch((e) => {
      if (e instanceof PmsError && e.kind === 'rejected') return [] as Row[];
      throw e;
    })).map((r) => num(r.id)));
    // Si el filtro no hizo nada, devuelve todos: entonces no dice cuáles confirman.
    const filtered = confirming.size < all.length;
    return all.filter(usable).map((r) => ({
      id: num(r.id)!, name: str(r.nombre), cancels: flag(r.anulacion), reserved: flag(r.reservado),
      confirms: !flag(r.anulacion) && (filtered ? confirming.has(num(r.id)) : /^confirmad/i.test(str(r.nombre).trim())),
    }));
  }

  /** Casillas libres por día. Se piden sin detalles: no hace falta saber quién las ocupa. */
  async agenda(pro: { externalId: number; branchId: number }, from: string, to: string): Promise<Map<string, DayCells>> {
    const q = { fecha_inicio: { eq: from }, fecha_fin: { eq: to }, mostrar_detalles: { eq: 0 } };
    const { data } = await this.request('GET',
      `${this.v}/sucursales/${pro.branchId}/${this.proPath}/${pro.externalId}/agendas?q=${encodeURIComponent(JSON.stringify(q))}`);
    const days = parseDays(data);
    if (!days) throw new PmsError('unavailable', 200);
    return days;
  }

  private toAppointment(v: unknown): PmsAppointment {
    const r = (v && typeof v === 'object' ? v : {}) as Row;
    const id = num(r.id);
    const time = str(r.hora_inicio).slice(0, 5);
    const date = str(r.fecha).slice(0, 10);
    if (id === null || !/^\d{2}:\d{2}$/.test(time) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new PmsError('unavailable', 200);
    return {
      id, date, time,
      stateId: num(r.id_estado) ?? 0,
      cancelled: 'estado_anulacion' in r ? flag(r.estado_anulacion) : null,
      professionalId: num(r[this.proField]) ?? 0,
      branchId: num(r.id_sucursal) ?? 0,
      chairId: num(r.id_sillon),
      patientId: num(r.id_paciente),
      minutes: num(r.duracion) ?? 0,
      comment: Array.isArray(r.comentarios) ? JSON.stringify(r.comentarios) : str(r.comentarios),
    };
  }

  /** `null` si ya no existe. */
  async appointment(id: number): Promise<PmsAppointment | null> {
    try {
      return this.toAppointment((await this.request('GET', `${this.v}/citas/${id}`)).data);
    } catch (e) {
      if (e instanceof PmsError && e.status === 404) return null;
      throw e;
    }
  }

  async appointmentsOn(date: string, professionalId: number): Promise<PmsAppointment[]> {
    // Medilink no filtra por profesional.
    const q = { fecha: { eq: date }, ...(this.provider === 'dentalink' ? { id_dentista: { eq: professionalId } } : {}) };
    return (await this.list(`${this.v}/citas`, q)).map((r) => this.toAppointment(r)).filter((a) => a.professionalId === professionalId);
  }

  async createAppointment(a: NewPmsAppointment): Promise<PmsAppointment> {
    const { data } = await this.request('POST', `${this.v}/citas/`, {
      [this.proField]: a.professionalId, id_sucursal: a.branchId, id_sillon: a.chairId, id_paciente: a.patientId,
      fecha: a.date, hora_inicio: a.time, duracion: a.minutes, comentario: a.comment,
    });
    return this.toAppointment(data);
  }

  /** Solo Dentalink. No manda correo al paciente: de avisarle se encarga IAEVA. */
  async moveAppointment(id: number, to: Pick<NewPmsAppointment, 'professionalId' | 'chairId' | 'date' | 'time' | 'minutes'>): Promise<void> {
    await this.request('POST', 'v1/citas/changeDate', {
      id_sesion: id, id_dentista: to.professionalId, id_sillon: to.chairId, fecha: to.date, hora_inicio: to.time,
      duracion: to.minutes, flag_notificar_cita: 0,
    });
  }

  async setState(id: number, stateId: number): Promise<void> {
    await this.request('PUT', `${this.v}/citas/${id}`, {
      id_estado: stateId, ...(this.provider === 'dentalink' ? { flag_notificar_anulacion: 0 } : {}),
    });
  }

  /**
   * Fichas cuyo celular acaba igual. Se busca por las 4 últimas cifras, que casi nunca
   * llevan un espacio o un guion en medio, y se comprueban 8 aquí.
   */
  async patientsByPhone(phone: string): Promise<PmsPatient[]> {
    const tail = phone.replace(/\D/g, '').slice(-8);
    return (await this.list('v1/pacientes', { celular: { lk: tail.slice(-4) } }))
      .filter((r) => tail.length === 8 && str(r.celular).replace(/\D/g, '').endsWith(tail)).flatMap((r) => {
      const id = num(r.id);
      if (id === null || ('habilitado' in r && !flag(r.habilitado))) return [];
      return [{ id, fullName: `${str(r.nombre)} ${str(r.apellidos)}`.trim() }];
    });
  }

  async createPatient(p: { firstName: string; lastName: string; phone: string }): Promise<number> {
    const { data } = await this.request('POST', 'v1/pacientes', { nombre: p.firstName, apellidos: p.lastName, celular: p.phone });
    const id = num((data as Row | null)?.id);
    if (id === null) throw new PmsError('unavailable', 200);
    return id;
  }
}

/**
 * Dentalink y Medilink simulados, con las rutas y los campos de su documentación.
 *
 * Sustituye a `fetch` solo para sus dos dominios; cualquier otro destino falla. Una agenda
 * de 9:00 a 13:00 con dos sillones, más el de sobrecupo, que siempre sale libre.
 */
export interface FakeAppt {
  id: number; pro: number; branch: number; chair: number; patient: number;
  date: string; time: string; minutes: number; state: number; comment: string;
}
const CANCELS = [1, 20];
type Fail = { match: RegExp; status?: number; afterWrite?: boolean; times: number };

const min = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

export class FakePms {
  appts: FakeAppt[] = [];
  patients: { id: number; nombre: string; apellidos: string; celular: string }[] = [];
  calls: { method: string; path: string; body: any; auth: string }[] = [];
  fails: Fail[] = [];
  interval = 30;
  chairs = [1, 2];
  closed = new Set<string>();
  private next = 1000;
  constructor(public provider: 'dentalink' | 'medilink', public token = 'tok-ok') {}

  private get host() { return this.provider === 'dentalink' ? 'api.dentalink.healthatom.com' : 'api.medilink2.healthatom.com'; }
  private get pro() { return this.provider === 'dentalink' ? 'dentista' : 'profesional'; }
  add(a: Partial<FakeAppt>): FakeAppt {
    const row = { id: this.next++, pro: 31, branch: 1, chair: 1, patient: 9, date: '2027-01-05', time: '10:00', minutes: 30, state: 7, comment: '', ...a };
    this.appts.push(row);
    return row;
  }
  live() { return this.appts.filter((a) => !CANCELS.includes(a.state)); }
  writes() { return this.calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.path}`); }

  private free(a: { pro: number; date: string; chair: number; start: number; minutes: number; ignore?: number }) {
    if (this.closed.has(a.date) || a.start < 540 || a.start + a.minutes > 780 || (a.start - 540) % this.interval || a.minutes % this.interval) return false;
    return !this.live().some((x) => x.id !== a.ignore && x.pro === a.pro && x.date === a.date && x.chair === a.chair
      && min(x.time) < a.start + a.minutes && min(x.time) + x.minutes > a.start);
  }
  private out(a: FakeAppt) {
    return {
      id: a.id, id_paciente: a.patient, nombre_paciente: 'Dato Privado', id_estado: a.state,
      ...(this.provider === 'dentalink' ? { estado_anulacion: CANCELS.includes(a.state) ? 1 : 0 } : {}),
      [`id_${this.pro}`]: a.pro, id_sucursal: a.branch, id_sillon: a.chair, fecha: a.date,
      hora_inicio: `${a.time}:00`, hora_fin: `${hhmm(min(a.time) + a.minutes)}:00`, duracion: a.minutes, comentarios: a.comment,
    };
  }

  fetch = async (input: any, init: any = {}): Promise<Response> => {
    const url = new URL(String(input));
    if (url.hostname !== this.host) throw new Error(`Destino no simulado: ${url.hostname}`);
    const method = init.method ?? 'GET';
    const path = url.pathname.replace(/^\/api\//, '').replace(/\/$/, '');
    const body = init.body ? JSON.parse(init.body) : null;
    this.calls.push({ method, path, body, auth: init.headers?.Authorization });
    const res = (data: unknown, status = 200) => new Response(JSON.stringify(status < 400 ? { data, links: { next: null } } : { error: { message: 'no' } }), { status });
    if (init.headers?.Authorization !== `Token ${this.token}`) return res(null, 401);

    const fail = this.fails.find((f) => f.times > 0 && f.match.test(`${method} ${path}`));
    if (fail) { fail.times--; if (!fail.afterWrite) { if (fail.status) return res(null, fail.status); throw new TypeError('fetch failed'); } }
    const answer = this.route(method, path, body, JSON.parse(url.searchParams.get('q') ?? '{}'), res);
    if (fail?.afterWrite) throw new TypeError('socket hang up');
    return answer;
  };

  private route(method: string, path: string, body: any, q: any, res: (d: unknown, s?: number) => Response): Response {
    const v = this.provider === 'dentalink' ? 'v1' : 'v5';
    const pros = this.provider === 'dentalink' ? 'dentistas' : 'profesionales';
    const idPro = `id_${this.pro}`;
    let m: RegExpExecArray | null;
    if (path === 'v1/sucursales') return res([{ id: 1, nombre: 'Norte', habilitada: 1 }, { id: 2, nombre: 'Cerrada', habilitada: 0 }]);
    if (path === `${v}/${pros}`) return res([
      { id: 31, nombre: 'Ana', apellidos: 'Pérez', intervalo: this.interval, habilitado: 1 },
      { id: 32, nombre: 'Luis', apellidos: 'Gil', intervalo: this.interval, habilitado: 1 },
      { id: 33, nombre: 'Baja', apellidos: 'X', intervalo: 15, habilitado: 0 },
    ]);
    if (path === 'v1/citas/estados') {
      const all = [
        { id: 7, nombre: 'No confirmado', reservado: 1, anulacion: 0, uso_interno: 0, habilitado: 1 },
        { id: 3, nombre: 'Confirmado por teléfono', reservado: 1, anulacion: 0, uso_interno: 0, habilitado: 1 },
        { id: 12, nombre: 'Confirmado por WhatsApp', reservado: 0, anulacion: 0, uso_interno: 0, habilitado: 1 },
        { id: 20, nombre: 'Anulado por paciente', reservado: 0, anulacion: 1, uso_interno: 0, habilitado: 1 },
        { id: 1, nombre: 'Anulado', reservado: 1, anulacion: 1, uso_interno: 0, habilitado: 1 },
      ];
      return res(q.confirmacion ? all.filter((s) => s.nombre.startsWith('Confirmado')) : all);
    }
    if ((m = new RegExp(`^${v}/sucursales/(\\d+)/${pros}/(\\d+)/agendas$`).exec(path))) {
      const pro = Number(m[2]);
      const fechas: Record<string, unknown> = {};
      for (let d = Date.parse(q.fecha_inicio.eq); d <= Date.parse(q.fecha_fin.eq); d += 86_400_000) {
        const date = new Date(d).toISOString().slice(0, 10);
        if (this.closed.has(date)) { fechas[date] = []; continue; }
        const horas: Record<string, unknown> = {};
        for (let t = 540; t < 780; t += this.interval) {
          const sillones: Record<string, unknown> = { [this.provider === 'dentalink' ? '7' : 'Sobrecupo']: true };
          for (const c of this.chairs) sillones[c] = this.free({ pro, date, chair: c, start: t, minutes: this.interval }) || { tipo: 'Cita' };
          horas[hhmm(t)] = { sillones };
        }
        fechas[date] = { horas };
      }
      return res({ fechas });
    }
    if (path === `${v}/citas` && method === 'GET') {
      return res(this.appts.filter((a) => a.date === q.fecha.eq && (!q.id_dentista || a.pro === q.id_dentista.eq)).map((a) => this.out(a)));
    }
    if (path === `${v}/citas` && method === 'POST') {
      if (!this.free({ pro: body[idPro], date: body.fecha, chair: body.id_sillon, start: min(body.hora_inicio), minutes: body.duracion })) return res(null, 400);
      return res(this.out(this.add({
        pro: body[idPro], branch: body.id_sucursal, chair: body.id_sillon, patient: body.id_paciente,
        date: body.fecha, time: body.hora_inicio, minutes: body.duracion, comment: body.comentario,
      })), 201);
    }
    if (path === 'v1/citas/changeDate' && this.provider === 'dentalink') {
      const a = this.appts.find((x) => x.id === body.id_sesion);
      if (!a || !this.free({ pro: body.id_dentista, date: body.fecha, chair: body.id_sillon, start: min(body.hora_inicio), minutes: body.duracion, ignore: a.id })) return res(null, 400);
      Object.assign(a, { pro: body.id_dentista, chair: body.id_sillon, date: body.fecha, time: body.hora_inicio, minutes: body.duracion });
      return res(this.out(a));
    }
    if ((m = new RegExp(`^${v}/citas/(\\d+)$`).exec(path))) {
      const a = this.appts.find((x) => x.id === Number(m![1]));
      if (!a) return res(null, 404);
      if (method === 'PUT') a.state = body.id_estado;
      return res(this.out(a));
    }
    if (path === 'v1/pacientes' && method === 'GET') return res(this.patients.filter((p) => p.celular.includes(q.celular.lk)).map((p) => ({ ...p, habilitado: 1 })));
    if (path === 'v1/pacientes' && method === 'POST') {
      const p = { id: this.next++, nombre: body.nombre, apellidos: body.apellidos, celular: body.celular };
      this.patients.push(p);
      return res(p, 201);
    }
    return res(null, 404);
  }
}

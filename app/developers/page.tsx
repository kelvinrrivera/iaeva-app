import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import './developers.css';
import { API_BASE, ENDPOINTS, ERROR_CODES, EVENT_DESCRIPTIONS, type Endpoint } from '@/lib/public-api/spec';

export const metadata: Metadata = {
  title: 'API para desarrolladores | IAEVA',
  description:
    'Conecta el sistema de gestión de tu clínica con IAEVA: citas en los dos sentidos, pacientes, disponibilidad y webhooks firmados.',
};

// ── Piezas ──────────────────────────────────────────────────────────────────

/** Convierte `código` y **negrita** de los textos de la especificación. */
function rich(text: string): ReactNode[] {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((part, i) => {
    if (part.startsWith('`')) return <code key={i} className="dv-ic">{part.slice(1, -1)}</code>;
    if (part.startsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>;
    return part;
  });
}

function Code({ children, label }: { children: string; label?: string }) {
  return (
    <figure className="dv-code">
      {label && <figcaption>{label}</figcaption>}
      <pre><code>{children.trim()}</code></pre>
    </figure>
  );
}

const METHOD_CLASS: Record<Endpoint['method'], string> = {
  GET: 'dv-get', POST: 'dv-post', PATCH: 'dv-patch', DELETE: 'dv-delete',
};

function Method({ m }: { m: Endpoint['method'] }) {
  return <span className={`dv-method ${METHOD_CLASS[m]}`}>{m}</span>;
}

function FieldTable({ title, fields }: { title: string; fields: NonNullable<Endpoint['body']> }) {
  return (
    <div className="mt-5">
      <h4 className="text-sm font-semibold text-slate-900 mb-2">{title}</h4>
      <dl className="dv-fields">
        {fields.map((f) => (
          <div key={f.name}>
            <dt>
              <code>{f.name}</code>
              <span className="dv-type">{f.type}</span>
              {f.required && <span className="dv-req">obligatorio</span>}
            </dt>
            <dd>{rich(f.description)}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function curlFor(e: Endpoint): string {
  const path = e.path.replace('{id}', e.group === 'Citas' ? 'ext:CITA-88213' : 'cm4x9k2p10001');
  const lines = [`curl ${e.method === 'GET' ? '' : `-X ${e.method} `}${API_BASE}${path}${e.id === 'availability' ? '?service_id=ext:SRV-12&date=2026-12-15' : ''} \\`];
  lines.push('  -H "Authorization: Bearer $IAEVA_KEY"');
  if (e.headers?.some((h) => h.name === 'Idempotency-Key')) lines[lines.length - 1] += ' \\\n  -H "Idempotency-Key: CITA-88213-v1"';
  if (e.example?.request) {
    lines[lines.length - 1] += ' \\\n  -H "Content-Type: application/json" \\';
    lines.push(`  -d '${JSON.stringify(e.example.request, null, 2).replace(/\n/g, '\n     ')}'`);
  }
  return lines.join('\n');
}

function EndpointBlock({ e }: { e: Endpoint }) {
  return (
    <article id={e.id} className="dv-endpoint">
      <div className="min-w-0">
        <h3 className="text-lg font-semibold text-slate-900">{e.summary}</h3>
        <p className="dv-route">
          <Method m={e.method} />
          <code>{e.path}</code>
          <span className="dv-scope">{e.scope === 'read' ? 'lectura' : 'escritura'}</span>
        </p>
        {e.description && <p className="dv-p">{rich(e.description)}</p>}
        {e.headers && <FieldTable title="Cabeceras" fields={e.headers} />}
        {e.query && <FieldTable title="Parámetros" fields={e.query} />}
        {e.body && <FieldTable title="Cuerpo (JSON)" fields={e.body} />}
        {e.errors && (
          <p className="dv-p mt-4 text-sm">
            Errores propios: {e.errors.map((c, i) => (<span key={c}>{i > 0 && ', '}<a href="#errores" className="dv-ic">{c}</a></span>))}
          </p>
        )}
      </div>
      <div className="min-w-0 space-y-3">
        <Code label="Petición">{curlFor(e)}</Code>
        {e.example && (
          <Code label={`Respuesta ${e.example.status ?? 200}`}>{JSON.stringify(e.example.response, null, 2)}</Code>
        )}
      </div>
    </article>
  );
}

// ── Textos de ejemplo ───────────────────────────────────────────────────────

const QUICKSTART = `
# 1. Comprueba la clave
curl ${API_BASE}/me -H "Authorization: Bearer $IAEVA_KEY"

# 2. Enlaza tus ids con los de IAEVA (una vez por profesional y servicio)
curl -X PATCH ${API_BASE}/professionals/cm4pro01 \\
  -H "Authorization: Bearer $IAEVA_KEY" -H "Content-Type: application/json" \\
  -d '{"external_id": "DR-04"}'

# 3. Envía una cita creada en tu sistema
curl -X POST ${API_BASE}/appointments \\
  -H "Authorization: Bearer $IAEVA_KEY" -H "Content-Type: application/json" \\
  -H "Idempotency-Key: CITA-88213" \\
  -d '{"service_id": "ext:SRV-12", "professional_id": "ext:DR-04",
       "start": "2026-12-15T09:30:00",
       "patient": {"name": "Pedro Matos", "phone": "+18095551234", "external_id": "PAC-5521"},
       "external_id": "CITA-88213"}'

# 4. Recibe las citas que entran por WhatsApp
curl -X POST ${API_BASE}/webhook-endpoints \\
  -H "Authorization: Bearer $IAEVA_KEY" -H "Content-Type: application/json" \\
  -d '{"url": "https://tu-sistema.com/webhooks/iaeva"}'
`;

const JS_CLIENT = `
const IAEVA = 'https://app.iaeva.com/api/v1';

async function iaeva(path, { method = 'GET', body, idempotencyKey } = {}) {
  const res = await fetch(IAEVA + path, {
    method,
    headers: {
      Authorization: \`Bearer \${process.env.IAEVA_KEY}\`,
      'Content-Type': 'application/json',
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error.message), data.error);
  return data;
}

// Huecos libres del martes para una limpieza
const { data: slots } = await iaeva('/availability?service_id=ext:SRV-12&date=2026-12-15');
`;

const PY_CLIENT = `
import os, requests

IAEVA = "https://app.iaeva.com/api/v1"
s = requests.Session()
s.headers["Authorization"] = f"Bearer {os.environ['IAEVA_KEY']}"

# Todo lo que cambió desde la última sincronización
params = {"updated_since": last_sync}
while True:
    page = s.get(f"{IAEVA}/appointments", params=params).json()
    for cita in page["data"]:
        guardar(cita)
    if not page["has_more"]:
        break
    params["cursor"] = page["next_cursor"]
`;

const VERIFY_NODE = `
import crypto from 'node:crypto';

// Express: usa el cuerpo SIN parsear (express.raw), la firma es sobre los bytes exactos.
app.post('/webhooks/iaeva', express.raw({ type: 'application/json' }), (req, res) => {
  const header = req.get('IAEVA-Signature') ?? '';
  const { t, v1 } = Object.fromEntries(header.split(',').map((p) => p.split('=')));
  const expected = crypto
    .createHmac('sha256', process.env.IAEVA_WEBHOOK_SECRET)
    .update(\`\${t}.\${req.body}\`)
    .digest('hex');

  const fresh = Math.abs(Date.now() / 1000 - Number(t)) < 300;
  const valid = v1 && expected.length === v1.length &&
    crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(v1));
  if (!fresh || !valid) return res.sendStatus(400);

  const event = JSON.parse(req.body);
  if (event.source === 'api') return res.sendStatus(200); // cambio hecho por ti
  encolar(event);            // responde rápido y procesa aparte
  res.sendStatus(200);
});
`;

const VERIFY_PY = `
import hmac, hashlib, time

def verificar(secret: str, header: str, body: bytes) -> bool:
    parts = dict(p.split("=", 1) for p in header.split(","))
    t, v1 = parts.get("t", "0"), parts.get("v1", "")
    if abs(time.time() - int(t)) > 300:
        return False
    expected = hmac.new(secret.encode(), f"{t}.".encode() + body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, v1)
`;

const EVENT_EXAMPLE = `
POST /webhooks/iaeva
IAEVA-Event: appointment.created
IAEVA-Delivery: 3f0c1a0e-9d0b-4c47-a1c2-6b8f0e4f2a11
IAEVA-Signature: t=1797170531,v1=5d41402abc4b2a76b9719d911017c592...

{
  "id": "3f0c1a0e-9d0b-4c47-a1c2-6b8f0e4f2a11",
  "type": "appointment.created",
  "created_at": "2026-12-13T14:02:11.000Z",
  "source": "whatsapp",
  "data": { "object": { "object": "appointment", "id": "cm4x9k2p10001", "status": "scheduled", ... } }
}
`;

// ── Página ──────────────────────────────────────────────────────────────────

const GUIDE = [
  { id: 'inicio', label: 'Primeros pasos' },
  { id: 'autenticacion', label: 'Autenticación' },
  { id: 'sincronizar', label: 'Cómo sincronizar' },
  { id: 'horas', label: 'Horas y zona horaria' },
  { id: 'ids', label: 'Tus ids' },
  { id: 'idempotencia', label: 'Reintentos seguros' },
  { id: 'paginacion', label: 'Paginación' },
  { id: 'webhooks', label: 'Webhooks' },
  { id: 'asistente', label: 'Datos para el asistente' },
  { id: 'errores', label: 'Errores' },
  { id: 'limites', label: 'Límites' },
];

export default function DevelopersPage() {
  const groups = [...new Set(ENDPOINTS.map((e) => e.group))];

  return (
    <div className="dv">
      <header className="dv-top">
        <Link href="/" className="font-semibold text-slate-900">IAEVA</Link>
        <span className="text-slate-400">/</span>
        <span className="text-slate-600">Desarrolladores</span>
        <a href="/api/v1/openapi.json" className="ml-auto dv-link text-sm">openapi.json</a>
      </header>

      <div className="dv-shell">
        <nav className="dv-nav" aria-label="Contenido">
          <p className="dv-navh">Guía</p>
          <ul>{GUIDE.map((g) => <li key={g.id}><a href={`#${g.id}`}>{g.label}</a></li>)}</ul>
          {groups.map((group) => (
            <div key={group}>
              <p className="dv-navh">{group}</p>
              <ul>
                {ENDPOINTS.filter((e) => e.group === group).map((e) => (
                  <li key={e.id}><a href={`#${e.id}`}><Method m={e.method} />{e.summary}</a></li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <main className="dv-main">
          <section className="dv-hero">
            <div>
              <h1>Conecta tu sistema de gestión con IAEVA</h1>
              <p className="dv-lead">
                IAEVA atiende a los pacientes de la clínica por WhatsApp y reserva citas. Esta API permite que el
                software de gestión que ya usa la clínica y IAEVA compartan la misma agenda: las citas que entran por
                WhatsApp llegan a tu sistema al instante y las que se crean en tu sistema dejan de ofrecerse por WhatsApp.
              </p>
              <p className="dv-p">
                Es una API REST con JSON, claves de API y webhooks firmados. Para empezar solo necesitas que la clínica
                cree una clave en <strong>Ajustes → Integraciones</strong> y te la envíe.
              </p>
            </div>
            <Code label="Tu primera llamada">{`curl ${API_BASE}/me \\
  -H "Authorization: Bearer iaeva_sk_…"

{
  "object": "clinic",
  "name": "Clínica Dental Sonrisa",
  "timezone": "America/Santo_Domingo",
  "scopes": ["read", "write"]
}`}</Code>
          </section>

          <section id="inicio" className="dv-sec">
            <h2>Primeros pasos</h2>
            <p className="dv-p">Una integración típica tiene cuatro piezas, en este orden:</p>
            <ol className="dv-steps">
              <li><strong>Enlazar el catálogo.</strong> Lista profesionales y servicios y guarda tu id en cada uno con <code className="dv-ic">PATCH</code>. A partir de ahí puedes referirte a ellos como <code className="dv-ic">ext:&lt;tu id&gt;</code>.</li>
              <li><strong>Enviar tu agenda.</strong> Cada cita que se crea, cambia o cancela en tu sistema se manda a IAEVA. Si no quieres compartir datos del paciente, manda solo un bloqueo de tiempo ocupado.</li>
              <li><strong>Recibir las citas de WhatsApp.</strong> Registra un webhook y crea en tu sistema las citas que reserva el asistente.</li>
              <li><strong>Reconciliar.</strong> Una vez al día, pide los cambios con <code className="dv-ic">updated_since</code> por si algún aviso se perdió.</li>
            </ol>
            <Code label="Las cuatro piezas con curl">{QUICKSTART}</Code>
            <div className="dv-two">
              <Code label="JavaScript (Node 18+)">{JS_CLIENT}</Code>
              <Code label="Python">{PY_CLIENT}</Code>
            </div>
          </section>

          <section id="autenticacion" className="dv-sec">
            <h2>Autenticación</h2>
            <p className="dv-p">
              Cada petición lleva la clave en la cabecera <code className="dv-ic">Authorization: Bearer iaeva_sk_…</code>.
              La clave identifica a la clínica: no hay que indicar a qué clínica se refiere cada llamada y no se puede
              acceder a datos de otra. Las claves pueden ser de solo lectura o de lectura y escritura.
            </p>
            <p className="dv-p">
              La clave se muestra una sola vez al crearla. Guárdala como un secreto en el servidor, nunca en el navegador ni en una app móvil.
              Si se filtra, la clínica la revoca en Ajustes → Integraciones y deja de funcionar al instante.
            </p>
          </section>

          <section id="sincronizar" className="dv-sec">
            <h2>Cómo sincronizar en los dos sentidos</h2>
            <p className="dv-p">
              <strong>De tu sistema a IAEVA:</strong> cuando se crea una cita en tu sistema, llama a <a href="#appointments.create" className="dv-link">crear una cita</a>.
              Si cambia, a <a href="#appointments.update" className="dv-link">actualizar</a>; si se cancela, a <a href="#appointments.cancel" className="dv-link">cancelar</a>.
              Si IAEVA responde <code className="dv-ic">409 slot_unavailable</code>, ese hueco ya lo reservó un paciente por WhatsApp: muéstralo como conflicto en tu sistema.
            </p>
            <p className="dv-p">
              <strong>De IAEVA a tu sistema:</strong> registra un <a href="#webhooks" className="dv-link">webhook</a>. Cada aviso trae el estado completo y actual de la cita o del paciente.
              Los cambios que hiciste tú por la API llegan con <code className="dv-ic">source: &quot;api&quot;</code>: ignóralos para no crear un bucle.
            </p>
            <p className="dv-p">
              <strong>Red de seguridad:</strong> los webhooks se reintentan durante un día, pero si tu servidor estuvo caído más tiempo, una pasada con
              <code className="dv-ic">GET /appointments?updated_since=…</code> recupera todo lo que cambió.
            </p>
          </section>

          <section id="horas" className="dv-sec">
            <h2>Horas y zona horaria</h2>
            <p className="dv-p">
              Todas las horas de citas y bloqueos se devuelven en la hora local de la clínica con su desfase, por ejemplo
              <code className="dv-ic">2026-12-15T09:30:00-04:00</code>. Las marcas internas (<code className="dv-ic">created_at</code>, <code className="dv-ic">updated_at</code>) van en UTC.
            </p>
            <p className="dv-p">
              Al enviar una hora puedes incluir el desfase o la <code className="dv-ic">Z</code>, y se respeta tal cual. Si la envías sin desfase
              (<code className="dv-ic">2026-12-15T09:30:00</code>) se interpreta como hora local de la clínica, que es lo que guardan la mayoría de sistemas de gestión.
              La zona de la clínica está en <code className="dv-ic">GET /me</code>.
            </p>
          </section>

          <section id="ids" className="dv-sec">
            <h2>Tus ids</h2>
            <p className="dv-p">
              Citas, pacientes, profesionales, servicios y bloqueos tienen un campo <code className="dv-ic">external_id</code> para guardar tu id. Es único dentro de la clínica.
              En cualquier ruta con <code className="dv-ic">{'{id}'}</code> y en los campos <code className="dv-ic">*_id</code> puedes usar el id de IAEVA o <code className="dv-ic">ext:</code> seguido del tuyo:
            </p>
            <Code>{`GET ${API_BASE}/appointments/ext:CITA-88213
{"professional_id": "ext:DR-04", "service_id": "ext:SRV-12", ...}`}</Code>
          </section>

          <section id="idempotencia" className="dv-sec">
            <h2>Reintentos seguros</h2>
            <p className="dv-p">
              Si una petición de creación se corta, no sabes si llegó. Envía siempre <code className="dv-ic">Idempotency-Key</code> (por ejemplo, tu id de la cita) al crear citas:
              repetir la petición con la misma clave devuelve la cita ya creada con estado 200 en lugar de duplicarla. Enviar el mismo <code className="dv-ic">external_id</code> tiene el mismo efecto.
              Cancelar es idempotente por naturaleza, y un <code className="dv-ic">POST /blocks</code> con <code className="dv-ic">external_id</code> actualiza en lugar de duplicar.
            </p>
          </section>

          <section id="paginacion" className="dv-sec">
            <h2>Paginación</h2>
            <p className="dv-p">
              Los listados de citas, pacientes y bloqueos devuelven <code className="dv-ic">data</code>, <code className="dv-ic">has_more</code> y <code className="dv-ic">next_cursor</code>,
              ordenados por fecha de modificación. Para la página siguiente repite la misma petición con <code className="dv-ic">cursor=next_cursor</code>. El orden por modificación hace que
              un registro que cambia mientras paginas aparezca después, nunca se pierda.
            </p>
          </section>

          <section id="webhooks" className="dv-sec">
            <h2>Webhooks</h2>
            <p className="dv-p">
              IAEVA envía un <code className="dv-ic">POST</code> con JSON a tu URL cada vez que pasa algo. Cualquier respuesta 2xx en menos de 10 segundos confirma la entrega.
              Si falla, se reintenta al cabo de 1 min, 5 min, 30 min, 2 h, 6 h, 12 h y 24 h. No se siguen redirecciones.
            </p>
            <dl className="dv-fields mt-4">
              {Object.entries(EVENT_DESCRIPTIONS).map(([ev, d]) => (
                <div key={ev}><dt><code>{ev}</code></dt><dd>{d}</dd></div>
              ))}
            </dl>
            <Code label="Ejemplo de aviso">{EVENT_EXAMPLE}</Code>
            <p className="dv-p">
              <strong>Trata cada aviso como «este recurso cambió».</strong> El cuerpo lleva el estado vigente en el momento del envío, no un diff.
              El orden de llegada no está garantizado: compara <code className="dv-ic">updated_at</code> antes de sobrescribir y usa <code className="dv-ic">IAEVA-Delivery</code> para descartar duplicados.
            </p>
            <h3 className="text-lg font-semibold text-slate-900 mt-8">Verificar la firma</h3>
            <p className="dv-p">
              <code className="dv-ic">IAEVA-Signature</code> contiene <code className="dv-ic">t</code> (segundos Unix) y <code className="dv-ic">v1</code>, el HMAC-SHA256 en hexadecimal de
              <code className="dv-ic">t + &quot;.&quot; + cuerpo</code> con el secreto del endpoint. Rechaza firmas de más de 5 minutos.
            </p>
            <div className="dv-two">
              <Code label="Node.js">{VERIFY_NODE}</Code>
              <Code label="Python">{VERIFY_PY}</Code>
            </div>
          </section>

          <section id="asistente" className="dv-sec">
            <h2>Datos para el asistente</h2>
            <p className="dv-p">
              El asistente de WhatsApp usa el catálogo, los horarios, la disponibilidad y el campo <code className="dv-ic">assistant_notes</code> del paciente para atenderle mejor
              («prefiere la mañana», «le gusta que le traten de usted»). Ese texto lo lee un modelo de IA: <strong>no envíes diagnósticos, tratamientos ni ningún otro dato clínico</strong>.
              Las notas de las citas (<code className="dv-ic">notes</code>) son internas y el asistente no las ve.
            </p>
          </section>

          <section id="errores" className="dv-sec">
            <h2>Errores</h2>
            <Code>{`{
  "error": { "code": "slot_unavailable", "message": "Ese horario ya está ocupado…" },
  "request_id": "req_8f2c4b1e9a7d3f6c0b21"
}`}</Code>
            <dl className="dv-fields mt-4">
              {ERROR_CODES.map((e) => (
                <div key={e.code}>
                  <dt><code>{e.code}</code><span className="dv-type">{e.status}</span></dt>
                  <dd>{rich(e.meaning)}</dd>
                </div>
              ))}
            </dl>
          </section>

          <section id="limites" className="dv-sec">
            <h2>Límites</h2>
            <p className="dv-p">
              120 peticiones por minuto por clave. Cada respuesta incluye <code className="dv-ic">X-RateLimit-Remaining</code> y <code className="dv-ic">X-Request-Id</code>.
              Hasta 200 resultados por página y 5 endpoints de webhook por clínica. La API es estable: añadiremos campos sin aviso, pero nunca quitaremos ni renombraremos
              uno dentro de <code className="dv-ic">/v1</code>.
            </p>
          </section>

          {groups.map((group) => (
            <section key={group} className="dv-sec">
              <h2>{group}</h2>
              {ENDPOINTS.filter((e) => e.group === group).map((e) => <EndpointBlock key={e.id} e={e} />)}
            </section>
          ))}

          <footer className="dv-foot">
            ¿Dudas o algo que falta? Escríbenos desde el panel de la clínica o a hola@iaeva.com con el <code className="dv-ic">request_id</code> de la llamada.
          </footer>
        </main>
      </div>
    </div>
  );
}

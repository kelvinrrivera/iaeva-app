import { Fragment } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { prisma } from '@/lib/db';
import ClinicActions from '@/components/admin/prospecting/ClinicActions';
import { Card, CLASS_LABEL, fecha, STATUS_LABEL, SubNav } from '@/components/admin/prospecting/ui';
import { requireOwnerPage } from '@/lib/admin-page';

export const dynamic = 'force-dynamic';

const MSG_STATUS: Record<string, string> = { RESERVED: 'Reservado', SENT: 'Enviado', BOUNCED: 'Rebotado', COMPLAINED: 'Queja', FAILED: 'Falló', RECEIVED: 'Recibido' };

export default async function ClinicaPage({ params }: { params: Promise<{ id: string }> }) {
  await requireOwnerPage();
  const { id } = await params;
  if (!/^c[a-z0-9]{24}$/.test(id)) notFound();
  const c = await prisma.prospectClinic.findUnique({
    where: { id },
    include: {
      variant: { select: { key: true } },
      messages: { orderBy: { createdAt: 'asc' } },
    },
  });
  if (!c) notFound();
  const shop = c.shopId
    ? await prisma.shop.findUnique({ where: { id: c.shopId }, select: { id: true, name: true, subscriptionStatus: true, whatsappEnabled: true, trialEnd: true } })
    : null;

  const facts: Array<[string, React.ReactNode]> = [
    ['Estado', STATUS_LABEL[c.status] ?? c.status],
    ['Lugar', `${c.city} (${c.country}) · ${c.category}`],
    ['Email', c.email ?? '—'],
    ['Web', c.website ? <a href={c.website} target="_blank" rel="noopener noreferrer" className="text-fuchsia-700 hover:underline">{c.webDomain ?? c.website}</a> : '—'],
    ['Teléfono', c.phone ?? '—'],
    ['Valoración', c.rating ? `${c.rating} (${c.reviewCount ?? 0} reseñas)` : '—'],
    ['Señales', [c.hasWhatsappLink ? 'WhatsApp en la web' : 'sin WhatsApp en la web', c.hasOnlineBooking ? 'reserva en línea' : 'sin reserva en línea'].join(' · ')],
    ['Puntos', c.score],
    ['Secuencia', `paso ${c.sequenceStep} de 3${c.nextSendAt ? ` · próximo ${fecha(c.nextSendAt)}` : ''}`],
    ['Variante', c.variant?.key ?? '—'],
    ['Descubierta', fecha(c.discoveredAt)],
  ];

  return (
    <div className="space-y-6 max-w-5xl">
      <h1 className="text-xl font-black text-charcoal">Prospección automática</h1>
      <SubNav current="clinicas" />
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link href="/admin/prospeccion/clinicas" className="text-xs font-semibold text-gray-500 hover:text-charcoal">Volver a clínicas</Link>
          <h2 className="text-lg font-black text-charcoal mt-1">{c.name}</h2>
        </div>
        <ClinicActions
          clinicId={c.id}
          canSuppress={c.status !== 'SUPPRESSED'}
          canRequeue={c.status !== 'SUPPRESSED' && !!c.email && c.sequenceStep < 3 && !['TRIAL', 'PAYING'].includes(c.status)}
        />
      </div>

      <div className="grid md:grid-cols-3 gap-4">
        <div className="md:col-span-2">
          <Card title="Ficha">
            <dl className="grid grid-cols-[140px_1fr] gap-y-2 text-sm">
              {facts.map(([k, v]) => (<Fragment key={k}><dt className="text-gray-500">{k}</dt><dd className="text-charcoal">{v}</dd></Fragment>))}
            </dl>
          </Card>
        </div>
        <Card title="Alta en IAEVA">
          {shop ? (
            <div className="text-sm space-y-1">
              <Link href={`/admin/shops/${shop.id}`} className="font-semibold text-charcoal hover:text-fuchsia-700">{shop.name}</Link>
              <p className="text-gray-600">Suscripción: {shop.subscriptionStatus ?? '—'}</p>
              <p className="text-gray-600">WhatsApp: {shop.whatsappEnabled ? 'conectado' : 'sin conectar'}</p>
              {shop.trialEnd && <p className="text-gray-600">Fin de la prueba: {fecha(shop.trialEnd)}</p>}
            </div>
          ) : <p className="text-sm text-gray-500">Todavía no se ha dado de alta.</p>}
        </Card>
      </div>

      <Card title="Conversación" subtitle={`${c.messages.length} mensajes`}>
        {c.messages.length === 0 ? <p className="text-sm text-gray-500">Aún no se le ha escrito.</p> : (
          <ol className="space-y-3">
            {c.messages.map((m) => {
              const inbound = m.direction === 'IN';
              const agent = m.classification?.startsWith('agent:');
              const cls = inbound && m.classification ? CLASS_LABEL[m.classification] ?? m.classification : null;
              return (
                <li key={m.id} className={`rounded-xl border p-4 ${inbound ? 'border-fuchsia-200 bg-fuchsia-50/40 md:mr-16' : 'border-gray-200 md:ml-16'}`}>
                  <p className="text-[11px] text-gray-500">
                    {inbound ? 'La clínica' : agent ? 'Agente IA' : `Email ${m.step ?? ''} de la secuencia`} · {MSG_STATUS[m.status] ?? m.status} · {fecha(m.sentAt ?? m.createdAt)}
                    {cls ? ` · ${cls}` : ''}
                    {m.status === 'FAILED' && m.classification ? ` · ${m.classification}` : ''}
                  </p>
                  {m.subject && <p className="text-sm font-bold text-charcoal mt-1">{m.subject}</p>}
                  {m.body && <pre className="mt-1 text-sm text-gray-700 whitespace-pre-wrap font-sans">{m.body}</pre>}
                </li>
              );
            })}
          </ol>
        )}
      </Card>
    </div>
  );
}

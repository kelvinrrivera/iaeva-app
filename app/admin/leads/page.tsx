import Link from 'next/link';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { requireOwnerPage } from '@/lib/admin-page';
import { ATTENTION_LABEL, countryName, isLeadStage, leadAttention, LEAD_STAGES, STAGE_LABEL } from '@/lib/leads/demo-lead';
import { Card, td, th } from '@/components/admin/prospecting/ui';
import { AttentionTag, dia, fechaHora, leadTitle, StageTag } from '@/components/admin/leads/ui';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Leads | IAEVA' };

const LIMIT = 200;
const withDemo = { appointment: { select: { status: true, startTime: true, endTime: true } } } as const;
const ORDER = ['overdue', 'today', 'demo_past', 'demo_cancelled', 'no_next_step'];

export default async function LeadsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireOwnerPage();
  const sp = await searchParams;
  const stage = isLeadStage(sp.stage) ? sp.stage : undefined;
  const q = (typeof sp.q === 'string' ? sp.q : '').trim().slice(0, 100);
  const digits = q.replace(/\D/g, '');

  const search: Prisma.DemoLeadWhereInput = q ? {
    OR: [
      ...(['clinicName', 'contactName', 'website', 'currentSystem'] as const).map((f) => ({ [f]: { contains: q, mode: 'insensitive' as const } })),
      ...(digits.length >= 4 ? [{ phone: { contains: digits } }] : []),
    ],
  } : {};
  const [rows, counts, open] = await Promise.all([
    prisma.demoLead.findMany({ where: { ...search, ...(stage ? { stage } : {}) }, orderBy: { updatedAt: 'desc' }, take: LIMIT, include: withDemo }),
    prisma.demoLead.groupBy({ by: ['stage'], _count: { _all: true } }),
    prisma.demoLead.findMany({ where: { stage: { notIn: ['WON', 'LOST'] } }, orderBy: { updatedAt: 'desc' }, take: 1000, include: withDemo }),
  ]);
  const now = new Date();
  const count = (s: string) => counts.find((c) => c.stage === s)?._count._all ?? 0;
  const total = counts.reduce((n, c) => n + c._count._all, 0);
  const pending = open
    .flatMap((l) => { const why = leadAttention(l, now); return why ? [{ lead: l, why }] : []; })
    .sort((a, b) => ORDER.indexOf(a.why) - ORDER.indexOf(b.why) || (a.lead.nextStepAt?.getTime() ?? 0) - (b.lead.nextStepAt?.getTime() ?? 0));

  const href = (s?: string) => {
    const u = new URLSearchParams({ ...(s ? { stage: s } : {}), ...(q ? { q } : {}) }).toString();
    return `/admin/leads${u ? `?${u}` : ''}`;
  };
  const tab = (active: boolean) =>
    `px-3 py-1.5 rounded-lg text-sm font-semibold ${active ? 'bg-charcoal text-white' : 'bg-white border border-gray-200 text-gray-600 hover:border-gray-400'}`;

  return (
    <div className="space-y-6 max-w-6xl">
      <div>
        <h1 className="text-xl font-black text-charcoal">Leads</h1>
        <p className="text-sm text-gray-500 mt-1">Cada persona que reserva una demo, por la web o por WhatsApp, aparece aquí sola.</p>
      </div>

      {pending.length > 0 && (
        <Card title={`Te toca a ti (${pending.length})`} subtitle="Seguimientos que vencen y demos que hay que actualizar">
          <ul className="divide-y divide-gray-100 -my-2">
            {pending.slice(0, 12).map(({ lead, why }) => (
              <li key={lead.id}>
                <Link href={`/admin/leads/${lead.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 group">
                  <AttentionTag why={why}>{ATTENTION_LABEL[why]}</AttentionTag>
                  <span className="text-sm font-semibold text-charcoal group-hover:text-fuchsia-700">{leadTitle(lead)}</span>
                  {lead.nextStep && <span className="text-sm text-gray-600">{lead.nextStep}{lead.nextStepAt ? `, ${dia(lead.nextStepAt)}` : ''}</span>}
                </Link>
              </li>
            ))}
          </ul>
          {pending.length > 12 && <p className="text-xs text-gray-500 mt-3">Y {pending.length - 12} más. Están en la lista de abajo.</p>}
        </Card>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="Etapas" className="flex flex-wrap gap-1.5">
          <Link href={href()} aria-current={!stage ? 'page' : undefined} className={tab(!stage)}>Todos {total}</Link>
          {LEAD_STAGES.map((s) => (
            <Link key={s} href={href(s)} aria-current={stage === s ? 'page' : undefined} className={tab(stage === s)}>{STAGE_LABEL[s]} {count(s)}</Link>
          ))}
        </nav>
        <form method="get" role="search" className="flex gap-2">
          {stage && <input type="hidden" name="stage" value={stage} />}
          <input name="q" defaultValue={q} aria-label="Buscar leads" placeholder="Clínica, persona o teléfono" className="w-56 bg-white border border-gray-200 rounded-lg px-3 py-1.5 text-sm text-charcoal" />
          <button className="px-3 py-1.5 rounded-lg bg-charcoal text-white text-sm font-semibold">Buscar</button>
        </form>
      </div>

      <section className="bg-white border border-gray-200 rounded-2xl px-5 py-3">
        {rows.length === 0 ? (
          <p className="text-sm text-gray-500 py-6 text-center">
            {q || stage ? 'Ningún lead con este filtro.' : 'Aún no hay leads. El primero aparecerá cuando alguien reserve una demo en iaeva.com/reservar-demo.'}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px]">
              <thead><tr className="border-b border-gray-100">{['Clínica', 'País', 'Sucursales', 'Sistema actual', 'Demo', 'Etapa', 'Próximo paso'].map((t) => <th key={t} scope="col" className={th}>{t}</th>)}</tr></thead>
              <tbody>
                {rows.map((l) => (
                  <tr key={l.id} className="border-b border-gray-50 last:border-0 align-top">
                    <td className={td}>
                      <Link href={`/admin/leads/${l.id}`} className="font-semibold text-charcoal hover:text-fuchsia-700">{leadTitle(l)}</Link>
                      {l.clinicName && l.contactName && <span className="block text-xs text-gray-500">{l.contactName}</span>}
                    </td>
                    <td className={td}>{countryName(l.country) || '—'}</td>
                    <td className={td}>{l.locations ?? '—'}</td>
                    <td className={`${td} max-w-[180px] truncate`}>{l.currentSystem ?? '—'}</td>
                    <td className={`${td} whitespace-nowrap`}>{l.appointment ? (l.appointment.status === 'CANCELLED' ? 'Cancelada' : fechaHora(l.appointment.startTime)) : '—'}</td>
                    <td className={td}><StageTag stage={l.stage} /></td>
                    <td className={`${td} max-w-[220px]`}>{l.nextStep ? <>{l.nextStep}{l.nextStepAt && <span className="block text-xs text-gray-500">{dia(l.nextStepAt)}</span>}</> : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {rows.length === LIMIT && <p className="text-xs text-gray-500 py-2">Se ven los {LIMIT} más recientes. Usa el buscador para llegar al resto.</p>}
      </section>
    </div>
  );
}

import Link from 'next/link';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/db';
import { Card, fecha, STATUS_LABEL, SubNav, td, th } from '@/components/admin/prospecting/ui';
import { requireOwnerPage } from '@/lib/admin-page';

export const dynamic = 'force-dynamic';

const PAGE = 50;
const STATUSES = ['QUEUED', 'IN_SEQUENCE', 'REPLIED', 'TRIAL', 'PAYING', 'DONE', 'SUPPRESSED', 'INELIGIBLE'] as const;

export default async function ClinicasPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireOwnerPage();
  const sp = await searchParams;
  const status = STATUSES.find((s) => s === sp.status);
  const country = sp.country && /^[A-Z]{2}$/.test(sp.country) ? sp.country : undefined;
  const q = sp.q?.trim().slice(0, 100) || undefined;
  const page = Math.max(1, Number(sp.page) || 1);

  const where: Prisma.ProspectClinicWhereInput = {
    ...(status ? { status } : {}),
    ...(country ? { country } : {}),
    ...(q ? { OR: [{ name: { contains: q, mode: 'insensitive' } }, { email: { contains: q.toLowerCase() } }, { webDomain: { contains: q.toLowerCase() } }, { city: { contains: q, mode: 'insensitive' } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.prospectClinic.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }],
      skip: (page - 1) * PAGE,
      take: PAGE,
      select: { id: true, name: true, city: true, country: true, category: true, email: true, status: true, score: true, sequenceStep: true, nextSendAt: true, updatedAt: true },
    }),
    prisma.prospectClinic.count({ where }),
  ]);
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const link = (p: number) => {
    const u = new URLSearchParams();
    if (status) u.set('status', status);
    if (country) u.set('country', country);
    if (q) u.set('q', q);
    u.set('page', String(p));
    return `/admin/prospeccion/clinicas?${u}`;
  };

  return (
    <div className="space-y-6 max-w-6xl">
      <h1 className="text-xl font-black text-charcoal">Prospección automática</h1>
      <SubNav current="clinicas" />
      <form className="flex flex-wrap items-end gap-2" method="get">
        <label className="text-xs font-semibold text-gray-500">Buscar
          <input name="q" defaultValue={q} placeholder="nombre, email, web o ciudad" className="mt-1 block w-64 border border-gray-200 rounded-lg px-3 py-2 text-sm text-charcoal" />
        </label>
        <label className="text-xs font-semibold text-gray-500">Estado
          <select name="status" defaultValue={status ?? ''} className="mt-1 block border border-gray-200 rounded-lg px-3 py-2 text-sm text-charcoal">
            <option value="">Todos</option>
            {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
        </label>
        <label className="text-xs font-semibold text-gray-500">País
          <select name="country" defaultValue={country ?? ''} className="mt-1 block border border-gray-200 rounded-lg px-3 py-2 text-sm text-charcoal">
            <option value="">Todos</option>
            {['MX', 'CO', 'CL', 'AR', 'PE'].map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <button className="px-4 py-2 rounded-xl bg-charcoal text-white text-sm font-bold">Filtrar</button>
      </form>

      <Card title={`${total} clínicas`} subtitle={`Página ${page} de ${pages}`}>
        {rows.length === 0 ? <p className="text-sm text-gray-500">Ninguna clínica con estos filtros.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead><tr className="border-b border-gray-100">{['Clínica', 'Lugar', 'Email', 'Estado', 'Paso', 'Próximo envío', 'Puntos', 'Actualizada'].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-gray-50">
                    <td className={td}><Link href={`/admin/prospeccion/clinicas/${r.id}`} className="font-semibold text-charcoal hover:text-fuchsia-700">{r.name}</Link><span className="block text-[11px] text-gray-400">{r.category}</span></td>
                    <td className={td}>{r.city} ({r.country})</td>
                    <td className={`${td} max-w-[220px] truncate`}>{r.email ?? '—'}</td>
                    <td className={td}>{STATUS_LABEL[r.status] ?? r.status}</td>
                    <td className={td}>{r.sequenceStep} / 3</td>
                    <td className={td}>{r.nextSendAt ? fecha(r.nextSendAt) : '—'}</td>
                    <td className={td}>{r.score}</td>
                    <td className={td}>{fecha(r.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {pages > 1 && (
          <nav className="flex justify-between mt-4 text-sm" aria-label="Paginación">
            {page > 1 ? <Link href={link(page - 1)} className="font-semibold text-charcoal hover:text-fuchsia-700">Anterior</Link> : <span />}
            {page < pages ? <Link href={link(page + 1)} className="font-semibold text-charcoal hover:text-fuchsia-700">Siguiente</Link> : <span />}
          </nav>
        )}
      </Card>
    </div>
  );
}

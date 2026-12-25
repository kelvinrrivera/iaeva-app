import { prisma } from '@/lib/db';
import { AddSuppression, RemoveSuppression } from '@/components/admin/prospecting/SuppressionControls';
import { Card, fecha, SubNav, td, th } from '@/components/admin/prospecting/ui';
import { requireOwnerPage } from '@/lib/admin-page';

export const dynamic = 'force-dynamic';

const KIND_LABEL: Record<string, string> = { EMAIL: 'Email', EMAIL_DOMAIN: 'Dominio de email', WEB_DOMAIN: 'Dominio web' };

function origin(reason: string): string {
  if (reason.startsWith('manual')) return 'Manual';
  if (reason === 'baja') return 'Enlace de baja';
  if (reason.startsWith('respuesta')) return 'Respondió';
  if (reason.includes('complain') || reason.includes('queja')) return 'Queja';
  if (reason.includes('bounce') || reason.includes('rebote')) return 'Rebote';
  return reason;
}

export default async function BajasPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireOwnerPage();
  const q = (await searchParams).q?.trim().toLowerCase().slice(0, 100) || undefined;
  const [rows, total] = await Promise.all([
    prisma.prospectSuppression.findMany({ where: q ? { value: { contains: q } } : {}, orderBy: { createdAt: 'desc' }, take: 200 }),
    prisma.prospectSuppression.count(),
  ]);
  return (
    <div className="space-y-6 max-w-5xl">
      <h1 className="text-xl font-black text-charcoal">Prospección automática</h1>
      <SubNav current="bajas" />
      <Card title="Añadir una baja a mano" subtitle="Nunca se escribirá a ese email, dominio de email o web. Los dominios de correo gratuito (gmail, hotmail…) solo se bloquean por email completo.">
        <AddSuppression />
      </Card>
      <Card title={`${total} bajas`} subtitle="Las pedidas por la clínica (enlace, respuesta, queja o rebote) no se pueden quitar">
        <form method="get" className="mb-4">
          <input name="q" defaultValue={q} placeholder="Buscar email o dominio" className="border border-gray-200 rounded-lg px-3 py-2 text-sm text-charcoal w-72" />
        </form>
        {rows.length === 0 ? <p className="text-sm text-gray-500">No hay bajas{q ? ' con esa búsqueda' : ''}.</p> : (
          <table className="w-full">
            <thead><tr className="border-b border-gray-100">{['Valor', 'Tipo', 'Origen', 'Fecha', ''].map((h, i) => <th key={i} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-gray-50">
                  <td className={`${td} font-semibold text-charcoal`}>{r.value}</td>
                  <td className={td}>{KIND_LABEL[r.kind] ?? r.kind}</td>
                  <td className={td}>{origin(r.reason)}</td>
                  <td className={td}>{fecha(r.createdAt)}</td>
                  <td className={td}>{r.reason.startsWith('manual') && <RemoveSuppression id={r.id} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

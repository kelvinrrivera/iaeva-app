import { requireOwnerPage } from '@/lib/admin-page';
import AdminSidebar from '@/components/admin/AdminSidebar';

export const dynamic = 'force-dynamic';

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  // Sin sesión → /login. Con sesión pero sin ser propietario → 404, para no revelar que
  // /admin existe (igual que /api/admin).
  const email = await requireOwnerPage();

  return (
    <div className="min-h-screen bg-gray-50 md:flex">
      <AdminSidebar />
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 border-b border-gray-200 bg-white flex items-center justify-between px-4 md:px-6">
          <div>
            <p className="text-xs text-gray-400 uppercase tracking-wider">Modo Owner</p>
            <p className="text-sm font-bold text-charcoal">{email}</p>
          </div>
          <span className="text-[11px] px-2.5 py-1 rounded-full bg-fuchsia-100 text-fuchsia-700 font-bold">
            Administración global
          </span>
        </header>
        <main className="flex-1 p-4 md:p-6 overflow-y-auto">{children}</main>
      </div>
    </div>
  );
}

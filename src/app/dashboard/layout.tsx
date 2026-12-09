import { DashboardSessionBar } from '@/components/layout/DashboardSessionBar';
import { DashboardMobileNav, Sidebar } from '@/components/layout/Sidebar';
import { LiveUpdatesProvider } from '@/lib/api/useLiveUpdates';

/** Every dashboard page: navigation on the left (a link row on phones), the session bar on top, live updates. */
export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <LiveUpdatesProvider>
      <div className="flex min-h-screen">
        <Sidebar />
        <div className="flex-1 min-w-0">
          <DashboardSessionBar />
          <DashboardMobileNav />
          {children}
        </div>
      </div>
    </LiveUpdatesProvider>
  );
}

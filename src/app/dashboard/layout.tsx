import { DashboardSessionBar } from '@/components/layout/DashboardSessionBar';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <DashboardSessionBar />
      {children}
    </>
  );
}

import { loadDashboard } from '../server/dashboard-source';
import { DashboardView } from './_components/DashboardView';

export const dynamic = 'force-dynamic';

export default async function Page({ searchParams }: { searchParams: Promise<{ demo?: string; view?: string }> }) {
  const sp = await searchParams;
  const { data, error } = await loadDashboard(sp.demo);
  return <DashboardView data={data} error={error} initialView={sp.view} />;
}

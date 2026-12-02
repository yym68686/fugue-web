import { Suspense } from 'react';
import AppLayout from '@/components/AppLayout';
import { PageLoadingContent } from '@/components/PageSkeleton';
import AdminStoragePanel from '@/components/admin/AdminStoragePanel';
import { requireActiveAdminPageSession } from '@/lib/auth/page-access';
import { getAdminStorageOverview } from '@/lib/fugue/console';
import { withPageTiming } from '@/lib/server/with-page-timing';

export const dynamic = 'force-dynamic';

export default async function AdminStoragePage() {
  await requireActiveAdminPageSession();
  return (
    <AppLayout>
      <Suspense fallback={<PageLoadingContent page="admin-storage" />}>
        <AdminStorageContent />
      </Suspense>
    </AppLayout>
  );
}

const AdminStorageContent = withPageTiming('/admin/storage', async () => {
  // A transient provider error must leave the page usable for a retry.
  const initial = await getAdminStorageOverview().catch(() => null);
  return <AdminStoragePanel initial={initial} />;
});

import AppLayout from "@/components/AppLayout";
import UsersTable, { type AdminUserRow } from "@/components/admin/UsersTable";
import { rollupTenantDiskUsage } from "@/lib/admin/tenant-disk-usage";
import { listAppUsers } from "@/lib/app-users/store";
import { requireActiveAdminPageSession } from "@/lib/auth/page-access";
import { queryDb } from "@/lib/db/pool";
import { getPlatformDiskUsageSnapshot, listTenantBillingSummaries } from "@/lib/fugue/console";
import { getRequestI18n } from "@/lib/i18n/server";
import { withPageTiming } from "@/lib/server/with-page-timing";

export const dynamic = "force-dynamic";

async function getTopupTotals() {
  const { rows } = await queryDb<{ user_email: string; total_cents: string | number }>(`
    SELECT user_email, SUM(amount_cents) AS total_cents
    FROM app_billing_topups WHERE status = 'completed' GROUP BY user_email
  `);
  return new Map(rows.map(row => [row.user_email, Number(row.total_cents)]));
}

async function getWorkspaceOwners() {
  const { rows } = await queryDb<{ user_email: string; tenant_id: string }>(
    "SELECT user_email, tenant_id FROM app_workspaces",
  );
  return new Map(rows.map(row => [row.user_email, row.tenant_id]));
}

export default withPageTiming("/admin/users", async function AdminUsersPage() {
  await requireActiveAdminPageSession();
  const { t } = await getRequestI18n();
  const [users, topups, owners] = await Promise.all([
    listAppUsers().catch(() => null),
    getTopupTotals().catch(() => null),
    getWorkspaceOwners().catch(() => null),
  ]);
  const tenantIds = [...new Set((users ?? []).flatMap(user => {
    const tenantId = owners?.get(user.email);
    return tenantId ? [tenantId] : [];
  }))];
  const [billing, disks] = await Promise.all([
    listTenantBillingSummaries(tenantIds, true).catch(() => null),
    tenantIds.length ? getPlatformDiskUsageSnapshot().catch(() => null) : undefined,
  ]);
  const billingByTenant = new Map(billing?.billings.map(summary => [summary.tenant_id, summary]));
  const missingTenants = new Set(billing?.missingTenantIds);
  const diskByTenant = disks && rollupTenantDiskUsage(tenantIds.filter(id => !missingTenants.has(id)), disks);
  const rows: AdminUserRow[] = (users ?? []).map(user => {
    const tenantId = owners?.get(user.email);
    const summary = tenantId ? billingByTenant.get(tenantId) : undefined;
    const { email, name, status, isAdmin, lastLoginAt } = user;
    return {
      email, name, status, isAdmin, lastLoginAt,
      tenantId: summary ? tenantId : undefined,
      cap: summary?.managed_cap,
      balance: summary?.balance_microcents,
      toppedUpCents: topups?.get(email) ?? (topups ? 0 : undefined),
      serviceCount: summary?.app_count,
      cpu: summary?.current_usage?.cpu_millicores,
      memory: summary?.current_usage?.memory_bytes,
      disk: tenantId ? diskByTenant?.get(tenantId) : undefined,
    };
  });
  const errors = [
    users === null && t("Unable to load users."),
    owners === null && t("Unable to load workspaces."),
    billing === null && t("Billing and usage data are temporarily unavailable."),
    disks === null && t("Unable to load disk usage."),
    topups === null && t("Unable to load top-ups."),
  ].filter((error): error is string => Boolean(error));
  return <AppLayout><div className="page users-page">
    <UsersTable rows={rows} errors={errors} available={users !== null} />
  </div></AppLayout>;
});

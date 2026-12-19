import { Suspense } from 'react';
import Icon from "@/components/ui/Icon";
import { withPageTiming } from '@/lib/server/with-page-timing';
import { queryDb } from '@/lib/db/pool';
import AppLayout from '@/components/AppLayout';
import { BillingTopup } from '@/lib/types';
import { requireActivePageSession } from '@/lib/auth/page-access';
import { getWorkspaceAccessByEmail } from '@/lib/workspace/store';
import { WorkspaceStorage } from "@/components/billing/WorkspaceStorage";
import { getBillingSummary, workspaceCapacity } from '@/lib/fugue/console';
import { BillingCapEditor } from '@/components/billing/BillingCapEditor';
import { BillingPausedWorkloads } from '@/components/billing/BillingPausedWorkloads';
import { AddCreditsButton } from '@/components/billing/AddCreditsButton';
import { getRequestI18n } from '@/lib/i18n/server';
import type { TranslateFn } from '@/lib/i18n/translate';

export const dynamic = 'force-dynamic';

const MICRO_CENTS_PER_DOLLAR = 100_000_000;

async function getTopups(userEmail: string): Promise<BillingTopup[]> {
  const result = await queryDb<BillingTopup>(
    `
    SELECT request_id, provider, user_email, tenant_id, product_id, units,
           amount_cents, status, checkout_id, order_id, currency, payer_email,
           completed_at, failed_at, created_at, updated_at
    FROM app_billing_topups
    WHERE user_email = $1
    ORDER BY created_at DESC
  `,
    [userEmail],
  );
  return result.rows;
}

// Best-effort: the managed-cap editor is a bonus, so a billing-sync failure or
// a workspace-less account degrades gracefully to the top-up history alone.
async function getBilling(userEmail: string) {
  const workspace = await getWorkspaceAccessByEmail(userEmail);
  if (!workspace) return null;
  try {
    const billing = await getBillingSummary(workspace.adminKeySecret, true);
    if (!workspace.tenantId || billing.tenant_id !== workspace.tenantId) return null;
    const capacity = await workspaceCapacity(workspace).catch(() => undefined);
    return { billing, capacity };
  } catch {
    return null;
  }
}

function fmtMoney(cents: number, currency = 'USD') {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
  }).format(cents / 100);
}

function fmtMicro(microcents: number, currency = 'USD', maxFractionDigits = 2) {
  const amount = microcents / MICRO_CENTS_PER_DOLLAR;
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits:
      amount !== 0 && Math.abs(amount) < 0.01 ? 6 : maxFractionDigits,
  }).format(amount);
}

function fmtRunway(hours: number | null | undefined, t: TranslateFn): string {
  if (hours === null || hours === undefined || !Number.isFinite(hours)) return '—';
  if (hours < 1) return t('{count} min', { count: Math.round(hours * 60) });
  if (hours < 48) return t('{count} hr', { count: Math.round(hours) });
  return t('{count} days', { count: Math.round(hours / 24) });
}

const statusChip: Record<string, string> = {
  completed: 'ok',
  pending: 'warn',
  processing: 'run',
  failed: 'err',
};

const statusLabel: Record<string, string> = {
  completed: 'Completed',
  pending: 'Pending payment',
  processing: 'Processing',
  failed: 'Failed',
};

// Backend billing-event types → human labels + chip tone. `config-updated`
// events don't move the balance (amount 0); everything else is a real credit
// or debit against the prepaid balance.
const eventLabel: Record<string, string> = {
  'balance-adjusted': 'Admin adjustment',
  'top-up': 'Top-up',
  'config-updated': 'Cap change',
  usage: 'Usage charge',
};

const eventChip: Record<string, string> = {
  'balance-adjusted': 'run',
  'top-up': 'ok',
  'config-updated': 'idle',
  usage: 'warn',
};

// Describe a balance event's source: the admin actor, the creem note, or the
// resource spec it recorded.
function eventDetail(meta: Record<string, string> | null | undefined, t: TranslateFn): string {
  if (!meta) return '';
  if (meta.source === 'platform-admin' || meta.actor_type) {
    return meta.actor_id ? `${meta.source || 'admin'} · ${meta.actor_id}` : meta.source || '';
  }
  if (meta.note) return meta.note;
  const spec: string[] = [];
  if (meta.cpu_millicores) spec.push(`${Number(meta.cpu_millicores) / 1000} CPU`);
  if (meta.memory_mebibytes) spec.push(`${Number(meta.memory_mebibytes) / 1024} GiB`);
  if (meta.storage_gibibytes) spec.push(t('{count} GiB storage', { count: meta.storage_gibibytes }));
  return spec.join(' / ');
}

export default withPageTiming('/billing', async function BillingPage() {
  const { session } = await requireActivePageSession();
  const { t, locale } = await getRequestI18n();
  const [topups, workspace] = await Promise.all([
    getTopups(session.email),
    getBilling(session.email),
  ]);

  const billing = workspace?.billing;
  const capacity = workspace?.capacity;
  const completed = topups.filter((t) => t.status === 'completed');
  const totalCents = completed.reduce((s, t) => s + t.amount_cents, 0);
  const pendingCount = topups.filter((t) => t.status === 'pending').length;
  const currency = billing?.price_book.currency || 'USD';
  // The backend ledger already merges admin adjustments (balance-adjusted) and
  // real paid top-ups. Show the newest first.
  const events = (billing?.events ?? [])
    .slice()
    .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));

  return (
    <AppLayout>
      <div className="page">
        <div className="phead">
          <h1>{t('Billing & credits')}</h1>
          <div className="actions">
            <Suspense fallback={
              <button className="btn primary" disabled>
                <Icon name="Plus" />
                {t('Add credits')}
              </button>
            }>
              <AddCreditsButton />
            </Suspense>
          </div>
        </div>

        <div className="kpi-row kpi-row-four">
          <div className="kpi">
            <div className="k">{billing ? t('Credit balance') : t('Total purchased')}</div>
            <div className="v">
              {billing ? fmtMicro(billing.balance_microcents, currency) : fmtMoney(totalCents)}
            </div>
            {!billing && <div className="d">{locale === 'zh-CN' ? '余额暂不可用' : 'Balance unavailable'}</div>}
          </div>
          <div className="kpi">
            <div className="k">{t('Current rate')}</div>
            <div className="v">
              {billing ? fmtMicro(billing.hourly_rate_microcents, currency) : '—'}
              <small> {t('/hr')}</small>
            </div>
            <div className="d">{t('Based on resource cap')}</div>
          </div>
          <div className="kpi">
            <div className="k">{t('Monthly estimate')}</div>
            <div className="v">
              {billing ? fmtMicro(billing.monthly_estimate_microcents, currency) : '—'}
            </div>
            {billing && <div className="d">{t('{count} hr/month', { count: billing.price_book.hours_per_month })}</div>}
          </div>
          <div className="kpi">
            <div className="k">{t('Runway')}</div>
            <div className="v">{billing ? fmtRunway(billing.runway_hours, t) : '—'}</div>
            {pendingCount > 0 && <div className="d">{t('{count} pending payment', { count: pendingCount })}</div>}
          </div>
        </div>

        {billing && <BillingPausedWorkloads workloads={billing.paused_workloads ?? []}
          balancePositive={billing.balance_microcents > 0} chinese={locale === 'zh-CN'} />}
        {capacity && <WorkspaceStorage key={`${capacity.revision}-${capacity.change_id ?? "active"}`} capacity={capacity} />}
        {billing && capacity === undefined && <p role="status">{t("Storage could not be verified. Refresh before continuing.")}</p>}
        {billing && <BillingCapEditor key={`${billing.tenant_id}-${billing.managed_cap.storage_gibibytes}`}
          initial={billing} computeOnly={capacity !== null} />}

        {billing && (
          <div className="panel">
            <div className="panel-h">
              <h3>{t('Pricing')}</h3>
              <div className="tail eyebrow">{currency}</div>
            </div>
            <table className="tbl">
              <thead>
                <tr>
                  <th>{t('Resource')}</th>
                  <th>{t('Rate')}</th>
                  <th>{t('Unit')}</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td>CPU</td>
                  <td>
                    {fmtMicro(
                      billing.price_book.cpu_microcents_per_millicore_hour * 1000,
                      currency,
                    )}
                  </td>
                  <td className="faint">{t('per core · per hour')}</td>
                </tr>
                <tr>
                  <td>{t('Memory')}</td>
                  <td>
                    {fmtMicro(
                      billing.price_book.memory_microcents_per_mib_hour * 1024,
                      currency,
                    )}
                  </td>
                  <td className="faint">{t('per GiB · per hour')}</td>
                </tr>
                <tr>
                  <td>{t('Storage')}</td>
                  <td>
                    {fmtMicro(billing.price_book.storage_microcents_per_gib_hour, currency)}
                  </td>
                  <td className="faint">{t('per GiB · per hour')}</td>
                </tr>
              </tbody>
            </table>
          </div>
        )}

        {billing ? (
          <div className="panel">
            <div className="panel-h">
              <h3>{t('Balance changes')}</h3>
            </div>
            <div className="table-scroll" tabIndex={0} role="region" aria-label={t('Balance changes')}>
            <table className="tbl billing-events">
              <thead>
                <tr>
                  <th>{t('Type')}</th>
                  <th>{t('Amount')}</th>
                  <th>{t('Balance after')}</th>
                  <th>{t('Details')}</th>
                  <th>{t('Time')}</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e) => (
                  <tr key={e.id}>
                    <td>
                      <span className={`chip ${eventChip[e.type] || 'idle'}`}>
                        {eventLabel[e.type] ? t(eventLabel[e.type]) : e.type}
                      </span>
                      <div className="billing-mobile-detail">
                        <dl><dt>{t('Balance after')}</dt><dd>{fmtMicro(e.balance_after_microcents, currency)}</dd></dl>
                        {eventDetail(e.metadata, t) || '—'}
                      </div>
                    </td>
                    <td>
                      {e.amount_microcents === 0
                        ? '—'
                        : `${e.amount_microcents > 0 ? '+' : ''}${fmtMicro(e.amount_microcents, currency)}`}
                    </td>
                    <td>{fmtMicro(e.balance_after_microcents, currency)}</td>
                    <td className="faint">{eventDetail(e.metadata, t) || '—'}</td>
                    <td className="faint">
                      {e.created_at
                        ? new Date(e.created_at).toLocaleString(locale, {
                            year: '2-digit',
                            month: '2-digit',
                            day: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            {events.length === 0 && <div className="empty">{t('No balance changes')}</div>}
          </div>
        ) : (
          <div className="panel">
            <div className="panel-h">
              <h3>{t('Top-up history')}</h3>
              <div className="tail eyebrow">{t('{count} total', { count: topups.length })}</div>
            </div>
            <table className="tbl">
              <thead>
                <tr>
                  <th>{t('Request ID')}</th>
                  <th>{t('Account')}</th>
                  <th>{t('Credits')}</th>
                  <th>{t('Amount')}</th>
                  <th>{t('Status')}</th>
                  <th>{t('Time')}</th>
                </tr>
              </thead>
              <tbody>
                {topups.map((tp) => (
                  <tr key={tp.request_id}>
                    <td>{tp.request_id}</td>
                    <td>{tp.user_email}</td>
                    <td>{t('{count} units', { count: tp.units })}</td>
                    <td>{fmtMoney(tp.amount_cents, tp.currency || 'USD')}</td>
                    <td>
                      <span className={`chip ${statusChip[tp.status] || 'idle'}`}>
                        {statusLabel[tp.status] ? t(statusLabel[tp.status]) : tp.status}
                      </span>
                    </td>
                    <td className="faint">
                      {new Date(tp.created_at).toLocaleString('zh-CN', {
                        month: '2-digit',
                        day: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {topups.length === 0 && <div className="empty">{t('No top-up records')}</div>}
          </div>
        )}
      </div>
    </AppLayout>
  );
});

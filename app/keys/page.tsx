import { queryDb } from '@/lib/db/pool';
import { withPageTiming } from '@/lib/server/with-page-timing';
import AppLayout from '@/components/AppLayout';
import RowActions from '@/components/ui/RowActions';
import NewKeyButton from '@/components/keys/NewKeyButton';
import KeyRowActions from '@/components/keys/KeyRowActions';
import CopyKeyButton from '@/components/keys/CopyKeyButton';
import { ApiKey } from '@/lib/types';
import { requireActivePageSession } from '@/lib/auth/page-access';
import { getAuthContext } from '@/lib/fugue/console';
import { grantableWorkspaceScopes } from '@/lib/workspace/api-key-scopes';
import { getWorkspaceAccessByEmail } from '@/lib/workspace/store';
import { getRequestI18n } from '@/lib/i18n/server';
import type { TranslateFn } from '@/lib/i18n/translate';

export const dynamic = 'force-dynamic';

// Scopes the "New key" modal may offer. A minted key can only carry scopes the
// workspace admin key itself holds — the backend rejects the rest with "cannot
// mint scopes you do not hold". Workspaces provisioned before WORKSPACE_ADMIN_SCOPES
// grew have admin keys with a subset (e.g. 8-11 of 18), so offering the full
// constant made the all-selected default fail. app.read can also be granted
// during key creation/editing by upgrading the owner's legacy primary key.
async function resolveGrantableScopes(email: string): Promise<string[]> {
  try {
    const workspace = await getWorkspaceAccessByEmail(email);
    if (!workspace?.adminKeySecret) return [];

    const ctx = await getAuthContext(workspace.adminKeySecret);
    return grantableWorkspaceScopes(ctx, workspace);
  } catch {
    return [];
  }
}

type KeyListItem = Omit<ApiKey, 'secret_sealed'> & { has_secret: boolean };

async function getKeys(userEmail: string): Promise<KeyListItem[]> {
  const result = await queryDb<KeyListItem>(
    `
    SELECT fugue_key_id, user_email, tenant_id, label, prefix, scopes,
           status, source, is_workspace_admin, last_used_at,
           disabled_at, deleted_at, created_at, updated_at,
           (secret_sealed IS NOT NULL AND secret_sealed != '') AS has_secret
    FROM app_api_keys
    WHERE status != 'deleted'
      AND user_email = $1
    ORDER BY created_at DESC
  `,
    [userEmail],
  );
  return result.rows;
}

const statusChip: Record<string, string> = {
  active: 'ok',
  disabled: 'idle',
  deleted: 'err',
};

function statusLabel(t: TranslateFn, status: string): string {
  switch (status) {
    case 'active':
      return t('Enabled');
    case 'disabled':
      return t('Disabled');
    case 'deleted':
      return t('Deleted');
    default:
      return status;
  }
}

function sourceLabel(t: TranslateFn, source: string): string {
  switch (source) {
    case 'workspace-admin':
      return t('Workspace admin');
    case 'managed':
      return t('Managed');
    case 'external':
      return t('External');
    default:
      return source;
  }
}

function relTime(t: TranslateFn, d: Date | null): string {
  if (!d) return t('Never used');
  const diff = Date.now() - new Date(d).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return t('Just now');
  if (mins < 60) return t('{count}m ago', { count: mins });
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return t('{count}h ago', { count: hrs });
  const days = Math.floor(hrs / 24);
  return t('{count}d ago', { count: days });
}

export default withPageTiming('/keys', async function KeysPage() {
  const { session } = await requireActivePageSession();
  const { t } = await getRequestI18n();
  const [keys, grantableScopes] = await Promise.all([
    getKeys(session.email),
    resolveGrantableScopes(session.email),
  ]);
  const activeCount = keys.filter((k) => k.status === 'active').length;

  return (
    <AppLayout>
      <div className="page">
        <div className="phead">
          <div>
            <div className="eyebrow">{t("Access keys")}</div>
            <h1>{t("Access keys")}</h1>
            <div className="meta">
              <span>
                <span className="dot ok"></span>{' '}
                {t("{count} enabled", { count: activeCount })}
              </span>
              <span>{t("{count} keys", { count: keys.length })}</span>
            </div>
          </div>
          <div className="actions">
            <NewKeyButton availableScopes={grantableScopes} />
          </div>
        </div>

        {grantableScopes.length === 0 && <p role="alert">{t('Workspace permissions are unavailable. Refresh before creating or editing keys.')}</p>}

        <div className="panel">
          <div className="panel-h">
            <h3>{t("API keys")}</h3>
            <div className="tail eyebrow">{t("{count} total", { count: keys.length })}</div>
          </div>
          <div className="list">
            {keys.length === 0 && <div className="empty">{t("No keys yet")}</div>}
            {keys.map((k) => (
              <div key={k.fugue_key_id} className="row-item key-row intent-row">
                <span className={`dot ${k.status === 'active' ? 'ok' : 'idle'} dot-lead`} aria-hidden="true" />
                <div className="main-col">
                  <div className="nm">
                    {k.label}
                    {k.is_workspace_admin && (
                      <span className="chip run">{t("Admin")}</span>
                    )}
                  </div>
                  <div className="id">
                    {k.prefix ? `${k.prefix}••••••••` : k.fugue_key_id}
                  </div>
                  <div className="sub">
                    {k.user_email} · {sourceLabel(t, k.source)} ·{' '}
                    {relTime(t, k.last_used_at)}
                  </div>
                  {k.scopes && k.scopes.length > 0 && (
                    <div className="scopes">
                      {k.scopes.map((s) => (
                        <span key={s} className="scope-tag">
                          {s}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <div className="stats">
                  <span className={`chip ${statusChip[k.status] || 'idle'}`}>
                    {statusLabel(t, k.status)}
                  </span>
                  <RowActions>
                  <CopyKeyButton keyId={k.fugue_key_id} label={k.label} available={k.has_secret} />
                  {!k.is_workspace_admin && (
                    <KeyRowActions
                      keyId={k.fugue_key_id}
                      label={k.label}
                      scopes={k.scopes ?? []}
                      status={k.status}
                      availableScopes={grantableScopes}
                    />
                  )}
                  </RowActions>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </AppLayout>
  );
});

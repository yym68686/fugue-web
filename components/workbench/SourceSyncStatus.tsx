'use client';

import type { ConsoleAppDetail } from '@/lib/fugue/console';
import { sourceSyncView } from '@/lib/fugue/source-sync';
import { useT } from '@/lib/i18n/client';
import { DetailButton } from '@/components/ui/DetailDialog';

export function SourceSyncStatus({ app, now }: { app: Pick<ConsoleAppDetail, 'origin_source' | 'build_source' | 'status' | 'stored_status' | 'spec'>; now: number }) {
  const t = useT();
  const view = sourceSyncView(app, now);
  if (!view) return null;
  const status = view.status;
  const topology = status?.topology;
  const showTopology = topology && topology.phase !== 'no_descriptor';
  const dates = [
    ['Last GitHub check', status?.last_checked_at],
    ['Last successful GitHub check', status?.last_success_at],
    ['Next scheduled retry', status?.next_check_at],
    ['Suspended since', status?.suspended_at],
  ] as const;
  return (
    <div className="source-sync-status">
      <p><span className={`chip ${view.tone}`}>{t(view.label)}</span></p>
      <p className="faint">{t('Fugue checks this branch automatically. A new commit queues a build; no GitHub webhook is required.')}</p>
      {view.waitingForBuild && <p>{t('GitHub is bound. The running version still uses the previous build until the first GitHub deployment succeeds.')}</p>}
      <dl>
        {dates.map(([label, value]) => value && (
          <div className="form-row" key={label}>
            <dt>{t(label)}</dt><dd><time dateTime={value}>{value.replace('T', ' ').replace(/\.\d+Z$/, ' UTC').replace(/Z$/, ' UTC')}</time></dd>
          </div>
        ))}
      </dl>
      {showTopology && (
        <DetailButton label={t('Compose release preview')}>
          <dl>
            <div className="form-row"><dt>{t('Commit')}</dt><dd><code title={topology.commit_sha}>{topology.commit_sha.slice(0, 12)}</code></dd></div>
            {topology.service && (
              <div className="form-row"><dt>{t('Compose service')}</dt><dd><code>{topology.service}</code></dd></div>
            )}
          </dl>
          {topology.dependency_apps && Object.keys(topology.dependency_apps).length > 0 && (
            <>
              <p>{t('Apps required before deployment')}</p>
              <ul>
                {Object.entries(topology.dependency_apps).sort(([left], [right]) => left.localeCompare(right)).map(([service, appId]) => (
                  <li key={service}>{service} · <code>{appId}</code></li>
                ))}
              </ul>
            </>
          )}
        </DetailButton>
      )}
      {status?.last_error_message && status.phase !== 'ok' && <p role="status" style={{ overflowWrap: 'anywhere' }}>{status.last_error_message}</p>}
      {status?.needs_user_action && status.last_error_code !== 'github_topology_blocked' && <p>{t('Check repository access and branch settings, then resume source sync.')}</p>}
    </div>
  );
}

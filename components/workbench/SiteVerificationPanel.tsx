"use client";

import { useState, type FormEvent } from "react";
import type { SiteVerifications, SiteVerificationRead, AddSiteVerification } from "@/lib/fugue/console";
import { useI18n } from "@/lib/i18n/client";
import CopyValue from "@/components/ui/CopyValue";
import { ActionButton, callConsole, TabError, useEndpointData } from "./shared";

export function SiteVerificationPanel({ appId, hostname }: { appId: string; hostname: string }) {
  const { locale, t } = useI18n();
  const zh = locale === "zh-CN";
  const path = "/apps/" + encodeURIComponent(appId) + "/site-verifications";
  const read = useEndpointData<SiteVerificationRead>("/api/console" + path);
  const [saved, setSaved] = useState<SiteVerifications | null>(null);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const result = saved ?? read.data;
  const unavailable = result && "available" in result;
  const data = unavailable ? null : result;
  const current = data?.hostname === hostname;
  const status = {
    pending: zh ? "等待 DNS 同步" : "DNS pending",
    published: zh ? "权威 DNS 已生效" : "Published on all authorities",
    unknown: zh ? "暂时无法确认 DNS" : "DNS check unavailable",
    withdrawing: zh ? "正在撤销" : "Withdrawing",
    withdrawn: zh ? "已撤销，等待缓存过期" : "Withdrawn, waiting for cache expiry",
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !current) return;
    setBusy(true);
    setError("");
    try {
      const body: AddSiteVerification = { expected_hostname: hostname, value: value.trim() };
      setSaved(await callConsole<SiteVerifications>(path, { body }));
      setValue("");
    } catch (err) {
      setError(err instanceof Error ? err.message : t("Action failed."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel site-verification">
      <div className="panel-h">
        <h3>{zh ? "网站所有权验证" : "Website ownership verification"}</h3>
        <div className="tail">
          <button className="btn ghost" type="button" disabled={busy || read.loading}
            onClick={() => { setSaved(null); setError(""); read.refresh(); }}>
            {read.loading ? t("Working…") : zh ? "检查 DNS" : "Check DNS"}
          </button>
        </div>
      </div>
      {read.error && <TabError message={read.error} />}
      {unavailable && <p className="panel-note">{zh
        ? "此站点暂时无法使用 DNS 验证。可在 Google Search Console 使用网址前缀和 HTML 标记验证。"
        : "DNS verification is unavailable for this site. Use a URL-prefix property and an HTML tag in Google Search Console."}</p>}
      {data && !current && <p className="panel-note">{zh ? "域名已变更，请刷新页面。" : "The hostname changed. Reload this page."}</p>}
      {data && current && <>
        {data.eligibility === "eligible" ? (
          <form onSubmit={submit}>
            <div className="form">
              <div className="form-row">
                <span>{zh ? "平台子域名" : "Assigned hostname"}</span>
                <CopyValue value={hostname} label={t("Hostname")} />
              </div>
              <div className="form-row">
                <label htmlFor="site-proof">Google Search Console</label>
                <input id="site-proof" className="input mono" value={value} autoComplete="off" spellCheck={false}
                  placeholder="google-site-verification=…" required aria-describedby="site-proof-help"
                  onChange={event => { setValue(event.target.value); setError(""); }} />
              </div>
              <div id="site-proof-help" className="form-hint">
                <a className="link" href="https://search.google.com/search-console" target="_blank" rel="noreferrer">Search Console</a>
                {zh ? " 中添加上方子域名作为网域资源，粘贴完整 TXT 值。DNS 生效后回到 Google 验证。Bing 可导入已验证的网站。" :
                  " — add this hostname as a Domain property and paste the entire TXT value. Return to Google to verify after DNS publishes. Bing can import the verified site."}
              </div>
              <div className="form-hint">
                {zh ? "只添加自己账号的验证记录。令牌可能用于其他 Google 服务。转移或共享域名前请先撤销，权威 DNS 清除后至少保留域名 24 小时。" :
                  "Use only your own token. Other Google services can use it too. Withdraw before transferring or sharing. The name stays reserved for at least 24 hours after DNS removal."}
              </div>
              {error && <span className="form-hint err" role="alert">{error}</span>}
            </div>
            <div className="form-foot">
              <button className="btn primary" disabled={busy || read.loading || !value.trim() || data.records.length >= 5}>
                {busy ? t("Working…") : zh ? "添加验证记录" : "Add verification"}
              </button>
              <span className="form-hint">{data.records.length} / 5 TXT</span>
            </div>
          </form>
        ) : (
          <p className="panel-note">{data.eligibility === "inactive"
            ? (zh ? "应用未启用，暂时无法添加验证。" : "Activate the app to add a verification.")
            : (zh ? "仅支持应用独占的平台根路径。其他站点可通过网址前缀和 HTML 标记验证。" : "Only exclusive platform root routes qualify. For other sites, use a URL-prefix property and an HTML tag.")}</p>
        )}
        <div aria-live="polite">
          {data.records.map(record => (
            <div className="form-foot" key={record.id}>
              <code>{record.value}</code>
              <span className="form-hint">{status[record.status]}</span>
              {record.status !== "withdrawing" && record.status !== "withdrawn" && (
                <ActionButton className="btn danger" disabled={busy || read.loading}
                  confirm={zh ? "撤销此 TXT 记录可能影响依赖它的其他 Google 服务，第三方权限也可能延迟失效。确定撤销？" : "Other Google services may depend on this record. Access may persist until Google rechecks. Withdraw it?"}
                  onAction={async () => setSaved(await callConsole<SiteVerifications>(path, { method: "DELETE", body: { id: record.id } }))}>
                  {zh ? "撤销" : "Withdraw"}
                </ActionButton>
              )}
            </div>
          ))}
        </div>
      </>}
    </section>
  );
}

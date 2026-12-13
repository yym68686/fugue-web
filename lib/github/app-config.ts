import "server-only";
import { runtimeIntegrationSecret } from "@/lib/admin/external-services";

export function githubWebhookSecret() {
  return runtimeIntegrationSecret("GITHUB_APP_WEBHOOK_SECRET", process.env.GITHUB_APP_WEBHOOK_SECRET?.trim() ?? "");
}

export async function githubAppIdentity() {
  const id = process.env.GITHUB_APP_ID?.trim() ?? "";
  if (!/^[1-9]\d*$/.test(id)) return null;
  const privateKey = await runtimeIntegrationSecret("GITHUB_APP_PRIVATE_KEY", process.env.GITHUB_APP_PRIVATE_KEY?.trim().replace(/\\n/g, "\n") ?? "");
  return privateKey ? { id, privateKey } : null;
}

export async function githubAppConfiguration() {
  const slug = process.env.GITHUB_APP_SLUG?.trim() ?? "";
  const identity = await githubAppIdentity();
  const configured = Boolean(identity && /^[a-z0-9-]+$/.test(slug) && (await githubWebhookSecret()));
  return { configured, slug, id: identity?.id ?? "" };
}

export async function requireGitHubAppConfiguration() {
  const config = await githubAppConfiguration();
  if (!config.configured) throw new Error("503 GitHub App is not configured.");
  return config;
}

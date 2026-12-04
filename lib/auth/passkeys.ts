import "server-only";

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import type { PoolClient } from "pg";

import { readConfiguredCanonicalOrigin } from "@/lib/auth/origin";
import type { VersionedSessionUser } from "@/lib/auth/session";
import { readPositiveSessionVersion } from "@/lib/auth/session-policy";
import { queryDb, withDbTransaction } from "@/lib/db/pool";
import { ensureDbSchema } from "@/lib/db/schema";
import { writeSecurityAuditEvent } from "@/lib/security/audit";

const MAX_PASSKEYS = 10;
const CHALLENGE_SECONDS = 300;
type Config = NonNullable<ReturnType<typeof getPasskeyConfig>>;
type Binding = { session: VersionedSessionUser; sessionToken: string };
type PasskeySummaryRow = { id: string; label: string | null; created_at: Date; last_used_at: Date | null };

export class PasskeyError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export function getPasskeyConfig() {
  const origin = readConfiguredCanonicalOrigin();
  if (!origin) return null;
  const url = new URL(origin);
  const secure = url.protocol === "https:";
  if (isIP(url.hostname.replace(/^\[|\]$/g, "")) || (!secure && url.hostname !== "localhost")) return null;
  return { origin, rpID: url.hostname, secure };
}

export function passkeyProofCookie(config: Config, registration: boolean, proof = "") {
  return {
    name: `${config.secure ? "__Host-" : ""}fugue_passkey_${registration ? "register" : "login"}`,
    value: proof,
    maxAge: proof ? CHALLENGE_SECONDS : 0,
    secure: config.secure,
    httpOnly: true,
    sameSite: "strict" as const,
    path: "/",
  };
}

function proofHash(proof: string, binding?: Binding) {
  return createHash("sha256").update(proof).update(":").update(binding?.sessionToken ?? "").digest("hex");
}

async function saveChallenge(challenge: string, config: Config, binding?: Binding) {
  const proof = randomBytes(32).toString("base64url");
  await ensureDbSchema();
  await queryDb(
    `WITH expired AS (
       SELECT proof_hash FROM app_auth_passkey_challenges WHERE expires_at <= NOW()
       ORDER BY expires_at LIMIT 200
     ), pruned AS (
       DELETE FROM app_auth_passkey_challenges WHERE proof_hash IN (SELECT proof_hash FROM expired)
     )
     INSERT INTO app_auth_passkey_challenges (proof_hash, challenge, origin, user_email, expires_at)
     VALUES ($1, $2, $3, $4, NOW() + $5::int * INTERVAL '1 second')`,
    [proofHash(proof, binding), challenge, config.origin, binding?.session.email ?? null, CHALLENGE_SECONDS],
  );
  return proof;
}

async function consumeChallenge(proof: string | undefined, config: Config, binding?: Binding) {
  if (!proof || !/^[A-Za-z0-9_-]{43}$/.test(proof)) throw ceremonyExpired();
  await ensureDbSchema();
  const { rows } = await queryDb<{ challenge: string }>(
    `DELETE FROM app_auth_passkey_challenges
     WHERE proof_hash = $1 AND origin = $2 AND user_email IS NOT DISTINCT FROM $3
       AND expires_at > NOW()
     RETURNING challenge`,
    [proofHash(proof, binding), config.origin, binding?.session.email ?? null],
  );
  if (!rows[0]) throw ceremonyExpired();
  return rows[0].challenge;
}

const ceremonyExpired = () => new PasskeyError(400, "Passkey request expired. Try again.");
const invalidCredential = () => new PasskeyError(401, "Could not verify the passkey.");
const invalidSession = () => new PasskeyError(401, "Your session has expired. Sign in again.");

type Owner = {
  status: string;
  verified: boolean;
  session_version: string;
  passkey_user_handle: string | null;
  name: string | null;
  picture_url: string | null;
  provider: string;
  provider_id: string | null;
};

async function lockOwner(client: PoolClient, email: string) {
  const { rows } = await client.query<Owner>(
    `SELECT status, verified, session_version, passkey_user_handle, name, picture_url, provider, provider_id
     FROM app_users WHERE email = $1 FOR UPDATE`, [email],
  );
  return rows[0];
}

function userHandle(uuid: string) {
  return Buffer.from(uuid.replaceAll("-", ""), "hex");
}

function parseCredential<T extends RegistrationResponseJSON | AuthenticationResponseJSON>(value: unknown): T {
  const credential = value as Partial<T> | null;
  if (credential?.type !== "public-key" ||
      typeof credential.id !== "string" || !/^[A-Za-z0-9_-]{1,1400}$/.test(credential.id) ||
      credential.id !== credential.rawId || typeof credential.response?.clientDataJSON !== "string") {
    throw invalidCredential();
  }
  try {
    const data = JSON.parse(Buffer.from(credential.response.clientDataJSON, "base64url").toString("utf8"));
    if (!data || data.crossOrigin || data.topOrigin !== undefined) throw invalidCredential();
  } catch {
    throw invalidCredential();
  }
  return credential as T;
}

export async function listPasskeys(email: string, config: Config) {
  await ensureDbSchema();
  const { rows } = await queryDb<PasskeySummaryRow>(
    `SELECT id, label, created_at, last_used_at FROM app_auth_passkeys
     WHERE user_email = $1 AND rp_id = $2 ORDER BY created_at, id`, [email, config.rpID],
  );
  return rows.map(row => ({
    id: row.id,
    label: row.label,
    createdAt: row.created_at.toISOString(),
    lastUsedAt: row.last_used_at?.toISOString() ?? null,
  }));
}

export async function beginPasskeyRegistration(config: Config, binding: Binding) {
  const { session } = binding;
  await ensureDbSchema();
  const { rows } = await queryDb<{ passkey_user_handle: string; name: string | null }>(
    `UPDATE app_users SET passkey_user_handle = COALESCE(passkey_user_handle, $2)
     WHERE email = $1 AND status = 'active' AND verified AND session_version = $3
     RETURNING passkey_user_handle, name`, [session.email, randomUUID(), session.sessionVersion],
  );
  if (!rows[0]) throw invalidSession();
  const existing = await queryDb<{ credential_id: string }>(
    `SELECT credential_id FROM app_auth_passkeys WHERE user_email = $1 AND rp_id = $2`,
    [session.email, config.rpID],
  );
  if (existing.rows.length >= MAX_PASSKEYS) throw new PasskeyError(409, "Passkey limit reached.");
  const options = await generateRegistrationOptions({
    rpName: "Fugue", rpID: config.rpID,
    userID: userHandle(rows[0].passkey_user_handle),
    userName: session.email, userDisplayName: rows[0].name || session.email,
    excludeCredentials: existing.rows.map(row => ({ id: row.credential_id })),
    attestationType: "none",
    authenticatorSelection: { residentKey: "required", userVerification: "required" },
    timeout: CHALLENGE_SECONDS * 1000,
  });
  return { options, proof: await saveChallenge(options.challenge, config, binding) };
}

export async function finishPasskeyRegistration(
  config: Config, binding: Binding, proof: string | undefined, value: unknown, label: string | null,
) {
  const expectedChallenge = await consumeChallenge(proof, config, binding);
  const response = parseCredential<RegistrationResponseJSON>(value);
  const result = await verifyRegistrationResponse({
    response, expectedChallenge, expectedOrigin: config.origin, expectedRPID: config.rpID,
    requireUserVerification: true,
  }).catch(() => { throw invalidCredential(); });
  if (!result.verified || result.registrationInfo.credential.id !== response.id) throw invalidCredential();
  const { credential } = result.registrationInfo;

  await withDbTransaction(async client => {
    const { email, sessionVersion } = binding.session;
    const owner = await lockOwner(client, email);
    if (owner?.status !== "active" || !owner.verified || Number(owner.session_version) !== sessionVersion) {
      throw invalidSession();
    }
    const count = await client.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM app_auth_passkeys WHERE user_email = $1 AND rp_id = $2`, [email, config.rpID],
    );
    if (count.rows[0].count >= MAX_PASSKEYS) throw new PasskeyError(409, "Passkey limit reached.");
    const inserted = await client.query(
      `INSERT INTO app_auth_passkeys (id, rp_id, credential_id, user_email, label, public_key, sign_count)
       VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT (rp_id, credential_id) DO NOTHING`,
      [randomUUID(), config.rpID, credential.id, email, label, Buffer.from(credential.publicKey), credential.counter],
    );
    if (!inserted.rowCount) throw new PasskeyError(409, "This passkey is already registered.");
    await writeSecurityAuditEvent(client, { action: "user.passkey.added", actorEmail: email, targetEmail: email });
  });
}

export async function beginPasskeyAuthentication(config: Config) {
  const options = await generateAuthenticationOptions({
    rpID: config.rpID, userVerification: "required", timeout: CHALLENGE_SECONDS * 1000,
  });
  return { options, proof: await saveChallenge(options.challenge, config) };
}

export async function finishPasskeyAuthentication(
  config: Config, proof: string | undefined, value: unknown,
): Promise<VersionedSessionUser> {
  const expectedChallenge = await consumeChallenge(proof, config);
  const response = parseCredential<AuthenticationResponseJSON>(value);
  const { rows: [key] } = await queryDb<{
    id: string; user_email: string; public_key: Buffer; sign_count: string;
    passkey_user_handle: string | null; session_version: string;
  }>(
    `SELECT p.id, p.user_email, p.public_key, p.sign_count, u.passkey_user_handle, u.session_version
     FROM app_auth_passkeys p JOIN app_users u ON u.email = p.user_email
     WHERE p.rp_id = $1 AND p.credential_id = $2 AND u.status = 'active' AND u.verified`, [config.rpID, response.id],
  );
  if (!key?.passkey_user_handle || response.response.userHandle !== userHandle(key.passkey_user_handle).toString("base64url")) {
    throw invalidCredential();
  }
  const result = await verifyAuthenticationResponse({
    response, expectedChallenge, expectedOrigin: config.origin, expectedRPID: config.rpID,
    credential: { id: response.id, publicKey: new Uint8Array(key.public_key), counter: Number(key.sign_count) },
    requireUserVerification: true,
  }).catch(() => { throw invalidCredential(); });
  if (!result.verified) throw invalidCredential();

  return withDbTransaction(async client => {
    const email = key.user_email;
    const owner = await lockOwner(client, email);
    const sessionVersion = readPositiveSessionVersion(Number(owner?.session_version));
    if (!owner || owner.status !== "active" || !owner.verified || !sessionVersion ||
        owner.session_version !== key.session_version) throw invalidCredential();
    const saved = await client.query(
      `UPDATE app_auth_passkeys SET sign_count = $2, last_used_at = NOW()
       WHERE id = $1 AND sign_count = $3`, [key.id, result.authenticationInfo.newCounter, key.sign_count],
    );
    if (!saved.rowCount) throw invalidCredential();
    await client.query("UPDATE app_users SET last_login_at = NOW(), updated_at = NOW() WHERE email = $1", [email]);
    return {
      email, name: owner.name ?? undefined, picture: owner.picture_url ?? undefined,
      provider: owner.provider === "google" || owner.provider === "github" ? owner.provider : "email",
      providerId: owner.provider_id ?? undefined,
      verified: true, authMethod: "passkey", sessionVersion,
    };
  });
}

export async function removePasskey(config: Config, session: VersionedSessionUser, id: string) {
  await ensureDbSchema();
  return withDbTransaction(async client => {
    const { email, sessionVersion } = session;
    const owner = await lockOwner(client, email);
    if (owner?.status !== "active" || !owner.verified || Number(owner.session_version) !== sessionVersion) {
      throw invalidSession();
    }
    const deleted = await client.query(
      "DELETE FROM app_auth_passkeys WHERE id = $1 AND user_email = $2 AND rp_id = $3",
      [id, email, config.rpID],
    );
    if (!deleted.rowCount) throw new PasskeyError(404, "Passkey not found.");
    const remaining = await client.query<{ has_method: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM app_auth_methods WHERE user_email = $1)
         OR EXISTS (SELECT 1 FROM app_auth_passkeys WHERE user_email = $1 AND rp_id = $2) AS has_method`,
      [email, config.rpID],
    );
    if (!remaining.rows[0].has_method) throw new PasskeyError(400, "Keep at least one sign-in method on the account.");
    const { rows } = await client.query<{ session_version: string }>(
      `UPDATE app_users SET session_version = session_version + 1, updated_at = NOW()
       WHERE email = $1 RETURNING session_version`, [email],
    );
    const nextVersion = readPositiveSessionVersion(Number(rows[0].session_version));
    if (!nextVersion) throw new Error("Failed to revoke prior sessions.");
    await writeSecurityAuditEvent(client, { action: "user.passkey.removed", actorEmail: email, targetEmail: email });
    await writeSecurityAuditEvent(client, {
      action: "user.session.revoked", actorEmail: email, targetEmail: email,
      metadata: { reason: "passkey-removed", sessionVersion: nextVersion },
    });
    return { ...session, sessionVersion: nextVersion };
  });
}

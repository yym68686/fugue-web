import { NextRequest, NextResponse } from "next/server";

import { isSameOriginJsonWrite } from "@/lib/auth/browser-json-write";
import {
  beginPasskeyAuthentication,
  beginPasskeyRegistration,
  finishPasskeyAuthentication,
  finishPasskeyRegistration,
  getPasskeyConfig,
  passkeyProofCookie,
  PasskeyError,
  removePasskey,
} from "@/lib/auth/passkeys";
import { enforceAuthRateLimit } from "@/lib/auth/rate-limit";
import { AuthRequestTooLargeError, readLimitedJson } from "@/lib/auth/request";
import { buildSessionCookie, getCurrentActiveSessionUser, SessionAuthorizationError } from "@/lib/auth/session";
import { SESSION_COOKIE_NAME } from "@/lib/auth/session-cookie";
import { sanitizeReturnTo } from "@/lib/auth/validation";
import { ensureWorkspaceAccessForSignIn } from "@/lib/workspace/bootstrap";

const headers = { "Cache-Control": "no-store" };
const actions = ["login-options", "login-verify", "register-options", "register-verify", "remove"] as const;
type Action = typeof actions[number];

function json(data: object, status = 200) {
  return NextResponse.json(data, { status, headers });
}

export async function POST(request: NextRequest) {
  const config = getPasskeyConfig();
  if (!config) return json({ error: "Passkeys are unavailable on this address." }, 404);
  if (request.headers.get("origin") !== config.origin || !isSameOriginJsonWrite(request, config.origin)) {
    return json({ error: "Passkeys are unavailable on this address." }, 403);
  }

  let body: { action?: Action; credential?: unknown; label?: unknown; id?: unknown; returnTo?: unknown };
  try {
    body = await readLimitedJson(request, 48 * 1024);
    if (!body || !actions.includes(body.action as Action)) {
      return json({ error: "Invalid request payload." }, 400);
    }
  } catch (error) {
    return error instanceof AuthRequestTooLargeError
      ? json({ error: "Authentication request payload is too large." }, 413)
      : json({ error: "Invalid request payload." }, 400);
  }

  const login = body.action === "login-options" || body.action === "login-verify";
  const verifying = body.action === "login-verify" || body.action === "register-verify";
  const proofCookie = passkeyProofCookie(config, !login);
  const proof = request.cookies.get(proofCookie.name)?.value;
  const respond = (data: object, status = 200) => {
    const response = json(data, status);
    if (verifying) response.cookies.set(proofCookie);
    return response;
  };

  try {
    if (login) {
      const limited = await enforceAuthRateLimit(request, "passkey-authentication");
      if (limited) return limited;
      if (body.action === "login-options") {
        const { options, proof } = await beginPasskeyAuthentication(config);
        const response = json({ options });
        response.cookies.set(passkeyProofCookie(config, false, proof));
        return response;
      }

      const session = await finishPasskeyAuthentication(config, proof, body.credential);
      await ensureWorkspaceAccessForSignIn(session);
      const response = respond({ redirectTo: sanitizeReturnTo(body.returnTo, config.origin) });
      response.cookies.set({ ...buildSessionCookie(session), secure: config.secure });
      return response;
    }

    const current = await getCurrentActiveSessionUser();
    const sessionToken = request.cookies.get(SESSION_COOKIE_NAME)?.value;
    if (!current?.user.verified || !sessionToken) {
      return respond({ error: "Your session has expired. Sign in again." }, 401);
    }
    const { session } = current;
    const limited = await enforceAuthRateLimit(request, "passkey-registration", session.email);
    if (limited) return limited;

    if (body.action === "remove") {
      if (typeof body.id !== "string" || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(body.id)) {
        return respond({ error: "Passkey not found." }, 404);
      }
      const nextSession = await removePasskey(config, session, body.id);
      const response = respond({ ok: true });
      response.cookies.set({ ...buildSessionCookie(nextSession), secure: config.secure });
      return response;
    }

    const binding = { session, sessionToken };
    if (body.action === "register-options") {
      const { options, proof } = await beginPasskeyRegistration(config, binding);
      const response = json({ options });
      response.cookies.set(passkeyProofCookie(config, true, proof));
      return response;
    }
    const label = typeof body.label === "string" ? body.label.trim() : "";
    if (Array.from(label).length > 64 || /[\p{Cc}\p{Cf}]/u.test(label)) {
      return respond({ error: "Enter a passkey name of up to 64 characters." }, 400);
    }
    await finishPasskeyRegistration(config, binding, proof, body.credential, label || null);
    return respond({ ok: true });
  } catch (error) {
    if (error instanceof SessionAuthorizationError) {
      return respond({ error: "Your session has expired. Sign in again." }, error.status);
    }
    if (error instanceof PasskeyError) return respond({ error: error.message }, error.status);
    console.error("Passkey request failed.", { action: body.action, category: error instanceof Error ? error.name : "unknown" });
    return respond({ error: "Passkeys are temporarily unavailable. Try again." }, 503);
  }
}

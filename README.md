This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

### Browser regression tests

Run `npx playwright install chromium` once, then set `FUGUE_VISUAL_URL` to a
running development instance (default: `http://127.0.0.1:3318`) and run
`npm run test:visual`. To use installed Chrome instead, set
`FUGUE_VISUAL_CHROME=1`. Screenshots are saved in `test-results/visual`.

To include the authenticated cases, use a disposable PostgreSQL instance
listening on `127.0.0.1:55461` with a database named `fugue_visual`. In each
of the three local processes below, use only synthetic values:

```bash
export DATABASE_URL=postgresql://127.0.0.1:55461/fugue_visual
export AUTH_SESSION_SECRET=local-test-signing-secret
export WORKSPACE_STORE_SECRET=local-test-sealing-secret
export FUGUE_BOOTSTRAP_KEY=fixture-operator
export FUGUE_API_URL=http://127.0.0.1:3319
export FUGUE_INTERNAL_API_URL=http://127.0.0.1:3319
export APP_BASE_URL=http://localhost:3318
export FUGUE_VISUAL_URL=http://localhost:3318
export FUGUE_VISUAL_FIXTURE=1

# In separate terminals, with the same environment:
node --import ./tests/register-alias.mjs tests/fixtures/visual-control-plane.ts
npm run dev -- --hostname 127.0.0.1 --port 3318
npm run test:visual
```

The fixture seeds member and administrator accounts only in that disposable
database. Keep the mock control plane on localhost. It rejects writes by default.
Set `FUGUE_TEST_BILLING_WRITE=1` on the fixture and test process to exercise the
in-memory cap change. Set `FUGUE_TEST_BACKUP_WRITES=1` on both to simulate
backup actions, retention review and isolated recovery. The fixture uses
synthetic receipts and creates no real backups or volumes.

### Service backups

Service settings show file and database protection separately. Actions depend
on the effective workspace key and the capabilities returned by the API.
A missing capability keeps the corresponding action hidden. The console does
not grant additional scopes, switch to a different backup method or retry
a rejected request using the legacy protocol.

Review affected recovery points before shortening retention. An isolated
recovery needs a fresh preview and a separate confirmation. The result
distinguishes a verified copy from application recovery. Production data
replacement is unavailable in this release.

### Passkey sign-in

Users can bind a passkey in **Profile and security**, then choose **Sign in
with a passkey** without entering an email. Existing sign-in methods remain
available. Removing a passkey revokes other sessions for that account.

Use the canonical HTTPS site in `APP_BASE_URL`. The passkey's relying-party
ID is that URL's exact hostname, and verification accepts only its origin.
Keep the public hostname stable across deployments; credentials registered for
an old hostname cannot sign in on a new hostname. For local development, use
`http://localhost` with the appropriate port, not an IP address. Fugue stores
only credential public keys and metadata; the authenticator retains the private key.

### Fugue API endpoints

Set `FUGUE_API_URL` to the public control-plane URL reachable from users' VPS
machines (for example, `https://api.fugue.pro`). The Servers page uses this
runtime configuration to generate the node installation command.

Optionally set `FUGUE_INTERNAL_API_URL` to an internal control-plane URL for
server-to-server API requests. It takes precedence for those requests only;
it does not replace the public URL in installation commands. Keep
`FUGUE_API_URL` configured even when using the internal override.

### Admin cluster network diagnostics

Open `/admin/cluster` as a platform administrator. The overview loads independently
of the resource inventory. Select a node for trends, protocol probes, origin
timings and slow requests. **Compare peer networks** groups observed public
connections by ASN and known region, which may describe a proxy exit.

- Network reports are snapshots. Refresh to repeat a measurement. Each reading
  carries its own observation time and sample count. Dashes and breaks in trend
  lines indicate missing evidence. A longer window cannot restore expired data.
- Public RTT and retransmissions use sampled Front TCP connections. The
  retransmission denominator is the sum of eligible sent data segment deltas.
  Delivery speed requires a sufficiently busy transfer. Short transfers can
  provide RTT without providing a usable delivery speed.
- The default stall threshold counts uploads whose longest measured read gap
  exceeds five seconds. Compare similar body sizes. Origin wait can include
  application processing. Slow-request groups identify the largest measured
  stage when it lasts at least one second and accounts for half the total time.
  A read pause alone cannot establish a flow-control or congestion diagnosis.
- Protocol probes come from the control plane and use the displayed TLS host.
  A successful handshake covers that address and name at that time. An
  independent HTTP/3 listener may forward over a different HTTP version.
  Its lifetime response count and the Worker's windowed protocol counts have
  different scopes. The Alt-Svc observation applies to the verified HTTP/2 response.
- Interface bandwidth is measured in bits per second. Daily and monthly totals
  use UTC and require counters at the start of the period. Only measured nodes
  contribute to the cluster bandwidth total.

The browser calls `GET /api/admin/cluster/network`, which reads
`GET /v1/admin/cluster/network` through the server. Neither endpoint changes
serving configuration, health admission or DNS selection.

### Public pricing and customer policies

Public routes `/pricing`, `/privacy`, `/terms` (including `#refunds`), and
`/support` are accessible without an account and linked from the landing page,
documentation and console. Content follows the existing English/Chinese locale.

`FUGUE_PUBLIC_PRICE_BOOK` is a **display-only runtime publication**, independent
of the code release. Set it to a JSON object containing the standard control-plane
price book's `currency` (USD), `hours_per_month`,
`cpu_microcents_per_millicore_hour`, `memory_microcents_per_mib_hour`,
`storage_microcents_per_gib_hour`, plus `effective_date` (YYYY-MM-DD).
Copy the verified standard rates from `fugue admin billing show` with an explicit
tenant; do not publish tenant balances, events, identifiers or credentials.
One USD is 100,000,000 microcents. Update this publication alongside billing rate
changes using `fugue app env set fugue-web --file <publication.env>`; no code
change or image rebuild is required. Updating it never changes billing rates.
The control-plane billing ledger remains authoritative. Missing or invalid
publication displays an explicit unavailable notice rather than made-up rates.

The support address is `support@fugue.pro`. Publishing this link does not
provision a mailbox; inbound delivery and replies must be configured separately.

### Server management

The Servers page distinguishes owned, shared, public and internal runtime
capacity. Owners can manage BYOVPS visibility, grants, pricing and offline
inventory. Internal membership changes require an active platform-admin session
and are audited before calling the backend. The backend remains authoritative
for membership, grants, placement and deletion dependencies.

New node-key secrets are encrypted with the existing `WORKSPACE_STORE_SECRET`
keyring and returned only by an explicit owner-authorized copy request. Old
keys without saved ciphertext cannot be recovered. Revocation clears saved
ciphertext; refreshing metadata cannot restore a revoked or deleted key.

Project settings include a default deployment server and exclusive reservations.
Service settings provide migration preview and operation tracking. A preview
never starts a migration; confirmation rechecks backend prerequisites. These
controls do not publish traffic or DNS configuration artifacts.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
### Platform integration credentials

Platform administrators can configure Cloudflare R2 and Backblaze B2 from
`/admin/settings`. GitHub sign-in/repository OAuth, GitHub App, Google sign-in,
Resend and Creem also support rotation there after initial environment setup.
Their overrides are encrypted with the workspace keyring, take effect without
redeployment, and are never displayed. Initial account, callback, sender and
product configuration remain deployment-owned. Keep a working environment
credential while testing a rotation. Verify the integration at its provider;
saving these overrides does not call the provider, deliver email or charge a card.

Use **Use deployment credential** to clear an override. If login is disrupted,
deploy with `FUGUE_WEB_INTEGRATIONS_ENV_ONLY=1` and working environment values
to bypass overrides without deleting them. Restore access, repair the
deployment credentials as needed, and clear or replace the saved overrides
before resuming admin-managed operation.

import { NextResponse } from "next/server";
import { isSameOriginJsonWrite } from "@/lib/auth/browser-json-write";
import { readRequestOrigin } from "@/lib/auth/origin";
import { makeStorageApproval, readStorageApproval } from "@/lib/billing/storage-approval";
import { displayQuote, readStorageAction, storageIssue, type StorageOrder } from "@/lib/fugue/account-storage";
import { changeWorkspaceStorage, FugueApiError, getBillingSummary, workspaceCapacity, workspaceStorageOrder } from "@/lib/fugue/console";
import { jsonError, readErrorMessage, readErrorStatus, requireActiveSessionUser } from "@/lib/fugue/product-route";
import { runAuditedOutboundAdminMutation } from "@/lib/security/audit";
import { readBoundedJson } from "@/lib/security/read-bounded-json";
import { getWorkspaceAccessByEmail, type WorkspaceAccess } from "@/lib/workspace/store";

function result(value: unknown, status = 200) {
  return NextResponse.json({ ok: true, result: value }, { status, headers: { "Cache-Control": "no-store" } });
}

function receipt({ id, state, capacity_gibibytes, completed_at }: StorageOrder) {
  return { id, state, capacity_gibibytes, completed_at };
}

async function asOwner(handle: (owner: string, workspace: WorkspaceAccess) => Promise<Response>) {
  try {
    const auth = await requireActiveSessionUser();
    if (auth.response) return auth.response;
    const owner = auth.session.email;
    const workspace = await getWorkspaceAccessByEmail(owner);
    if (!workspace) return jsonError(409, "Create a workspace first.");
    const billing = await getBillingSummary(workspace.adminKeySecret);
    if (!workspace.tenantId || billing?.tenant_id !== workspace.tenantId) {
      return jsonError(409, "Workspace billing could not be verified. Refresh and try again.");
    }
    return await handle(owner, workspace);
  } catch (error) {
    if (error instanceof FugueApiError && error.status === 412) {
      return jsonError(412, "This quote changed or expired. Review a new quote.");
    }
    if (error instanceof FugueApiError && error.code?.startsWith("storage_")) {
      return jsonError(error.status, storageIssue(error.code));
    }
    return jsonError(readErrorStatus(error), readErrorMessage(error));
  }
}

export async function GET(request: Request) {
  return asOwner(async (_, workspace) => {
    const tenant = workspace.tenantId;
    const search = new URL(request.url).searchParams;
    if (!search.size) return result(await workspaceCapacity(workspace));
    const id = search.get("order");
    if (search.size !== 1 || !id || !/^storageaccount_[0-9]+_[0-9a-f]+$/.test(id)) {
      return jsonError(400, "Invalid storage receipt.");
    }
    return result(receipt(await workspaceStorageOrder(tenant, id)));
  });
}

export async function POST(request: Request) {
  if (!isSameOriginJsonWrite(request, readRequestOrigin(request))) return jsonError(403, "A same-origin JSON request is required.");
  if (new URL(request.url).search) return jsonError(400, "Invalid storage request.");
  return asOwner(async (owner, workspace) => {
    const tenant = workspace.tenantId;
    const action = readStorageAction(await readBoundedJson(request, 8192));
    if (!action) return jsonError(400, "Invalid storage request.");
    if (action.targetGiB !== undefined) {
      const capacity = await workspaceCapacity(workspace);
      if (!capacity?.runtime_id) return jsonError(409, "Storage could not be verified. Refresh before continuing.");
      const order = await changeWorkspaceStorage({
        tenant_id: tenant, runtime_id: capacity.runtime_id, capacity_gibibytes: action.targetGiB,
        preview: true, allow_total_increase: true,
      });
      return result(displayQuote(order, makeStorageApproval(owner, order)));
    }
    const saved = readStorageApproval(action.approval, owner, tenant);
    if (!saved) return jsonError(409, "This quote changed or expired. Review a new quote.");
    const order = await runAuditedOutboundAdminMutation({
      kind: "workspace.storage-capacity", actorEmail: owner, tenantId: tenant, requestId: saved.key,
      capacityGiB: saved.body.capacity_gibibytes, targetTotalGiB: saved.body.target_total_gibibytes!,
    }, () => changeWorkspaceStorage(saved.body, saved.key));
    return result(receipt(order), 202);
  });
}

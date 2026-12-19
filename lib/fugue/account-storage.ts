import type { components } from "@/lib/fugue/openapi.generated";

export type WorkspaceCapacity = components["schemas"]["AccountStorageCapacity"];
export type StorageOrder = components["schemas"]["AccountStorageChange"];
export type StorageRequest = components["schemas"]["AccountStorageChangeRequest"];
export type StorageQuote = ReturnType<typeof displayQuote>;
export type StorageReceipt = Pick<StorageOrder, "id" | "state" | "capacity_gibibytes" | "completed_at">;

export function displayQuote(order: StorageOrder, approval?: string) {
  return {
    previousGiB: order.previous_gibibytes,
    targetGiB: order.capacity_gibibytes,
    otherBytes: order.other_bytes,
    totalGiB: order.total_gibibytes,
    targetTotalGiB: order.target_total_gibibytes,
    currency: order.currency,
    hourly: order.hourly_delta_microcents,
    monthly: order.monthly_delta_microcents,
    activates: order.activates_envelope,
    fileLimit: order.file_limit,
    expires: order.expires_at,
    blocker: order.blocker?.code,
    approval,
  };
}

export function readStorageAction(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== 1) return null;
  const { targetGiB, approval } = value as Record<string, unknown>;
  if (typeof targetGiB === "number" && Number.isSafeInteger(targetGiB) && targetGiB > 0 && targetGiB <= 1073741824) {
    return { targetGiB };
  }
  if (typeof approval === "string" && approval.length > 0 && approval.length < 8000) return { approval };
  return null;
}

// Use exact integers through formatting. Never round a nonempty balance to zero.
export function storageGiB(bytes?: string) {
  if (!bytes || !/^\d+$/.test(bytes)) return "—";
  const n = BigInt(bytes);
  const unit = BigInt(1073741824);
  const hundredths = n * BigInt(100) / unit;
  if (n > 0 && hundredths === BigInt(0)) return "<0.01 GiB";
  const decimal = String(hundredths % BigInt(100)).padStart(2, "0").replace(/0+$/, "");
  return String(n / unit) + (decimal ? "." + decimal : "") + " GiB";
}

export function storagePrice(value: string, currency: string) {
  if (!/^-?\d+$/.test(value)) return "—";
  const n = BigInt(value);
  const digits = (n < 0 ? -n : n).toString().padStart(9, "0");
  const fraction = digits.slice(-8).replace(/0+$/, "");
  return [currency, (n < 0 ? "−" : "") + digits.slice(0, -8) + (fraction ? "." + fraction : "")].join(" ");
}

export function storageIssue(code?: string) {
  switch (code) {
    case "storage_pvc_forbidden": return "This workspace cannot add another volume. Check its storage limits before purchasing.";
    case "storage_account_placement_unavailable": return "The selected location is unavailable. Try again when the server is ready.";
    case "storage_account_overcommitted": return "Other resources exceed the storage budget. Your existing application capacity is unchanged.";
    case "storage_account_balance_required": return "Add funds before increasing storage.";
    case "storage_account_image_budget_required": return "Managed image builds and retention require a separate storage budget. Use an external image.";
    case "storage_account_change_pending": return "A storage order is already in progress.";
    case "storage_account_files_unavailable": return "The platform cannot currently provide the required file count.";
    case "storage_account_space_unavailable": return "The platform cannot currently provide this capacity. Your existing storage is unchanged.";
    case "storage_shrink_unsupported": return "Choose a larger capacity. Reductions are unavailable.";
    case "storage_account_full": return "Application storage is full. Free space or increase capacity to continue writing.";
    case "storage_account_files_full": return "File count reached. Remove files or directories to create more.";
    case "storage_account_unavailable": return "This workspace or location is ineligible. Existing volumes require a separate review.";
    default: return "Storage could not be verified. Refresh before continuing.";
  }
}

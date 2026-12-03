import type { ReactNode } from "react";
import { requireActiveAdminPageSession } from "@/lib/auth/page-access";

export default async function AdminLayout({ children }: { children: ReactNode }) {
  // Authenticate before route loading boundaries can start streaming a 200.
  await requireActiveAdminPageSession();
  return children;
}

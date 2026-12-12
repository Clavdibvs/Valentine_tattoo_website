import type { ReactNode } from "react";

import { EditorialShell } from "@/components/editorial/EditorialShell";

/**
 * The legal notices: the Journal's shell — header, artwork, footer — with no
 * menu entry of their own to mark. A route group, so the folder adds nothing
 * to their URLs.
 */
export default function LegalLayout({ children }: { children: ReactNode }) {
  return <EditorialShell>{children}</EditorialShell>;
}

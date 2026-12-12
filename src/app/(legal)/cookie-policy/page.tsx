import type { Metadata } from "next";

import { RouteTransition } from "@/components/animation/RouteTransition";
import { LegalDocument } from "@/components/legal/LegalDocument";
import { legalMetadata } from "@/lib/legal";

export const metadata: Metadata = legalMetadata("cookie-policy");

export default function CookiePolicyPage() {
  return (
    <>
      <RouteTransition />
      <LegalDocument slug="cookie-policy" />
    </>
  );
}

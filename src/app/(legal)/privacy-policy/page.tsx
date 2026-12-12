import type { Metadata } from "next";

import { RouteTransition } from "@/components/animation/RouteTransition";
import { LegalDocument } from "@/components/legal/LegalDocument";
import { legalMetadata } from "@/lib/legal";

export const metadata: Metadata = legalMetadata("privacy-policy");

export default function PrivacyPolicyPage() {
  return (
    <>
      <RouteTransition />
      <LegalDocument slug="privacy-policy" />
    </>
  );
}

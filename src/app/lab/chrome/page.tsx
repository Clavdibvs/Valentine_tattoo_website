import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ChromeLab } from "@/components/chrome3d/ChromeLab";

export const metadata: Metadata = {
  title: "Chrome lab",
  robots: { index: false, follow: false },
};

/**
 * A bench for the live chrome models: one relief alone on a black page, at an
 * exact pose, for comparing against the frames of the rendered clips.
 *
 * It exists only where `CHROME_LAB=1` is set — a development server, or a
 * local build made for a phone. In the deployed site this route is a 404.
 */
export default function ChromeLabPage() {
  if (process.env.CHROME_LAB !== "1") notFound();
  return <ChromeLab />;
}

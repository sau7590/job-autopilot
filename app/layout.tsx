import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Shell } from "@/ui/Shell";
import "./globals.css";

export const metadata: Metadata = { title: "Job Autopilot", description: "Find, rank and track the jobs that fit you", manifest: "/manifest.webmanifest" };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#2f5bd3" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body><Shell>{children}</Shell></body>
    </html>
  );
}

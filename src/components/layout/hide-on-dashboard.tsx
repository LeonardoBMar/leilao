"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

export function HideOnDashboard({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (pathname === "/dashboard") return null;
  return <>{children}</>;
}

import type { ReactNode } from "react";

import { AppCanvas } from "./app-canvas";
import { AppSidebar } from "./app-sidebar";
import { CommandPalette } from "./command-palette";
import { GlobalGuideDialog } from "./global-guide-dialog";
import type { NavBadges } from "./nav-config";

type AppShellProps = {
  account: ReactNode;
  sidebarAccount?: ReactNode;
  notifications?: ReactNode;
  badges?: NavBadges;
  followed?: ReactNode;
  nextAuction?: ReactNode;
  commandItems?: ReactNode;
  children: ReactNode;
};

/**
 * Casca privada ("Cirúrgico & Monocromático", DESIGN.md §4):
 * Sidebar colapsável em papel (`bg-background`, 264px ↔ 56px) com busca integrada e dock da conta no rodapé +
 * Canvas branco (`bg-surface`) à direita com header compacto de 48px.
 */
export function AppShell({
  account,
  sidebarAccount,
  notifications,
  badges,
  followed,
  nextAuction,
  commandItems,
  children,
}: AppShellProps) {
  return (
    <div className="flex min-h-dvh bg-background lg:h-dvh lg:overflow-hidden print:block print:h-auto print:min-h-0 print:overflow-visible print:bg-white">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:bg-surface focus:px-3.5 focus:py-2 focus:text-body focus:font-medium focus:text-foreground focus:shadow-md focus:ring-2 focus:ring-accent focus:outline-2 focus:outline-transparent"
      >
        Pular para o conteúdo
      </a>

      <AppSidebar badges={badges} followed={followed} nextAuction={nextAuction} sidebarAccount={sidebarAccount} />

      <AppCanvas
        account={account}
        hasSidebarAccount={Boolean(sidebarAccount)}
        notifications={notifications}
        badges={badges}
        followed={followed}
        nextAuction={nextAuction}
      >
        {children}
      </AppCanvas>

      {commandItems}
      <CommandPalette />
      <GlobalGuideDialog />
    </div>
  );
}

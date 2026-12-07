"use client";

import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSyncExternalStore } from "react";

import { cn } from "@/lib/utils";

import { getCommandItemsServerSnapshot, getCommandItemsSnapshot, subscribeCommandItems } from "./command-palette-store";
import { resolveRouteContext } from "./route-context";

export function HeaderRouteContext() {
  const pathname = usePathname();
  const commandItems = useSyncExternalStore(
    subscribeCommandItems,
    getCommandItemsSnapshot,
    getCommandItemsServerSnapshot,
  );
  const context = resolveRouteContext(pathname, commandItems);
  if (!context) return null;

  const SectionIcon = context.icon;
  const isSubRoute = Boolean(context.detail) && pathname !== context.sectionHref;

  return (
    <nav aria-label="Localização atual" className="flex min-w-0 items-center">
      <ol className="flex min-w-0 items-center gap-1.5 text-label sm:gap-2">
        <li className="flex min-w-0 items-center">
          {isSubRoute ? (
            <Link
              href={context.sectionHref}
              title={context.section}
              className="-my-1.5 inline-flex min-w-0 items-center gap-1 rounded-sm py-1.5 text-muted transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:outline-2 focus-visible:outline-transparent motion-reduce:transition-none sm:gap-1.5 pointer-coarse:min-h-11"
            >
              <ChevronLeft aria-hidden="true" strokeWidth={1.75} className="size-3.5 shrink-0 text-muted sm:hidden" />
              <SectionIcon
                aria-hidden="true"
                strokeWidth={1.75}
                className="hidden size-3.5 shrink-0 text-muted-subtle sm:inline"
              />
              <span className="truncate">{context.section}</span>
            </Link>
          ) : (
            <span
              aria-current={context.detail ? undefined : "page"}
              title={context.section}
              className="inline-flex min-w-0 items-center gap-1.5 font-medium text-foreground"
            >
              <SectionIcon aria-hidden="true" strokeWidth={1.75} className="size-3.5 shrink-0 text-muted" />
              <span className="truncate">{context.section}</span>
            </span>
          )}
        </li>
        {context.detail ? (
          <li className={cn("min-w-0 items-center gap-1.5 sm:gap-2", isSubRoute ? "flex" : "hidden sm:flex")}>
            <span aria-hidden="true" className="shrink-0 font-mono text-caption text-border-strong select-none">
              /
            </span>
            <span
              aria-current="page"
              title={context.detail}
              className={cn(
                "truncate font-medium text-foreground",
                context.detailMono && "font-mono text-caption tracking-[0.02em]",
              )}
            >
              {context.detail}
            </span>
          </li>
        ) : null}
      </ol>
    </nav>
  );
}

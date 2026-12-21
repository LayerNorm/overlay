"use client";

import type { ReactNode } from "react";

export function DesktopSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-2">
      <div className="px-1">
        <h2 className="text-sm font-medium text-(--foreground)">{title}</h2>
        {description ? (
          <p className="text-xs text-(--muted-light)">{description}</p>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/** A settings row without an icon slot, so titles and controls align. */
export function DesktopRow({
  title,
  description,
  control,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  control?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="px-4 py-3">
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1">
          <div className="text-sm text-(--foreground)">{title}</div>
          {description ? (
            <div className="text-xs leading-relaxed text-(--muted-light)">
              {description}
            </div>
          ) : null}
        </div>
        {control ? (
          <div className="flex shrink-0 items-center gap-1.5">{control}</div>
        ) : null}
      </div>
      {children ? <div className="mt-3">{children}</div> : null}
    </div>
  );
}

// SPDX-License-Identifier: AGPL-3.0-only
// Adapted from shadcn/ui's Base UI spinner (MIT), apps/v4/registry/bases/base/ui/spinner.tsx (packages/ui/vendor/shadcn/SOURCE.md).

import { Loader2Icon } from "lucide-react";
import type { ComponentProps } from "react";
import { cn } from "../cn.ts";

export type SpinnerProps = Omit<ComponentProps<"svg">, "aria-label" | "aria-hidden" | "role"> & {
  /**
   * What is loading, read aloud. Without it the spinner is decoration, as in
   * a busy button, which says aria-busy itself.
   */
  readonly label?: string | undefined;
};

export function Spinner({ className, label, ...props }: SpinnerProps) {
  const decoration = label === undefined;
  return (
    <Loader2Icon
      data-slot="spinner"
      {...props}
      role={decoration ? undefined : "status"}
      aria-label={label}
      aria-hidden={decoration || undefined}
      className={cn("size-4 animate-spin", className)}
    />
  );
}

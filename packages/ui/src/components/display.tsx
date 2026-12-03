// SPDX-License-Identifier: AGPL-3.0-only
// Adapted from shadcn/ui's Base UI separator, skeleton, badge, alert and scroll area (MIT), apps/v4/registry/bases/base/ui/{separator,skeleton,badge,alert,scroll-area}.tsx (packages/ui/vendor/shadcn/SOURCE.md).

import { ScrollArea as ScrollAreaPrimitive } from "@base-ui/react/scroll-area";
import { Separator as SeparatorPrimitive } from "@base-ui/react/separator";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn, type WithClassName } from "../cn.ts";

export function Separator({ className, orientation = "horizontal", ...props }: WithClassName<SeparatorPrimitive.Props>) {
  return (
    <SeparatorPrimitive
      data-slot="separator"
      orientation={orientation}
      {...props}
      className={cn("shrink-0 bg-border data-horizontal:h-px data-horizontal:w-full data-vertical:w-px data-vertical:self-stretch", className)}
    />
  );
}

/** The shape of content that is still loading. A screen reader skips it. */
export function Skeleton({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="skeleton" aria-hidden {...props} className={cn("cn-skeleton animate-pulse", className)} />;
}

export const badgeVariants = cva(
  "cn-badge group/badge inline-flex w-fit shrink-0 items-center justify-center overflow-hidden whitespace-nowrap focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 [&>svg]:pointer-events-none",
  {
    variants: {
      variant: {
        default: "cn-badge-variant-default",
        secondary: "cn-badge-variant-secondary",
        destructive: "cn-badge-variant-destructive",
        outline: "cn-badge-variant-outline",
        ghost: "cn-badge-variant-ghost",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export function Badge({ className, variant, ...props }: ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return <span data-slot="badge" {...props} className={cn(badgeVariants({ variant }), className)} />;
}

const alertVariants = cva("cn-alert group/alert relative w-full", {
  variants: {
    variant: {
      default: "cn-alert-variant-default",
      destructive: "cn-alert-variant-destructive",
    },
  },
  defaultVariants: {
    variant: "default",
  },
});

/** A message on the page, read aloud when it comes. */
export function Alert({ className, variant, ...props }: ComponentProps<"div"> & VariantProps<typeof alertVariants>) {
  return <div data-slot="alert" role="alert" {...props} className={cn(alertVariants({ variant }), className)} />;
}

export function AlertTitle({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="alert-title" {...props} className={cn("cn-alert-title [&_a]:underline [&_a]:underline-offset-3 [&_a]:hover:text-foreground", className)} />;
}

export function AlertDescription({ className, ...props }: ComponentProps<"div">) {
  return (
    <div data-slot="alert-description" {...props} className={cn("cn-alert-description [&_a]:underline [&_a]:underline-offset-3 [&_a]:hover:text-foreground", className)} />
  );
}

export function AlertAction({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="alert-action" {...props} className={cn("cn-alert-action", className)} />;
}

/**
 * A scrolling area with its own scroll bar. Base UI would hide the native
 * scroll bar with a <style> element of its own, which the CSP refuses, so
 * UiProvider turns that off and theme.css holds the rule.
 */
export function ScrollArea({ className, children, ...props }: WithClassName<ScrollAreaPrimitive.Root.Props>) {
  return (
    <ScrollAreaPrimitive.Root data-slot="scroll-area" {...props} className={cn("cn-scroll-area relative", className)}>
      <ScrollAreaPrimitive.Viewport
        data-slot="scroll-area-viewport"
        className="cn-scroll-area-viewport size-full rounded-[inherit] transition-[color,box-shadow] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-1"
      >
        {children}
      </ScrollAreaPrimitive.Viewport>
      <ScrollBar />
      <ScrollAreaPrimitive.Corner />
    </ScrollAreaPrimitive.Root>
  );
}

export function ScrollBar({ className, orientation = "vertical", ...props }: WithClassName<ScrollAreaPrimitive.Scrollbar.Props>) {
  return (
    <ScrollAreaPrimitive.Scrollbar
      data-slot="scroll-area-scrollbar"
      data-orientation={orientation}
      orientation={orientation}
      {...props}
      className={cn("cn-scroll-area-scrollbar flex touch-none p-px transition-colors select-none", className)}
    >
      <ScrollAreaPrimitive.Thumb data-slot="scroll-area-thumb" className="cn-scroll-area-thumb relative flex-1 bg-border" />
    </ScrollAreaPrimitive.Scrollbar>
  );
}

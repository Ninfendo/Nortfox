// SPDX-License-Identifier: AGPL-3.0-only
// Adapted from shadcn/ui's Base UI button (MIT), apps/v4/registry/bases/base/ui/button.tsx (packages/ui/vendor/shadcn/SOURCE.md).

import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { useCallback, useId, useState } from "react";
import { cn } from "../cn.ts";
import { ReasonTip } from "./reason-tip.tsx";
import { Spinner } from "./spinner.tsx";

export const buttonVariants = cva(
  "cn-button group/button inline-flex shrink-0 items-center justify-center whitespace-nowrap transition-all select-none disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "cn-button-variant-default",
        outline: "cn-button-variant-outline",
        secondary: "cn-button-variant-secondary",
        ghost: "cn-button-variant-ghost",
        destructive: "cn-button-variant-destructive",
        link: "cn-button-variant-link",
      },
      size: {
        default: "cn-button-size-default",
        xs: "cn-button-size-xs",
        sm: "cn-button-size-sm",
        lg: "cn-button-size-lg",
        icon: "cn-button-size-icon",
        "icon-xs": "cn-button-size-icon-xs",
        "icon-sm": "cn-button-size-icon-sm",
        "icon-lg": "cn-button-size-icon-lg",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export type ButtonProps = ButtonPrimitive.Props &
  VariantProps<typeof buttonVariants> & {
    /**
     * Whether the reason of `disabledReason` is the button's description
     * alone, with no tooltip: for a button beside a text that says something
     * else of it, such as that its change has just been saved.
     */
    readonly withoutTip?: boolean | undefined;
    /**
     * The button's action runs: it keeps its label, gains a spinner and
     * aria-busy, and takes no click until it is done (plan 2.9).
     */
    readonly busy?: boolean | undefined;
    /**
     * Why the button cannot be used now. It stays in the Tab order with
     * aria-disabled, and the reason shows as a tooltip on hover and on focus
     * and is its accessible description, after any description that
     * aria-describedby gives (docs/design/rules.md, section 7).
     */
    readonly disabledReason?: string | undefined;
    /** Whether the reason shows under the button and not over it, where a text stands right above. */
    readonly reasonUnder?: boolean;
  };

/**
 * A button. A disabled one with a reason, and a busy one, keep their place
 * in the Tab order, so a screen reader can reach them and say why.
 */
export function Button({
  className,
  variant,
  size,
  withoutTip = false,
  busy = false,
  disabledReason,
  reasonUnder,
  disabled,
  children,
  onPointerEnter,
  onPointerLeave,
  onFocus,
  onBlur,
  ...props
}: ButtonProps) {
  const reasonId = useId();
  const hasReason = disabledReason !== undefined;
  // The button while the pointer is over it, and while it has focus: its reason shows then, also one that comes later.
  const [hovered, setHovered] = useState<HTMLElement | undefined>(undefined);
  const [focused, setFocused] = useState<HTMLElement | undefined>(undefined);
  const control = withoutTip ? undefined : (hovered ?? focused);
  const hide = useCallback(() => {
    setHovered(undefined);
    setFocused(undefined);
  }, []);
  return (
    <>
      <ButtonPrimitive
        data-slot="button"
        {...props}
        onPointerEnter={(event) => {
          setHovered(event.currentTarget);
          onPointerEnter?.(event);
        }}
        onPointerLeave={(event) => {
          setHovered(undefined);
          onPointerLeave?.(event);
        }}
        onFocus={(event) => {
          setFocused(event.currentTarget);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(undefined);
          onBlur?.(event);
        }}
        className={cn(buttonVariants({ variant, size }), className)}
        disabled={disabled === true || busy || hasReason}
        focusableWhenDisabled={busy || hasReason}
        aria-busy={busy || undefined}
        aria-describedby={hasReason ? [props["aria-describedby"], reasonId].filter(Boolean).join(" ") : props["aria-describedby"]}
      >
        {busy && <Spinner />}
        {children}
      </ButtonPrimitive>
      {hasReason && (
        <span id={reasonId} hidden>
          {disabledReason}
        </span>
      )}
      {hasReason && control !== undefined && (
        <ReasonTip key={disabledReason} control={control} under={reasonUnder} onHide={hide}>
          {disabledReason}
        </ReasonTip>
      )}
    </>
  );
}

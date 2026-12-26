// SPDX-License-Identifier: AGPL-3.0-only
// Adapted from shadcn/ui's Base UI input, label and field (MIT), apps/v4/registry/bases/base/ui/{input,label,field}.tsx (packages/ui/vendor/shadcn/SOURCE.md).

import { Input as InputPrimitive } from "@base-ui/react/input";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn, type WithClassName } from "../cn.ts";

export function Input({ className, ...props }: WithClassName<InputPrimitive.Props>) {
  return (
    <InputPrimitive
      data-slot="input"
      {...props}
      className={cn(
        "cn-input w-full min-w-0 file:inline-flex file:border-0 file:bg-transparent file:text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
    />
  );
}

/** A label. The caller gives it its control, with htmlFor or by holding it. */
export function Label({ className, ...props }: ComponentProps<"label">) {
  return (
    <label
      data-slot="label"
      {...props}
      className={cn(
        "cn-label flex items-center select-none group-data-[disabled=true]:pointer-events-none peer-disabled:cursor-not-allowed",
        className,
      )}
    />
  );
}

export function FieldSet({ className, ...props }: ComponentProps<"fieldset">) {
  return <fieldset data-slot="field-set" {...props} className={cn("cn-field-set flex flex-col", className)} />;
}

export function FieldLegend({ className, variant = "legend", ...props }: ComponentProps<"legend"> & { readonly variant?: "legend" | "label" | undefined }) {
  return <legend data-slot="field-legend" data-variant={variant} {...props} className={cn("cn-field-legend", className)} />;
}

export function FieldGroup({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="field-group"
      {...props}
      className={cn("cn-field-group group/field-group @container/field-group flex w-full flex-col", className)}
    />
  );
}

const fieldVariants = cva("cn-field group/field flex w-full", {
  variants: {
    orientation: {
      vertical: "cn-field-orientation-vertical flex-col *:w-full [&>.sr-only]:w-auto [&>[data-slot=amount-field]]:w-fit",
      horizontal:
        "cn-field-orientation-horizontal flex-row items-center has-[>[data-slot=field-content]]:items-start *:data-[slot=field-label]:flex-auto has-[>[data-slot=field-content]]:[&>[role=checkbox],[role=radio]]:mt-px",
    },
  },
  defaultVariants: {
    orientation: "vertical",
  },
});

/** A control with its label, description and error, as one group. An amount field in a vertical one keeps its own width (docs/design/rules.md, section 3); the other parts take the form's. */
export function Field({ className, orientation = "vertical", ...props }: ComponentProps<"div"> & VariantProps<typeof fieldVariants>) {
  return (
    <div
      role="group"
      data-slot="field"
      data-orientation={orientation}
      {...props}
      className={cn(fieldVariants({ orientation }), className)}
    />
  );
}

export function FieldContent({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="field-content"
      {...props}
      className={cn("cn-field-content group/field-content flex flex-1 flex-col leading-snug", className)}
    />
  );
}

export function FieldLabel({ className, ...props }: ComponentProps<"label">) {
  return (
    <Label
      data-slot="field-label"
      {...props}
      className={cn(
        "cn-field-label group/field-label peer/field-label flex w-fit has-[>[data-slot=field]]:w-full has-[>[data-slot=field]]:flex-col",
        className,
      )}
    />
  );
}

export function FieldDescription({ className, ...props }: ComponentProps<"p">) {
  return (
    <p
      data-slot="field-description"
      {...props}
      className={cn(
        "cn-field-description leading-normal font-normal group-has-data-horizontal/field:text-balance last:mt-0 nth-last-2:-mt-1",
        className,
      )}
    />
  );
}

/**
 * A field's error, read aloud when it comes. With no text it renders
 * nothing, so a field holds its place for one.
 */
export function FieldError({ className, children, ...props }: ComponentProps<"div">) {
  if (children === undefined || children === null || children === false || children === "") {
    return null;
  }
  return (
    <div role="alert" data-slot="field-error" {...props} className={cn("cn-field-error font-normal", className)}>
      {children}
    </div>
  );
}

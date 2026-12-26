// SPDX-License-Identifier: AGPL-3.0-only
// Adapted from shadcn/ui's Base UI combobox (MIT), apps/v4/registry/bases/base/ui/combobox.tsx (packages/ui/vendor/shadcn/SOURCE.md).

import { Combobox as ComboboxPrimitive } from "@base-ui/react/combobox";
import { CheckIcon } from "lucide-react";
import { cn, type WithClassName } from "../cn.ts";

/**
 * A search field with a list under it, such as the company switcher: the
 * arrow keys move in the list, Enter chooses, and Esc closes it. The web app
 * gives the items and filters them; the server searches.
 */
export const Combobox = ComboboxPrimitive.Root;

export function ComboboxInput({ className, ...props }: WithClassName<ComboboxPrimitive.Input.Props>) {
  return (
    <ComboboxPrimitive.Input
      data-slot="combobox-input"
      {...props}
      className={cn("cn-input cn-combobox-input w-full min-w-0 placeholder:text-muted-foreground", className)}
    />
  );
}

/** The list's popup, opaque in every look and with no motion, as the menu's is (menu.tsx). */
export function ComboboxContent({
  className,
  side = "bottom",
  sideOffset = 6,
  align = "start",
  alignOffset = 0,
  ...props
}: WithClassName<ComboboxPrimitive.Popup.Props> & Pick<ComboboxPrimitive.Positioner.Props, "side" | "align" | "sideOffset" | "alignOffset">) {
  return (
    <ComboboxPrimitive.Portal>
      <ComboboxPrimitive.Positioner side={side} sideOffset={sideOffset} align={align} alignOffset={alignOffset} className="isolate z-50">
        <ComboboxPrimitive.Popup
          data-slot="combobox-content"
          {...props}
          className={cn(
            "cn-combobox-content cn-combobox-content-logical cn-menu-target group/combobox-content relative max-h-(--available-height) w-(--anchor-width) max-w-(--available-width) origin-(--transform-origin) animate-none",
            className,
          )}
        />
      </ComboboxPrimitive.Positioner>
    </ComboboxPrimitive.Portal>
  );
}

export function ComboboxList({ className, ...props }: WithClassName<ComboboxPrimitive.List.Props>) {
  return <ComboboxPrimitive.List data-slot="combobox-list" {...props} className={cn("cn-combobox-list overflow-y-auto overscroll-contain", className)} />;
}

export function ComboboxItem({ className, children, ...props }: WithClassName<ComboboxPrimitive.Item.Props>) {
  return (
    <ComboboxPrimitive.Item
      data-slot="combobox-item"
      {...props}
      className={cn(
        "cn-combobox-item relative flex w-full cursor-default items-center outline-hidden select-none data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
        className,
      )}
    >
      {children}
      <ComboboxPrimitive.ItemIndicator render={<span className="cn-combobox-item-indicator" />}>
        <CheckIcon aria-hidden className="cn-combobox-item-indicator-icon pointer-events-none" />
      </ComboboxPrimitive.ItemIndicator>
    </ComboboxPrimitive.Item>
  );
}

export function ComboboxGroup({ className, ...props }: WithClassName<ComboboxPrimitive.Group.Props>) {
  return <ComboboxPrimitive.Group data-slot="combobox-group" {...props} className={cn("cn-combobox-group", className)} />;
}

export function ComboboxLabel({ className, ...props }: WithClassName<ComboboxPrimitive.GroupLabel.Props>) {
  return <ComboboxPrimitive.GroupLabel data-slot="combobox-label" {...props} className={cn("cn-combobox-label", className)} />;
}

export function ComboboxEmpty({ className, ...props }: WithClassName<ComboboxPrimitive.Empty.Props>) {
  return <ComboboxPrimitive.Empty data-slot="combobox-empty" {...props} className={cn("cn-combobox-empty", className)} />;
}

export function ComboboxSeparator({ className, ...props }: WithClassName<ComboboxPrimitive.Separator.Props>) {
  return <ComboboxPrimitive.Separator data-slot="combobox-separator" {...props} className={cn("cn-combobox-separator", className)} />;
}

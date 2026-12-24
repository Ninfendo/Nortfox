// SPDX-License-Identifier: AGPL-3.0-only
// Adapted from shadcn/ui's Base UI dropdown menu (MIT), apps/v4/registry/bases/base/ui/dropdown-menu.tsx (packages/ui/vendor/shadcn/SOURCE.md).

import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { CheckIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { cn, type WithClassName } from "../cn.ts";

/** A menu of actions, such as a row's menu and the user menu. Esc closes it, and focus goes back to its trigger. */
export function Menu(props: MenuPrimitive.Root.Props) {
  return <MenuPrimitive.Root {...props} />;
}

export function MenuTrigger(props: MenuPrimitive.Trigger.Props) {
  return <MenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} />;
}

/**
 * The element that takes focus when the menu opens, or true for Base UI's
 * way: the first item after a key, the menu itself after a pointer. Base
 * UI's popup takes it, though its types leave it out.
 */
type InitialFocus = () => HTMLElement | boolean | null | undefined;

export function MenuContent({
  align = "start",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 4,
  className,
  ...props
}: WithClassName<MenuPrimitive.Popup.Props> &
  Pick<MenuPrimitive.Positioner.Props, "align" | "alignOffset" | "side" | "sideOffset"> & { readonly initialFocus?: InitialFocus | undefined }) {
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner className="isolate z-50 outline-none" align={align} alignOffset={alignOffset} side={side} sideOffset={sideOffset}>
        <MenuPrimitive.Popup
          data-slot="dropdown-menu-content"
          {...props}
          className={cn(
            "cn-dropdown-menu-content cn-dropdown-menu-content-logical cn-menu-target cn-menu-translucent z-50 max-h-(--available-height) w-(--anchor-width) origin-(--transform-origin) overflow-x-hidden overflow-y-auto outline-none data-closed:overflow-hidden",
            className,
          )}
        />
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  );
}

export function MenuGroup(props: MenuPrimitive.Group.Props) {
  return <MenuPrimitive.Group data-slot="dropdown-menu-group" {...props} />;
}

export function MenuLabel({ className, ...props }: WithClassName<MenuPrimitive.GroupLabel.Props>) {
  return <MenuPrimitive.GroupLabel data-slot="dropdown-menu-label" {...props} className={cn("cn-dropdown-menu-label", className)} />;
}

/** An action of the menu. One that cannot be chosen now still takes the arrow keys' focus, and shows in full then, so its ring and its reason keep their contrast. */
export function MenuItem({
  className,
  variant = "default",
  ...props
}: WithClassName<MenuPrimitive.Item.Props> & { readonly variant?: "default" | "destructive" | undefined }) {
  return (
    <MenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-variant={variant}
      {...props}
      className={cn(
        "cn-dropdown-menu-item group/dropdown-menu-item relative flex cursor-default items-center select-none data-disabled:pointer-events-none data-disabled:opacity-50 data-disabled:focus-visible:opacity-100 [&_svg]:pointer-events-none [&_svg]:shrink-0",
        className,
      )}
    />
  );
}

/** Items of which one is chosen, such as Språk's Svenska and Engelska in the user menu: each is a menuitemradio. */
export function MenuRadioGroup(props: MenuPrimitive.RadioGroup.Props) {
  return <MenuPrimitive.RadioGroup data-slot="dropdown-menu-radio-group" {...props} />;
}

/** One item of a MenuRadioGroup, with a check while it is the one chosen (aria-checked). */
export function MenuRadioItem({ className, children, ...props }: WithClassName<MenuPrimitive.RadioItem.Props>) {
  return (
    <MenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      {...props}
      className={cn(
        "cn-dropdown-menu-radio-item relative flex cursor-default items-center select-none data-disabled:pointer-events-none data-disabled:opacity-50 data-disabled:focus-visible:opacity-100 [&_svg]:pointer-events-none [&_svg]:shrink-0",
        className,
      )}
    >
      <span data-slot="dropdown-menu-radio-item-indicator" className="cn-dropdown-menu-item-indicator pointer-events-none absolute right-2 flex items-center justify-center">
        <MenuPrimitive.RadioItemIndicator>
          <CheckIcon aria-hidden />
        </MenuPrimitive.RadioItemIndicator>
      </span>
      {children}
    </MenuPrimitive.RadioItem>
  );
}

export function MenuSeparator({ className, ...props }: WithClassName<MenuPrimitive.Separator.Props>) {
  return <MenuPrimitive.Separator data-slot="dropdown-menu-separator" {...props} className={cn("cn-dropdown-menu-separator", className)} />;
}

/** The key of an entry, such as ? for Kortkommandon. */
export function MenuShortcut({ className, ...props }: ComponentProps<"span">) {
  return <span data-slot="dropdown-menu-shortcut" {...props} className={cn("cn-dropdown-menu-shortcut", className)} />;
}

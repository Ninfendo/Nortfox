// SPDX-License-Identifier: AGPL-3.0-only
// Adapted from shadcn/ui's Base UI dropdown menu (MIT), apps/v4/registry/bases/base/ui/dropdown-menu.tsx (packages/ui/vendor/shadcn/SOURCE.md).

import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { CheckIcon } from "lucide-react";
import { Children, type ComponentProps, type ReactNode } from "react";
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

/**
 * The menu's popup. It is opaque in every look: the user menu opens over the
 * sidebar, which a menu colour may make dark in a light page, and its texts
 * would lose their contrast over it through shadcn's menu of glass. It
 * opens and closes at once.
 */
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
            "cn-dropdown-menu-content cn-dropdown-menu-content-logical cn-menu-target z-50 animate-none max-h-(--available-height) w-(--anchor-width) origin-(--transform-origin) overflow-x-hidden overflow-y-auto outline-none data-closed:overflow-hidden",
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

/**
 * An item that cannot be chosen now: its label, its icon and its key are
 * dimmed, not the item, so its focus ring, which the arrow keys still bring,
 * and its MenuReason keep their contrast. An item whose action runs is busy
 * (aria-busy), and dims nothing.
 */
const DIMMED = "data-disabled:not-aria-busy:*:not-data-[slot=dropdown-menu-reason]:opacity-50";

/** The parts of an item, each a bare text in an element of its own, which can be dimmed. */
function partsOf(children: ReactNode): ReactNode {
  return Children.map(children, (child) => (typeof child === "string" ? <span>{child}</span> : child));
}

/** An action of the menu. */
export function MenuItem({
  className,
  variant = "default",
  children,
  ...props
}: WithClassName<MenuPrimitive.Item.Props> & { readonly variant?: "default" | "destructive" | undefined }) {
  return (
    <MenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-variant={variant}
      {...props}
      className={cn(
        "cn-dropdown-menu-item group/dropdown-menu-item relative flex cursor-default items-center select-none data-disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0",
        DIMMED,
        className,
      )}
    >
      {partsOf(children)}
    </MenuPrimitive.Item>
  );
}

/** Why an item cannot be chosen now, beside its label and in full. A screen reader reads it as the item's description, which the caller gives. */
export function MenuReason({ className, ...props }: ComponentProps<"span">) {
  return (
    <span
      data-slot="dropdown-menu-reason"
      aria-hidden
      {...props}
      // On the item that has focus, the fill behind it is darker: the item's own text colour holds there.
      className={cn("text-xs text-muted-foreground [:focus>&]:text-accent-foreground", className)}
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
        "cn-dropdown-menu-radio-item relative flex cursor-default items-center select-none data-disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0",
        DIMMED,
        className,
      )}
    >
      <span data-slot="dropdown-menu-radio-item-indicator" className="cn-dropdown-menu-item-indicator pointer-events-none absolute right-2 flex items-center justify-center">
        <MenuPrimitive.RadioItemIndicator>
          <CheckIcon aria-hidden />
        </MenuPrimitive.RadioItemIndicator>
      </span>
      {partsOf(children)}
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

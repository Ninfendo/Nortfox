// SPDX-License-Identifier: AGPL-3.0-only
// Adapted from shadcn/ui's Base UI select (MIT), apps/v4/registry/bases/base/ui/select.tsx (packages/ui/vendor/shadcn/SOURCE.md).

import { Select as SelectPrimitive } from "@base-ui/react/select";
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { flushSync } from "react-dom";
import { cn, type WithClassName } from "../cn.ts";

export interface SelectProps<Value> extends Omit<SelectPrimitive.Root.Props<Value>, "value" | "defaultValue" | "onValueChange"> {
  /** The value that is chosen, which the caller holds, and one of the options'. */
  readonly value: Value;
  /** Another value is chosen: never the one that is chosen already. */
  readonly onValueChange: (value: Value) => void;
}

/**
 * One choice of a few, such as the profile page's "Avsnitt": a closed
 * control that opens a list. Only a choice in the open list, with Enter,
 * the space bar or a press, changes the value: no key on the closed control
 * does, since a choice may save or move at once. For the same reason a
 * choice of the option that is chosen already only closes the list.
 */
export function Select<Value>({ value, onValueChange, ...props }: SelectProps<Value>) {
  return (
    <SelectPrimitive.Root
      {...props}
      value={value}
      onValueChange={(chosen) => {
        // Base UI's type has null for a select whose choice can be cleared, which none here can.
        if (chosen !== null && chosen !== value) {
          onValueChange(chosen);
        }
      }}
    />
  );
}

/**
 * Whether a key types a character, so it is no name of a key and no
 * shortcut of the browser. The space bar is not among them: Base UI opens
 * the list with it, as with Enter.
 */
const types = (event: { readonly key: string; readonly ctrlKey: boolean; readonly metaKey: boolean; readonly altKey: boolean }): boolean =>
  event.key.length === 1 && event.key !== " " && !event.ctrlKey && !event.metaKey && !event.altKey;

/**
 * The closed control. Its label names it by its id, or an aria-label does. A
 * text that is wider than its place, as with a large font in the browser,
 * breaks onto more lines, and the control grows from the style's height to
 * hold them. Firefox takes no min-height by the content yet and keeps the
 * style's height, so the lines stand close, and two of them fit there too.
 */
export function SelectTrigger({ className, children, ...props }: Omit<WithClassName<SelectPrimitive.Trigger.Props>, "onKeyDown">) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size="default"
      {...props}
      // With the list closed, Base UI would choose the option that starts with the letter. So the letter opens the list first, as
      // Enter does, and Base UI then takes it as a letter typed in the open list: it moves the highlight, and changes no value.
      // The next letter may come here too, before the list has the focus.
      onKeyDown={(event) => {
        const control = event.currentTarget;
        const closed = () => control.getAttribute("aria-expanded") !== "true";
        if (types(event) && closed()) {
          flushSync(() => {
            control.click();
          });
          if (closed()) {
            event.preventBaseUIHandler();
          }
        }
      }}
      className={cn(
        "cn-select-trigger flex min-h-fit w-fit items-center justify-between py-0.5 leading-tight disabled:cursor-not-allowed disabled:opacity-50 *:data-[slot=select-value]:flex *:data-[slot=select-value]:min-w-0 *:data-[slot=select-value]:items-center *:data-[slot=select-value]:wrap-anywhere [&_svg]:pointer-events-none [&_svg]:shrink-0",
        className,
      )}
    >
      {children}
      <ChevronDownIcon aria-hidden className="cn-select-trigger-icon pointer-events-none" />
    </SelectPrimitive.Trigger>
  );
}

/** The chosen option's text, which the Select's items give. */
export function SelectValue({ className, ...props }: WithClassName<SelectPrimitive.Value.Props>) {
  return <SelectPrimitive.Value data-slot="select-value" {...props} className={cn("cn-select-value", className)} />;
}

export interface SelectContentProps extends WithClassName<SelectPrimitive.Popup.Props> {
  /** The open list's name, which its control's label is: the focus goes into the list, and ARIA asks a name of every listbox. */
  readonly "aria-label": string;
}

/**
 * The open list, over its control, with an arrow at an end that has more.
 * Its options stand in the group class, which holds each style's gutter. It
 * is opaque in every look, without shadcn's menu of glass, so what it covers
 * never shows through its options. Its edge is a shadow, which a contrast
 * theme drops, so it has an outline there.
 */
export function SelectContent({ className, children, "aria-label": label, ...props }: SelectContentProps) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Positioner sideOffset={4} className="isolate z-50">
        <SelectPrimitive.Popup
          data-slot="select-content"
          data-align-trigger
          {...props}
          className={cn(
            "cn-select-content cn-select-content-logical cn-menu-target relative isolate z-50 max-h-(--available-height) w-(--anchor-width) origin-(--transform-origin) overflow-x-hidden overflow-y-auto data-[align-trigger=true]:animate-none forced-colors:outline",
            className,
          )}
        >
          <SelectPrimitive.ScrollUpArrow data-slot="select-scroll-up-button" className="cn-select-scroll-up-button top-0 w-full">
            <ChevronUpIcon aria-hidden />
          </SelectPrimitive.ScrollUpArrow>
          <SelectPrimitive.List aria-label={label} className="cn-select-group">
            {children}
          </SelectPrimitive.List>
          <SelectPrimitive.ScrollDownArrow data-slot="select-scroll-down-button" className="cn-select-scroll-down-button bottom-0 w-full">
            <ChevronDownIcon aria-hidden />
          </SelectPrimitive.ScrollDownArrow>
        </SelectPrimitive.Popup>
      </SelectPrimitive.Positioner>
    </SelectPrimitive.Portal>
  );
}

export interface SelectItemProps extends Omit<WithClassName<SelectPrimitive.Item.Props>, "children" | "label"> {
  /** The option's text, by whose letters the keys find it. */
  readonly children: string;
}

/**
 * One option, with a check when it is the chosen one. A text that is wider
 * than its place breaks onto more lines, beside the check. The text is Base
 * UI's label too: without one, the keys would go on finding the option by
 * the text it had when the list first opened.
 */
export function SelectItem({ className, children, ...props }: SelectItemProps) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      {...props}
      label={children}
      className={cn(
        "cn-select-item relative flex w-full cursor-default items-center select-none data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0",
        className,
      )}
    >
      <SelectPrimitive.ItemText className="cn-select-item-text min-w-0 wrap-anywhere">{children}</SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator render={<span className="cn-select-item-indicator" />}>
        <CheckIcon aria-hidden className="cn-select-item-indicator-icon pointer-events-none" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}

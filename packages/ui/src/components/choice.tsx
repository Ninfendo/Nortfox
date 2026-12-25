// SPDX-License-Identifier: AGPL-3.0-only
// Adapted from shadcn/ui's Base UI radio group, checkbox and switch (MIT), apps/v4/registry/bases/base/ui/{radio-group,checkbox,switch}.tsx (packages/ui/vendor/shadcn/SOURCE.md).

import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox";
import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group";
import { Switch as SwitchPrimitive } from "@base-ui/react/switch";
import { CheckIcon } from "lucide-react";
import { cn, type WithClassName } from "../cn.ts";

/**
 * A radio group: one Tab stop, the arrow keys move and choose, and each item
 * says aria-checked, as every control of the theme switcher does
 * (docs/design/theming.md).
 */
export function RadioGroup({ className, ...props }: WithClassName<RadioGroupPrimitive.Props>) {
  return <RadioGroupPrimitive data-slot="radio-group" {...props} className={cn("cn-radio-group w-full", className)} />;
}

/**
 * One radio. Its dot is a background alone, and the system's forced colours,
 * such as a contrast theme of Windows, give every background one colour: the
 * chosen radio would look like the others. So the dot keeps a colour of its
 * own there, the system's text colour.
 */
export function RadioGroupItem({ className, ...props }: WithClassName<RadioPrimitive.Root.Props>) {
  return (
    <RadioPrimitive.Root
      data-slot="radio-group-item"
      {...props}
      className={cn(
        "cn-radio-group-item group/radio-group-item peer relative aspect-square shrink-0 border after:absolute after:-inset-x-3 after:-inset-y-2 disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
    >
      <RadioPrimitive.Indicator data-slot="radio-group-indicator" className="cn-radio-group-indicator">
        <span className="cn-radio-group-indicator-icon forced-colors:bg-[CanvasText] forced-colors:forced-color-adjust-none" />
      </RadioPrimitive.Indicator>
    </RadioPrimitive.Root>
  );
}

export function Checkbox({ className, ...props }: WithClassName<CheckboxPrimitive.Root.Props>) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      {...props}
      className={cn(
        "cn-checkbox peer relative shrink-0 after:absolute after:-inset-x-3 after:-inset-y-2 disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
    >
      <CheckboxPrimitive.Indicator data-slot="checkbox-indicator" className="cn-checkbox-indicator grid place-content-center text-current transition-none">
        <CheckIcon aria-hidden />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

/**
 * A switch: on or off, at once, such as "Kortkommandon med en tangent"
 * (docs/design/app-shell.md, Kortkommandon). It is a role="switch" with
 * aria-checked, named by its label; Space turns it. In forced colours the
 * browser gives the knob the track's own colour, so the knob takes the text's
 * colour there: its side tells on from off.
 */
export function Switch({ className, ...props }: WithClassName<SwitchPrimitive.Root.Props>) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      data-size="default"
      {...props}
      className={cn(
        "cn-switch peer group/switch relative inline-flex shrink-0 items-center transition-all after:absolute after:-inset-x-3 after:-inset-y-2 data-disabled:cursor-not-allowed data-disabled:opacity-50",
        className,
      )}
    >
      <SwitchPrimitive.Thumb data-slot="switch-thumb" className="cn-switch-thumb pointer-events-none block ring-0 transition-transform forced-colors:bg-[CanvasText] forced-colors:forced-color-adjust-none" />
    </SwitchPrimitive.Root>
  );
}

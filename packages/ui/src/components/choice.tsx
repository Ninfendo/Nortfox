// SPDX-License-Identifier: AGPL-3.0-only
// Adapted from shadcn/ui's Base UI radio group, checkbox and switch (MIT), apps/v4/registry/bases/base/ui/{radio-group,checkbox,switch}.tsx (packages/ui/vendor/shadcn/SOURCE.md).

import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox";
import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group";
import { Switch as SwitchPrimitive } from "@base-ui/react/switch";
import { CheckIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn, type WithClassName } from "../cn.ts";
import { Label } from "./field.tsx";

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
        "cn-radio-group-item group/radio-group-item peer relative aspect-square shrink-0 border after:absolute after:-inset-x-3 after:-inset-y-2 data-disabled:cursor-not-allowed data-disabled:opacity-50",
        className,
      )}
    >
      <RadioPrimitive.Indicator data-slot="radio-group-indicator" className="cn-radio-group-indicator">
        <span className="cn-radio-group-indicator-icon forced-colors:bg-[CanvasText] forced-colors:forced-color-adjust-none" />
      </RadioPrimitive.Indicator>
    </RadioPrimitive.Root>
  );
}

/**
 * A radio with its name beside it, as one label: a click on the name
 * chooses it. One that cannot be chosen now is dimmed, and the caller says
 * why under the group, in full.
 */
export function RadioOption({ className, children, ...props }: WithClassName<RadioPrimitive.Root.Props>) {
  return (
    <Label data-slot="radio-option" className={cn("min-h-7 min-w-0 font-normal", className)}>
      <RadioGroupItem {...props} />
      <span className={cn("min-w-0", props.disabled === true && "opacity-50")}>{children}</span>
    </Label>
  );
}

/**
 * A radio drawn as a box, with a picture over its name, such as a style of
 * the theme switcher. The picture is for the eye alone. The one chosen has a
 * check in its corner, which stays in forced colours too.
 */
export function RadioTile({ picture, className, children, ...props }: WithClassName<RadioPrimitive.Root.Props> & { readonly picture: ReactNode }) {
  return (
    <RadioPrimitive.Root
      data-slot="radio-tile"
      {...props}
      className={cn(
        "relative flex min-w-0 cursor-default flex-col items-center gap-2 rounded-md border border-input p-2 text-sm select-none hover:bg-muted data-checked:border-primary",
        className,
      )}
    >
      <span aria-hidden className="flex w-full justify-center">
        {picture}
      </span>
      <span className="max-w-full truncate">{children}</span>
      <RadioPrimitive.Indicator
        data-slot="radio-tile-check"
        className="absolute top-1 right-1 flex size-4 items-center justify-center rounded-full bg-primary text-primary-foreground"
      >
        <CheckIcon aria-hidden className="size-3" />
      </RadioPrimitive.Indicator>
    </RadioPrimitive.Root>
  );
}

/**
 * A radio drawn as a round swatch of a colour, or of several side by side,
 * such as the shades of a chart. `name` is the colour's, which a screen
 * reader reads and a pointer that rests on it shows. A ring in the text's
 * colour goes around the one chosen, so its shape tells it from the others,
 * not a colour alone. In forced colours the swatch keeps its own colours,
 * and the ring the system's.
 */
export function RadioSwatch({ name, colours, className, ...props }: WithClassName<RadioPrimitive.Root.Props> & { readonly name: string; readonly colours: readonly string[] }) {
  return (
    <RadioPrimitive.Root
      data-slot="radio-swatch"
      aria-label={name}
      title={name}
      {...props}
      className={cn(
        "size-8 shrink-0 cursor-default rounded-full border-2 border-transparent p-0.5 data-checked:border-foreground forced-colors:border-[Canvas] forced-colors:data-checked:border-[CanvasText]",
        className,
      )}
    >
      <span data-slot="radio-swatch-fill" className="flex size-full overflow-hidden rounded-full border border-input forced-colors:forced-color-adjust-none">
        {colours.map((colour, at) => (
          <span key={`shade-${String(at)}`} className="flex-1" style={{ backgroundColor: colour }} />
        ))}
      </span>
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

// SPDX-License-Identifier: AGPL-3.0-only
// Adapted from shadcn/ui's Base UI radio group, checkbox and switch (MIT), apps/v4/registry/bases/base/ui/{radio-group,checkbox,switch}.tsx (packages/ui/vendor/shadcn/SOURCE.md).

import { Checkbox as CheckboxPrimitive } from "@base-ui/react/checkbox";
import { Radio as RadioPrimitive } from "@base-ui/react/radio";
import { RadioGroup as RadioGroupPrimitive } from "@base-ui/react/radio-group";
import { Switch as SwitchPrimitive } from "@base-ui/react/switch";
import { CheckIcon } from "lucide-react";
import { createContext, use, useCallback, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { cn, type WithClassName } from "../cn.ts";
import { Label } from "./field.tsx";

/** What a radio takes from its group: the value that the caller holds, and whether a radio with that value is there. */
interface Held {
  /** undefined in a group that holds its own value. */
  readonly value: unknown;
  readonly there: boolean;
  /** The radio with that value says that it is there, until the function it gets back is called. */
  readonly stand: () => () => void;
}

/** undefined for a radio in no group. */
const HeldContext = createContext<Held | undefined>(undefined);

/**
 * A radio group: one Tab stop, the arrow keys move and choose, and each item
 * says aria-checked, as every control of the theme switcher does
 * (docs/design/theming.md).
 * Base UI keeps the Tab stop on the radio that had focus last. A value that
 * the caller holds may change from outside the group, as with "Återställ" or
 * another setting's lock: Tab would then come to a radio that is not chosen,
 * or that cannot be, whose arrows may go nowhere. So the chosen radio is the
 * Tab stop of such a group, and Base UI's own holds while none is chosen, or
 * while the chosen one is not there, as when a filter hides it.
 * Base UI also takes the controls of a side panel out of the Tab order while
 * focus is outside it, and later gives each its old tabindex back, so the
 * radio that was chosen before a change meanwhile, such as another tab's,
 * would be a second Tab stop: it is none again as soon as that happens.
 */
export function RadioGroup({ className, ...props }: WithClassName<Omit<RadioGroupPrimitive.Props, "ref">>) {
  const value: unknown = props.value;
  const root = useRef<HTMLDivElement>(null);
  const [standing, setStanding] = useState(0);
  const stand = useCallback(() => {
    setStanding((count) => count + 1);
    return () => {
      setStanding((count) => count - 1);
    };
  }, []);
  const there = standing > 0;
  const held = useMemo<Held>(() => ({ value, there, stand }), [value, there, stand]);
  useLayoutEffect(() => {
    const group = root.current;
    if (!there || group === null) {
      return undefined;
    }
    const observer = new MutationObserver(() => {
      for (const radio of group.querySelectorAll<HTMLElement>('[role=radio][aria-checked=false][tabindex="0"]')) {
        radio.tabIndex = -1;
      }
    });
    observer.observe(group, { subtree: true, attributes: true, attributeFilter: ["tabindex"] });
    return () => {
      observer.disconnect();
    };
  }, [there]);
  return (
    <HeldContext value={held}>
      <RadioGroupPrimitive data-slot="radio-group" {...props} ref={root} className={cn("cn-radio-group w-full", className)} />
    </HeldContext>
  );
}

/** A radio of Base UI, but the Tab stop of a group whose value the caller holds is its chosen radio, when that is there. */
function Radio(props: RadioPrimitive.Root.Props) {
  const held = use(HeldContext);
  const stand = held?.value !== undefined && held.value === props.value ? held.stand : undefined;
  const chosen = stand !== undefined;
  useLayoutEffect(() => stand?.(), [stand]);
  return held?.there === true ? <RadioPrimitive.Root tabIndex={chosen ? 0 : -1} {...props} /> : <RadioPrimitive.Root {...props} />;
}

/**
 * One radio. Its dot is a background alone, and the system's forced colours,
 * such as a contrast theme of Windows, give every background one colour: the
 * chosen radio would look like the others. So the dot keeps a colour of its
 * own there, the system's text colour.
 */
export function RadioGroupItem({ className, ...props }: WithClassName<RadioPrimitive.Root.Props>) {
  return (
    <Radio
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
    </Radio>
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
      <span className={cn("min-w-0 wrap-anywhere", props.disabled === true && "opacity-50")}>{children}</span>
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
    <Radio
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
    </Radio>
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
    <Radio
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
    </Radio>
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
 * aria-checked, named by its label; Space turns it. Its knob's side tells on
 * from off, so the knob always stands out from the track. While the switch is
 * on, it has the theme colour's own text colour, in light too, where the
 * style gives it the background's, which does not show on a yellow or a lime
 * track. In forced colours the browser gives the knob the track's own colour,
 * so it takes the text's colour there.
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
      <SwitchPrimitive.Thumb data-slot="switch-thumb" className="cn-switch-thumb pointer-events-none block ring-0 transition-transform not-forced-colors:data-checked:bg-primary-foreground forced-colors:bg-[CanvasText] forced-colors:forced-color-adjust-none" />
    </SwitchPrimitive.Root>
  );
}

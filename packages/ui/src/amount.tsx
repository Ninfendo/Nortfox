// SPDX-License-Identifier: AGPL-3.0-only

// An amount on a screen (issue #13; plan 2.2 and 2.3; D5 and D47;
// docs/design/rules.md, section 1). Every screen shows its amounts with
// Amount, and takes them with AmountField (amount-field.tsx); no other
// component formats one. The web app gives the screen's number form, the
// person's Talformat, once around the screens, so a change of it writes
// every amount anew at once. In space-comma the gap between thousands is a
// margin of a quarter of an em, with no character there: a copied amount is
// then its digits alone, which a spreadsheet set to Swedish reads as a
// number.

import { amountOnScreen, type AmountOptions, type NumberForm } from "@nortfox/i18n";
import { createContext, use, type ComponentProps } from "react";
import { cn } from "./cn.ts";

const NumberFormContext = createContext<NumberForm | undefined>(undefined);

/** Gives the number form to every amount inside it. */
export const NumberFormProvider = NumberFormContext;

/** The number form of the screen. */
export function useNumberForm(): NumberForm {
  const form = use(NumberFormContext);
  if (form === undefined) {
    throw new Error("An amount needs a NumberFormProvider.");
  }
  return form;
}

export type AmountProps = Omit<ComponentProps<"span">, "children"> &
  AmountOptions & {
    /** The amount, in the minor unit of its currency. */
    readonly minor: bigint;
    readonly currency: string;
  };

/** An amount in the screen's number form, in digits of one width, on one line. */
export function Amount({ minor, currency, allSek = false, className, ...props }: AmountProps) {
  const [first, ...rest] = amountOnScreen(minor, currency, useNumberForm(), { allSek });
  return (
    <span data-slot="amount" {...props} className={cn("font-num whitespace-nowrap tabular-nums", className)}>
      {first}
      {rest.map((piece, at) => (
        <span key={`group-${String(at)}`} className="ml-[0.25em]">
          {piece}
        </span>
      ))}
    </span>
  );
}

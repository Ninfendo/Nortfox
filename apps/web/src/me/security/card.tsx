// SPDX-License-Identifier: AGPL-3.0-only

// What Säkerhet's cards share (docs/design/screens/profile.md, section 2):
// a card for each block, with the block's heading in it and a button of its
// own. A word that is wider than the card breaks.

import { useId, type ReactNode } from "react";

export interface CardProps {
  readonly title: string;
  readonly children: ReactNode;
}

export function Card({ title, children }: CardProps) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4 text-card-foreground wrap-anywhere">
      <h3 id={id} className="text-base font-semibold">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** The classes of a card's button, whose words break too where the card is narrower than they are, as with a large font. */
export const CARD_BUTTON = "min-h-fit max-w-full self-start py-1 whitespace-normal";

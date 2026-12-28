// SPDX-License-Identifier: AGPL-3.0-only

// What Säkerhet's cards share (docs/design/screens/profile.md, section 2):
// a card for each block, with the block's heading in it and a button of its
// own. A word that is wider than the card breaks. A card that shows a secret
// once also has "Kopiera", and says when its answer got lost, so it cannot
// be shown again.

import { Button } from "@nortfox/ui";
import { CircleAlert } from "lucide-react";
import { useId, type ReactNode, type RefObject } from "react";
import { useMeTexts } from "../texts.ts";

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

export interface CopyButtonProps {
  /** The button's whole name, which starts with the word that it shows, such as "Kopiera nyckeln". */
  readonly name: string;
  readonly text: string;
}

/** "Kopiera": puts a secret on the clipboard. A browser that does not let the page leaves it on the page, to be copied by hand. */
export function CopyButton({ name, text }: CopyButtonProps) {
  const { t } = useMeTexts();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // The text stands beside the button.
    }
  };
  return (
    <Button type="button" variant="outline" className={CARD_BUTTON} aria-label={name} onClick={() => void copy()}>
      {t("invitation.copy")}
    </Button>
  );
}

export interface AnswerLostProps {
  /** The text's place, for the focus as the change's dialog closes, in a card that finds it by no other way. */
  readonly place?: RefObject<HTMLDivElement | null> | undefined;
  readonly children: ReactNode;
}

/** What a card says when the server has made a secret whose answer never came: the same key brings no new answer (issue #148, 409 answer-shown-once). */
export function AnswerLost({ place, children }: AnswerLostProps) {
  return (
    <div ref={place} role="alert" data-look="refusal" tabIndex={-1} className="flex items-start gap-2 rounded-lg bg-destructive-tint p-3 text-destructive-ink">
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span className="min-w-0">{children}</span>
    </div>
  );
}

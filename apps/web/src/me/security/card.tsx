// SPDX-License-Identifier: AGPL-3.0-only

// What Säkerhet's cards share (docs/design/screens/profile.md, section 2):
// a card for each block, with the block's heading in it and a button of its
// own, or a button for each of its rows. A word that is wider than the card
// breaks. A card that shows a secret once also has "Kopiera", and says when
// its answer got lost, so it cannot be shown again.
//
// What a change did, or may have done, shows in its card, right under the
// button: the section is longer than a window, so the page's own notice at
// its top (shared/notices.tsx) may be out of sight. Under it, since the
// button stays where it was pressed then, and the tip that says why it is
// unavailable stands over it. A person who has gone to another section gets
// the page's notice there. One who has left /me, which leaves nothing on the
// page to say it, gets it in the card at the next visit to Säkerhet: a code or
// a password that was refused would else be taken for right. Many people press
// a button, or Enter, twice. When the first half of such a press has brought
// the text, the second falls on the card's button right after it, and must not
// take the text away.

import { message, type AnyTextKey, type Message } from "@nortfox/i18n";
import { Button } from "@nortfox/ui";
import { CircleAlert, CircleCheck, Clock } from "lucide-react";
import { useCallback, useId, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useSession } from "../../app/session.tsx";
import { bringIntoView } from "../shared/in-view.ts";
import { Isolated } from "../shared/isolated.tsx";
import { useNotices } from "../shared/notices.tsx";
import { APART_MS } from "../shared/second-press.ts";
import { useMeTexts } from "../texts.ts";
import { useClosed } from "../verification/use-change.ts";
import { notes, useNoted } from "./notes.ts";

export interface CardProps {
  readonly title: string;
  /** The heading, for a card that gives it the focus. */
  readonly heading?: RefObject<HTMLHeadingElement | null> | undefined;
  readonly children: ReactNode;
}

export function Card({ title, heading, children }: CardProps) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-4 rounded-lg border border-border bg-card p-4 text-card-foreground wrap-anywhere">
      <h3 ref={heading} id={id} tabIndex={heading && -1} className="text-base font-semibold outline-none">
        {title}
      </h3>
      {children}
    </section>
  );
}

/** The classes of a card's button, whose words break too where the card is narrower than they are, as with a large font. */
export const CARD_BUTTON = "min-h-fit max-w-full self-start py-1 whitespace-normal";

/** What a card says of its change: the words, and whether the change is made, was refused, may be made, or waits. */
export interface Told {
  readonly words: Message<AnyTextKey>;
  readonly look: "done" | "refused" | "unsure" | "waits";
  /** The words with an account's label, which the card alone says, in the words' place: they hold VALUE where the label stands (shared/isolated.tsx). */
  readonly account?: { readonly words: Message<AnyTextKey>; readonly label: string } | undefined;
  /** The account that the words are of, by its provider, and whether they say that it is linked: Kopplade konton says them as its row says the same (linked-accounts.tsx). */
  readonly of?: { readonly provider: string; readonly linked: boolean } | undefined;
}

/** While the server works on an earlier try of a card's change. */
export const WAITS: Told = { words: message("me.refusal.idempotency-key-in-use"), look: "waits" };

/** What a person had left /me too early to hear, and the sign-in that the change was sent in (personKey, app/session.tsx). */
interface Unheard {
  readonly told: Told;
  readonly signIn: WeakRef<object>;
}

/** By the card: the sign-in tells whose it is. */
const unheard = notes<Unheard>();

/** The cards that say what a change did. */
type CardName = "password" | "two-step" | "app" | "recovery" | "links";

/** Keeps what a person had left /me too early to hear, for the next visit to the card. Not what is uncertain, and no account's label. */
export function noteUnheard(card: CardName, { words, look, of }: Told, signIn: object): void {
  unheard.note(card, look === "unsure" ? undefined : { told: { words, look, of }, signIn: new WeakRef(signIn) });
}

export interface Tells {
  /** What the card says, for its CardStatus. */
  readonly told: Told | undefined;
  /** Says what a change did, or may have done. */
  readonly tell: (what: Told) => void;
  readonly forget: () => void;
  /** Whether the text came so short a time ago that a press now is the second half of a double one. */
  readonly justTold: () => boolean;
}

/**
 * What the card that calls this says of the person's change. Once the card
 * has left the page, `tell` says it as the page's notice, and once the person
 * has left /me the next such card says it, which may be on the page already.
 * That one takes it over, so it goes as any other text of the card's. Not
 * what is uncertain: the card notes that itself, for as long as it is so. Nor
 * after a new sign-in, which may have shown it, or come after another change.
 */
export function useTold(card: CardName): Tells {
  const { say } = useNotices();
  const { personKey } = useSession();
  const [signIn] = useState(personKey);
  const closed = useClosed();
  const [told, setTold] = useState<Told | undefined>(undefined);
  const toldAt = useRef(-Infinity);
  const tell = useCallback(
    (what: Told) => {
      if (!closed()) {
        setTold(what);
        toldAt.current = performance.now();
      }
      if (closed() && !say(what.words)) {
        noteUnheard(card, what, signIn);
      } else {
        unheard.note(card, undefined);
      }
    },
    [closed, say, card, signIn],
  );
  const left = useNoted(unheard, card);
  useLayoutEffect(() => {
    if (left?.signIn.deref() === signIn) {
      tell(left.told);
    }
  }, [left, signIn, tell]);
  const forget = useCallback(() => {
    setTold(undefined);
  }, []);
  const justTold = useCallback(() => performance.now() - toldAt.current <= APART_MS, []);
  return { told, tell, forget, justTold };
}

const ICON = "mt-0.5 size-4 shrink-0";
const WARNING = "rounded-lg bg-warning-tint p-3 text-warning-ink";
const LOOKS = {
  done: { classes: "rounded-lg bg-ok-tint p-3 text-ok-ink", icon: <CircleCheck aria-hidden className={ICON} /> },
  refused: { classes: WARNING, icon: <CircleAlert aria-hidden className={ICON} /> },
  unsure: { classes: WARNING, icon: <Clock aria-hidden className={ICON} /> },
  waits: { classes: "text-sm", icon: undefined },
} as const satisfies Record<Told["look"], object>;

/**
 * The status under a card's button. It is on the page before its text, and
 * says aria-live too, so the text is read, also behind another card's dialog
 * (shared/notices.tsx). When the focus is in the card as the text comes, the
 * text and what has the focus show in the window.
 */
export function CardStatus({ told }: { readonly told: Told | undefined }) {
  const texts = useMeTexts();
  const place = useRef<HTMLDivElement>(null);
  const key = told?.words.key;
  useLayoutEffect(() => {
    if (key !== undefined && place.current?.closest("section")?.contains(document.activeElement) === true) {
      bringIntoView(document.activeElement);
    }
  }, [key]);
  const { classes, icon } = LOOKS[told?.look ?? "waits"];
  return (
    <div ref={place} role="status" aria-live="polite" data-slot="card-status" className="empty:sr-only">
      {told !== undefined && (
        <p key={key} className={`flex items-start gap-2 ${classes}`}>
          {icon}
          <span className="min-w-0">{told.account === undefined ? texts.text(told.words) : <Isolated text={texts.text(told.account.words)}>{told.account.label}</Isolated>}</span>
        </p>
      )}
    </div>
  );
}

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
      <CircleAlert aria-hidden className={ICON} />
      <span className="min-w-0">{children}</span>
    </div>
  );
}

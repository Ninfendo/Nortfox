// SPDX-License-Identifier: AGPL-3.0-only

// "Tvåstegsverifiering" (docs/design/screens/profile.md, section 2; issue
// #148): how often a password sign-in asks for the code from the app. The
// card shows the person's choice from getMe, and "Spara" is unavailable
// until the person has chosen another. It then opens the verification
// dialog, which takes only the password for this change.
//
// The change ends every other session of the person, and this one stays. It
// answers nothing, so the page writes the choice that it sent into getMe's
// answer, and then reads getMe again. So the card never shows the choice
// from before beside the notice that says that the new one is saved: not
// while the read runs, and not when it fails. A read that ran as the change
// was made may bring the old choice, so it is cut short. While the cache
// holds no answer to change, as right after another tab chose a company, the
// page shows the choice over what it showed last (shared/read-place.tsx).
//
// A change whose dialog closed while it ran may be saved all the same. The
// card says so then too, or the notice of the section that the person has
// gone to, and the card shows what is saved.
//
// "Spara" has the focus once the dialog has closed, and is unavailable again:
// nothing is changed since. While the card says that the choice is saved, that
// reason has no tip, which would seem to deny it.

import type { Me, Session } from "@nortfox/client";
import { message, type AnyTextKey, type Message } from "@nortfox/i18n";
import { Button, RadioGroup, RadioOption } from "@nortfox/ui";
import { useId, useRef, useState } from "react";
import { useClient } from "../../api/client.ts";
import { useOnline } from "../../app/online.ts";
import { ME_QUERY_KEY } from "../../app/session.tsx";
import { useMeCache } from "../shared/me-cache.ts";
import type { ShowMeanwhile } from "../shared/read-place.tsx";
import { useMeTexts } from "../texts.ts";
import { VerifyDialog } from "../verification/verify-dialog.tsx";
import { CARD_BUTTON, Card, CardStatus, useTold } from "./card.tsx";

type TwoStep = NonNullable<Me["twoStep"]>;

/** The choices with their words, in the order that they stand in. */
const CHOICES = [
  ["new_device_90_days", message("me.security.two-step.new_device_90_days")],
  ["every_login", message("me.security.two-step.every_login")],
] as const satisfies readonly (readonly [TwoStep, Message<AnyTextKey>])[];

export interface TwoStepCardProps {
  readonly session: Session;
  /** The person's choice, as getMe gives it; the contract lets an answer lack it. */
  readonly twoStep: TwoStep | undefined;
  readonly showMeanwhile: ShowMeanwhile<Me>;
}

export function TwoStepCard({ session, twoStep, showMeanwhile }: TwoStepCardProps) {
  const texts = useMeTexts();
  const { t } = texts;
  const client = useClient();
  const { online } = useOnline();
  const { told, tell, forget } = useTold();
  const { now, readAgain } = useMeCache();
  const button = useRef<HTMLButtonElement>(null);
  const legendId = useId();
  // What the person has chosen and not saved.
  const [chosen, setChosen] = useState<TwoStep | undefined>(undefined);
  const [asks, setAsks] = useState(false);
  const shown = chosen ?? twoStep;
  /** The change is made, and the server has this choice. */
  const saved = (choice: TwoStep) => {
    const withChoice = (me: Me): Me => ({ ...me, twoStep: choice });
    const cache = now();
    void cache.cancelQueries({ queryKey: ME_QUERY_KEY });
    const known = cache.getQueryData<Me>(ME_QUERY_KEY);
    if (known === undefined) {
      showMeanwhile(withChoice);
    } else {
      cache.setQueryData<Me>(ME_QUERY_KEY, withChoice(known));
    }
    void readAgain();
    setChosen(undefined);
    tell(message("me.notice.two-step"), "done");
  };
  return (
    <Card title={t("me.security.two-step-title")}>
      <div className="flex flex-col gap-2">
        <p id={legendId} className="text-sm font-medium">
          {t("me.security.two-step-legend")}
        </p>
        <RadioGroup
          aria-labelledby={legendId}
          value={shown ?? null}
          onValueChange={(choice) => {
            setChosen(choice as TwoStep);
            forget();
          }}
        >
          {CHOICES.map(([choice, words]) => (
            <RadioOption key={choice} value={choice}>
              {texts.text(words)}
            </RadioOption>
          ))}
        </RadioGroup>
      </div>
      <p className="text-sm text-muted-foreground">{t("me.security.two-step-ends")}</p>
      <Button
        ref={button}
        type="button"
        variant="outline"
        className={CARD_BUTTON}
        disabledReason={online ? (shown === twoStep ? t("recovery.not-changed") : undefined) : t("outside.needs-connection")}
        withoutTip={online && told !== undefined}
        onClick={() => {
          setAsks(true);
        }}
      >
        {t("me.personal.save")}
      </Button>
      <CardStatus told={told} />
      {shown !== undefined && (
        <VerifyDialog
          session={session}
          open={asks}
          change={{ twoStep: shown }}
          send={async (change, verification, options) => {
            await client.updateTwoStep({ ...change, verification }, options);
            return change.twoStep;
          }}
          notDone={t("me.security.two-step-unsure")}
          mayBeMade
          onDone={saved}
          onClose={() => {
            setAsks(false);
          }}
          finalFocus={() => button.current}
        />
      )}
    </Card>
  );
}

// SPDX-License-Identifier: AGPL-3.0-only

// "Radera NortFox ID" on the page (docs/design/screens/profile.md, section
// 4; issue #148): what goes with the NortFox ID and what stays, and the
// button that opens the one dialog, where the person confirms it
// (delete-dialog.tsx). This button deletes nothing, so it is an outline
// button. Each list is named by the words over it.

import type { Session } from "@nortfox/client";
import { message } from "@nortfox/i18n";
import { Button } from "@nortfox/ui";
import { useId, useRef, useState } from "react";
import { useOnline } from "../../app/online.ts";
import { CARD_BUTTON } from "../security/card.tsx";
import { useMeTexts } from "../texts.ts";
import { DeleteDialog } from "./delete-dialog.tsx";

/** What goes, and what stays. */
const LISTS = [
  {
    over: message("me.privacy.removed"),
    lines: [message("me.privacy.removed-details"), message("me.privacy.removed-sign-in"), message("me.privacy.removed-activity"), message("me.privacy.removed-programs")],
  },
  {
    over: message("me.privacy.kept"),
    lines: [message("me.privacy.kept-company"), message("me.privacy.kept-name"), message("me.privacy.kept-history")],
  },
] as const;

export function Deletion({ session }: { readonly session: Session }) {
  const texts = useMeTexts();
  const { t } = texts;
  const { online } = useOnline();
  const [asks, setAsks] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  return (
    <>
      <h3 className="text-base font-semibold wrap-anywhere">{t("me.privacy.delete")}</h3>
      <p className="wrap-anywhere">{t("me.privacy.delete-intro")}</p>
      <p className="wrap-anywhere">
        <strong>{t("me.privacy.delete-final")}</strong>
      </p>
      {LISTS.map(({ over, lines }) => (
        <div key={over.key} className="flex flex-col gap-1 wrap-anywhere">
          <p id={`${id}${over.key}`}>
            <strong>{texts.text(over)}</strong>
          </p>
          <ul aria-labelledby={`${id}${over.key}`} className="list-disc pl-5">
            {lines.map((line) => (
              <li key={line.key}>{texts.text(line)}</li>
            ))}
          </ul>
        </div>
      ))}
      <p className="wrap-anywhere">{t("me.privacy.delete-means")}</p>
      <Button
        ref={button}
        type="button"
        variant="outline"
        className={CARD_BUTTON}
        disabledReason={online ? undefined : t("outside.needs-connection")}
        onClick={() => {
          setAsks(true);
        }}
      >
        {t("me.privacy.delete")}
      </Button>
      <DeleteDialog
        session={session}
        open={asks}
        onClose={() => {
          setAsks(false);
        }}
        finalFocus={() => button.current}
      />
    </>
  );
}

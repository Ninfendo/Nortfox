// SPDX-License-Identifier: AGPL-3.0-only

// "Ladda ner kodfil" (docs/design/screens/profile.md, section 2; plan 2.12,
// G12; issue #148, S5): the recovery code as a text file, for a person who
// keeps it in a file. The page makes the file in its own memory and hands it
// to the browser's download, so nothing goes over the network. The file
// holds a line that says what it is, and the code, and nothing of whose it
// is.
//
// The file's address is one that the browser gives, blob: and an id, and
// holds no code. It works for as long as it is not revoked, and the browser
// keeps the file for it. So the page revokes it in the next task, once the
// browser has taken the file, and also when the view that shows the code
// closes before that. The link goes from the page with it.
//
// This is the only module that makes such an address or gives a link a
// download (eslint.config.js).

import { Button } from "@nortfox/ui";
import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useMeTexts } from "../texts.ts";
import { CARD_BUTTON } from "./card.tsx";

export interface CodeFileButtonProps {
  readonly code: string;
}

export function CodeFileButton({ code }: CodeFileButtonProps) {
  const { t } = useMeTexts();
  const link = useRef<HTMLAnchorElement>(null);
  // The file's address, until it is revoked.
  const [address, setAddress] = useState<string | undefined>(undefined);
  // As the address goes, and with the view: before the page is drawn again, so also as the browser leaves the page.
  useLayoutEffect(() => {
    if (address === undefined) {
      return undefined;
    }
    const revokes = setTimeout(() => {
      setAddress(undefined);
    });
    return () => {
      clearTimeout(revokes);
      URL.revokeObjectURL(address);
    };
  }, [address]);
  const save = () => {
    const file = new Blob([`${t("me.security.recovery-file-says")}\n${code}\n`], { type: "text/plain;charset=utf-8" });
    // The link stands on the page before it is pressed.
    flushSync(() => {
      setAddress(URL.createObjectURL(file));
    });
    link.current?.click();
  };
  return (
    <>
      <Button type="button" variant="outline" className={CARD_BUTTON} onClick={save}>
        {t("me.security.recovery-file")}
      </Button>
      {address !== undefined && <a ref={link} href={address} download={t("me.security.recovery-file-name")} hidden />}
    </>
  );
}

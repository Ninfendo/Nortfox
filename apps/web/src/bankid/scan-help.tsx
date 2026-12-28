// SPDX-License-Identifier: AGPL-3.0-only

// "Hjälp att skanna QR-koden" of the BankID view (issue #153, section 9;
// docs/design/screens/login.md, section 4): a button that opens a short help
// under it, for a person who has not scanned such a code before, and closes
// it again. It shows with the QR code alone, and goes with it. The help
// stays open while the code changes, and asks the server for nothing, so it
// works while the browser is offline too.

import { Button } from "@nortfox/ui";
import { useId, useState } from "react";
import { ignoreHeldEnter } from "../shared/held-enter.ts";
import { useBankIdTexts } from "./texts.ts";

export interface ScanHelpProps {
  /** The press moves the controls under the help: the page takes no second half of a double-click. */
  readonly onPress: () => void;
}

export function ScanHelp({ onPress }: ScanHelpProps) {
  const { t } = useBankIdTexts();
  const [isOpen, setIsOpen] = useState(false);
  const help = useId();
  return (
    <>
      <Button
        type="button"
        variant="link"
        className="h-auto min-h-8 max-w-full self-center whitespace-normal"
        aria-expanded={isOpen}
        aria-controls={isOpen ? help : undefined}
        onKeyDown={ignoreHeldEnter}
        onClick={() => {
          onPress();
          setIsOpen(!isOpen);
        }}
      >
        {t("bankid-view.scan-help")}
      </Button>
      {isOpen && (
        <p id={help} className="text-center">
          {t("bankid-view.scan-help-text")}
        </p>
      )}
    </>
  );
}

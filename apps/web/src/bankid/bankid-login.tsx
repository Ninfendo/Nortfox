// SPDX-License-Identifier: AGPL-3.0-only

// BankID on the login page (issue #153, section 9; docs/design/screens/
// login.md, section 4), which takes the place of the sign-in buttons and the
// form when the person chooses it: the heading, and under it the BankID view
// (bankid-view.tsx). That view, with its words and the drawing of QR codes,
// is a file of its own, since the web app's first file has a budget; it loads
// here, and on a phone or a tablet ahead, with the login page
// (login/login-page.tsx). The heading has the focus from the press on, and
// stays the same when the view comes; the view gives it other words while
// its password step shows. Until the view comes a skeleton shows, and it
// stays until the order has started: the two are one wait to the person.
//
// "Avbryt" stands under all of these from the press on, so a file that is
// slow, or never comes, leaves the way back too. It is one button for as long
// as BankID has the card, and keeps the focus when the view comes. It cancels
// the view's order, when there is one, and gives the login page back.
//
// The page takes no click for half a second after each press that puts other
// controls where the pressed one was, since the second half of a double-click
// comes in that time (shared/second-click.ts): the press that opened the view,
// "Försök igen", and the view's own "Förläng tiden", "Verifiera", help, switch
// between the devices, and press that opens or closes the full screen.
// Without it that half could press "Avbryt", open the operator's notice,
// whose link is the page's last line, or take the focus from where the press
// had put it. That half second goes on when BankID has left the card, as when
// the right password has brought the company picker (issue #274).
//
// When the file does not load, the page stays: the failure shows in the card,
// with "Försök igen" and "Avbryt", so the person can sign in another way.
// "Försök igen" loads the file once more. After an upgrade the old file is
// gone for good, and some browsers keep what an import failed with, so when
// the second try fails too the page reloads, once (app/chunk-reload.tsx), and
// the look stays when it may not.

import { Button } from "@nortfox/ui";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentType, type Ref } from "react";
import { loadQuietly, reloadsForLook } from "../app/chunk-reload.tsx";
import { ServerFailed } from "../app/failure.tsx";
import { Loading } from "../app/loading.tsx";
import { useTexts } from "../app/texts.tsx";
import { FocusedHeading } from "../shared/focused-heading.tsx";
import { ignoreSecondClick } from "../shared/second-click.ts";

export interface BankIdLoginProps {
  readonly online: boolean;
  /** A call failed while the browser says it is offline. */
  readonly onOffline: () => void;
  /** The browser has its session: the page reads it, and goes on. */
  readonly onSignedIn: () => Promise<void>;
  /** "Avbryt": the login page takes the card back. */
  readonly onLeave: () => void;
}

/** What the view can do for "Avbryt". */
export interface BankIdViewHandle {
  /** Cancels its order, if one runs, and shows nothing more. */
  readonly cancel: () => void;
}

export interface BankIdViewProps extends Omit<BankIdLoginProps, "onLeave"> {
  readonly ref: Ref<BankIdViewHandle>;
  /** When the wait for the order's start began, with the wait for the view's file, on the page's clock. */
  readonly since: number;
  /** A press of "Förläng tiden", "Försök igen", "Verifiera", the help, the switch between the devices, or what opens or closes the full screen puts other controls under the pointer: the page takes no second half of a double-click. */
  readonly onPress: () => void;
  /** A new order has taken the place of a message or a button that had the focus: the heading takes it. */
  readonly onAnew: () => void;
  /** The card's heading, while the view shows a step that has one of its own; none gives the view's. */
  readonly onTitle: (title: string | undefined) => void;
}

/** What the view's file gives. */
interface BankIdFile {
  readonly BankIdView: ComponentType<BankIdViewProps>;
}

/** Where the view comes from: a code-split file. A test replaces `load`. */
export const bankIdFile: { load: () => Promise<BankIdFile> } = {
  load: () => import("./bankid-view.tsx"),
};

export function BankIdLogin({ onLeave, ...shown }: BankIdLoginProps) {
  const { t } = useTexts();
  const [file, setFile] = useState<BankIdFile | undefined>(undefined);
  // How many times the file has been asked for after the first, and the last of these that failed, if any did.
  const [asked, setAsked] = useState(0);
  const [failed, setFailed] = useState<number | undefined>(undefined);
  // Another number each time that the heading takes the focus anew.
  const [entry, setEntry] = useState(0);
  const [title, setTitle] = useState<string | undefined>(undefined);
  // When the person last pressed a button that puts other controls under the pointer, from BankID's on. The wait for the file and for the order's start began at such a press.
  const [since, setSince] = useState(() => performance.now());
  const pressed = useCallback(() => {
    setSince(performance.now());
  }, []);
  const look = useRef<HTMLDivElement>(null);
  const view = useRef<BankIdViewHandle>(null);
  const anew = useCallback(() => {
    setEntry((times) => times + 1);
  }, []);
  // With the press on the screen, not after it: the next event may be the second half already.
  useLayoutEffect(() => {
    ignoreSecondClick();
  }, [since]);
  useEffect(() => {
    let gone = false;
    const again = () => {
      setAsked((times) => times + 1);
    };
    void loadQuietly(() => bankIdFile.load()).then((loaded) => {
      if (gone) {
        return;
      }
      if (loaded !== undefined) {
        setFile(loaded);
        // The failure's "Försök igen" had the focus, and has gone.
        if (asked > 0) {
          anew();
        }
      } else if (asked === 0 || !navigator.onLine || !reloadsForLook(again)) {
        setFailed(asked);
      }
    });
    return () => {
      gone = true;
    };
  }, [asked, anew]);
  useEffect(() => {
    look.current?.focus();
  }, [failed]);
  const cancel = () => {
    view.current?.cancel();
    onLeave();
  };
  return (
    <>
      <FocusedHeading key={entry} level={1} text={title ?? t("login.with-bankid")} />
      {file !== undefined ? (
        <file.BankIdView {...shown} ref={view} since={since} onPress={pressed} onAnew={anew} onTitle={setTitle} />
      ) : failed === undefined ? (
        <div aria-busy>
          <Loading since={since} />
        </div>
      ) : (
        <ServerFailed
          ref={look}
          text={t("app.page-failed")}
          busy={failed !== asked}
          onRetry={() => {
            pressed();
            setAsked(asked + 1);
          }}
        />
      )}
      {/* One element with two looks, so it keeps the focus: a button, and a link at a step with a heading of its own, whose primary is its own button (login.md, section 4). */}
      {title === undefined ? (
        <Button type="button" variant="outline" className="h-10 w-full" onClick={cancel}>
          {t("outside.cancel")}
        </Button>
      ) : (
        <Button type="button" variant="link" onClick={cancel}>
          {t("outside.cancel")}
        </Button>
      )}
    </>
  );
}

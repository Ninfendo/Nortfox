// SPDX-License-Identifier: AGPL-3.0-only

// "Kopplade konton" (docs/design/screens/profile.md, section 2; issue #148):
// the person's accounts at the login providers. A row for each provider that
// the install has, in its order, with "Koppla" or "Koppla bort", and then one
// for each linked account whose provider the install no longer lists, which
// can only be unlinked. BankID has no row. With no provider and no link there
// is no card. The card waits for the list of providers, so its rows do not
// jump. When the list cannot be read, or waits for the connection, the card
// shows the person's links, and says nothing of it: they can be unlinked all
// the same.
//
// "Koppla" sends the browser to the provider at once (start-link.ts). What a
// start that failed says stands under its row. "Koppla bort" opens the
// verification dialog. The row has one button, whose words change, so the
// button keeps its focus when the account is unlinked, here or in another
// tab. When the row goes, its focus goes to the card's heading, and when the
// card goes too, to the section's.
//
// The link goes from getMe's answer as soon as the unlink is made, and then
// the page reads getMe again, as after a two-step choice (two-step-card.tsx):
// no row says that an account is linked beside the words that it is not. An
// account that was not linked any more is told of in the same way. What an
// unlink did is said under the rows, or as the page's notice when no card is
// left to say it. One that got no answer, and that the person gave up on, may
// be made: the card says that it is uncertain until getMe tells that it is.
//
// What the card says of an account waits for its row to say the same, which
// comes a moment after the change, so the two change as one, and a card that
// goes with its last row leaves the words to the page's notice alone. That an
// account is linked waits for no row while getMe cannot be read, since the row
// is old then. Once the row says the opposite, or names another account, as
// after a change in another tab, the words go, and do not come back.
//
// The link page sends the person back here (oidc/way-back.tsx), and the card
// says in the same way what became of the link: that it is made, once getMe
// has given the account's label, or without the label when that read fails;
// or that it is uncertain. The row's button then takes the focus, with the
// text, so the second half of an Enter that is pressed twice finds the text
// (card.tsx). After "Börja om", and after "Avbryt" when the link may be made,
// the card's heading takes it, also with the text. Until then, and after any
// other "Avbryt", the section's heading has it, and a person who has moved it
// on keeps it where it is.
//
// An account's label is the provider's text, so it stands isolated: in its
// row, and in what the card says of a link that is made. No notice of the
// page's has it, nor what is kept for the next visit.

import type { ChangeVerification, LoginMethods, Me, OidcLink, Session } from "@nortfox/client";
import { message } from "@nortfox/i18n";
import { BrandLogo, Button, type Brand } from "@nortfox/ui";
import type { UseQueryResult } from "@tanstack/react-query";
import { KeyRound } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useClient } from "../../api/client.ts";
import { GivesFocus } from "../../app/gives-focus.tsx";
import { useReadFailure } from "../../app/read-failure.ts";
import { ME_QUERY_KEY } from "../../app/session.tsx";
import { goneFrom } from "../shared/gone-from.ts";
import { focusText } from "../shared/in-view.ts";
import { Isolated, VALUE } from "../shared/isolated.tsx";
import { useMeCache } from "../shared/me-cache.ts";
import { useNotices } from "../shared/notices.tsx";
import type { ShowMeanwhile } from "../shared/read-place.tsx";
import { useSectionHeading } from "../shared/section-heading.ts";
import { outcomeTold, useWayBack } from "../oidc/way-back.tsx";
import { useMeTexts } from "../texts.ts";
import { ChangeFailure } from "../verification/change-failure.tsx";
import { useClosed, type ChangeOptions } from "../verification/use-change.ts";
import { VerifyDialog } from "../verification/verify-dialog.tsx";
import { AnswerLost, CARD_BUTTON, Card, CardStatus, WAITS, useTold, type Told } from "./card.tsx";
import { useStartLink, type StartLink } from "./start-link.ts";

const UNSURE: Told = { words: message("me.security.unlink-unsure"), look: "unsure" };

/** A provider, as an unlink names it to the server and to the person. */
interface Provider {
  readonly provider: string;
  readonly name: string;
}

const notLinked = ({ provider }: Provider): Told => ({ words: message("me.refusal.oidc-link-not-found"), look: "refused", of: { provider, linked: false } });
const unlinked = ({ provider, name }: Provider): Told => ({ words: message("me.notice.unlinked", { name }), look: "done", of: { provider, linked: false } });
/** The account is linked, with its label when the page has it. */
const linkedAs = ({ provider, name }: Provider, label: string | undefined): Told => ({
  ...outcomeTold({ how: "linked", provider, name }),
  account: label === undefined ? undefined : { words: message("me.notice.linked-account", { name, account: VALUE }), label },
});

/** Whether the account's row says what the card's words do: that it is linked, and with the label that they name, or that it is not. */
function rowSays(links: readonly OidcLink[], { of, account }: Told): boolean {
  const link = links.find(({ provider }) => provider === of?.provider);
  return of?.linked === true ? link !== undefined && (account === undefined || account.label === link.accountLabel) : link === undefined;
}

/** A change of an account whose answer never came: what it was to do, once the person has given up on it. */
interface Lost extends Provider {
  readonly becomes: "linked" | "unlinked";
}

interface Account extends Provider {
  /** The brand whose logo the install serves for the provider. */
  readonly brand: Brand | undefined;
  /** The person's account there. */
  readonly link: OidcLink | undefined;
}

/** The rows: the install's providers in its order, and then the links of those that it does not list. */
function accountsOf(links: readonly OidcLink[], methods: LoginMethods | undefined): readonly Account[] {
  const listed = (methods?.oidcProviders ?? []).map(({ id, name, kind }) => ({
    provider: id,
    name,
    brand: kind !== "oidc" && methods?.logos.includes(kind) === true ? kind : undefined,
    link: links.find((one) => one.provider === id),
  }));
  const others = links.filter((link) => listed.every(({ provider }) => provider !== link.provider));
  return [...listed, ...others.map((link) => ({ provider: link.provider, name: link.name, brand: undefined, link }))];
}

export interface LinkedAccountsProps {
  readonly session: Session;
  /** The person's links, as getMe gives them; the contract lets an answer lack them. */
  readonly links: readonly OidcLink[] | undefined;
  /** Whether the last read of getMe failed, or waits for the connection: the links are then those of an earlier one. */
  readonly unread: boolean;
  readonly methods: UseQueryResult<LoginMethods>;
  readonly showMeanwhile: ShowMeanwhile<Me>;
}

export function LinkedAccounts({ session, links = [], unread, methods, showMeanwhile }: LinkedAccountsProps) {
  const texts = useMeTexts();
  const { t } = texts;
  const client = useClient();
  const { say } = useNotices();
  const { told, tell, forget, justTold } = useTold("links");
  const closed = useClosed();
  const { now, readAgain } = useMeCache();
  const start = useStartLink();
  const { failure, waits } = useReadFailure(methods);
  const heading = useRef<HTMLHeadingElement>(null);
  const sectionHeading = useSectionHeading();
  // The button that opened the dialog.
  const opener = useRef<HTMLButtonElement>(null);
  const [asked, setAsked] = useState<Provider | undefined>(undefined);
  const [asks, setAsks] = useState(false);
  // The change that may be made though no answer came, once the person has given up on it.
  const [lost, setLost] = useState<Lost | undefined>(undefined);
  // The provider whose link the person has just come back from: its row's button takes the focus.
  const [arrived, setArrived] = useState<string | undefined>(undefined);
  const { outcome, take, landing } = useWayBack();
  // Whether the list of providers has come, or is not waited for. From then on the card stays, also while the list is read again.
  const [settled, setSettled] = useState(false);
  if (!settled && (methods.data !== undefined || failure !== undefined || waits)) {
    setSettled(true);
  }
  /** What the card says of a change that may be made. */
  const uncertain = lost && (lost.becomes === "linked" ? outcomeTold({ ...lost, how: "unsure" }) : UNSURE);
  const accounts = settled ? accountsOf(links, methods.data) : [];
  const shows = accounts.length > 0;
  const link = lost && links.find(({ provider }) => provider === lost.provider);
  const isMade = lost !== undefined && (link !== undefined) === (lost.becomes === "linked");
  useLayoutEffect(() => {
    // getMe tells what the lost answer would have, and so does a later unlink of the same account. Before the page paints, since the row says it already: neither "uncertain" nor "not linked any more" shows beside it.
    if (isMade) {
      setLost(undefined);
      tell(link === undefined ? unlinked(lost) : linkedAs(lost, link.accountLabel));
    }
  }, [isMade, lost, link, tell]);
  const agrees = told !== undefined && rowSays(links, told);
  // The words that the row has said too.
  const [agreed, setAgreed] = useState<Told | undefined>(undefined);
  if (agrees && agreed !== told) {
    setAgreed(told);
  }
  if (!agrees && told !== undefined && agreed === told) {
    forget();
  }
  /** Whether the words wait for the row. While getMe cannot be read, no row can say that an account has been linked, so the words do not wait. That it is unlinked the row says without getMe (gone). */
  const isEarly = told !== undefined && !agrees && !(unread && told.of?.linked === true);
  /** The link page's link is made: the card says it with the account's label, once getMe gives it. */
  const says = async ({ provider, name }: Provider) => {
    const ofProvider = (link: OidcLink) => link.provider === provider;
    let label = links.find(ofProvider)?.accountLabel;
    if (label === undefined) {
      await readAgain();
      label = now().getQueryData<Me>(ME_QUERY_KEY)?.oidcLinks?.find(ofProvider)?.accountLabel;
    }
    tell(linkedAs({ provider, name }, label));
    if (landing.current === "row") {
      landing.current = undefined;
      setArrived(provider);
    }
  };
  useEffect(() => {
    if (settled && outcome !== undefined) {
      take();
      const { how, provider, name } = outcome;
      if (how === "linked") {
        void says({ provider, name });
      } else {
        setLost({ becomes: "linked", provider, name });
      }
    }
  }, [settled, outcome, take]);
  useEffect(() => {
    if (shows && landing.current === "card") {
      landing.current = undefined;
      if (!goneFrom(sectionHeading?.current)) {
        focusText(heading.current);
      }
    }
  }, [shows, landing, sectionHeading]);
  useLayoutEffect(() => {
    if (settled && !shows && told !== undefined) {
      say(told.words);
      forget();
    }
  }, [settled, shows, told, say, forget]);
  /** The account is not linked: the row says so at once, and the card says why with it. */
  const gone = ({ provider }: Provider, why: Told) => {
    const without = (me: Me): Me => ({ ...me, oidcLinks: (me.oidcLinks ?? []).filter((link) => link.provider !== provider) });
    const cache = now();
    void cache.cancelQueries({ queryKey: ME_QUERY_KEY });
    const known = cache.getQueryData<Me>(ME_QUERY_KEY);
    if (known === undefined) {
      showMeanwhile(without);
    } else {
      cache.setQueryData<Me>(ME_QUERY_KEY, without(known));
    }
    void readAgain();
    tell(why);
  };
  const unlink = async (account: Provider, verification: ChangeVerification, options: ChangeOptions) => {
    await client.unlinkOidc({ provider: account.provider, verification }, options);
    return account;
  };
  return (
    <>
      <GivesFocus to={sectionHeading}>
        {shows && (
          <Card title={t("me.security.links")} heading={heading}>
            <p>{t("me.security.links-intro")}</p>
            <ul className="flex flex-col divide-y divide-border">
              {accounts.map((account) => (
                <AccountRow
                  key={account.provider}
                  account={account}
                  start={start}
                  heading={heading}
                  arrives={account.provider === arrived}
                  onPress={(button, detail) => {
                    // The second half of an Enter that is pressed twice, in the dialog's "Lösenord" (card.tsx).
                    if (detail === 0 && justTold()) {
                      return;
                    }
                    forget();
                    if (account.link === undefined) {
                      void start.run(account.provider);
                    } else {
                      opener.current = button;
                      setAsked({ provider: account.provider, name: account.name });
                      setAsks(true);
                    }
                  }}
                />
              ))}
            </ul>
            <CardStatus told={start.waits ? WAITS : isEarly ? undefined : (told ?? (asks ? undefined : uncertain))} />
          </Card>
        )}
      </GivesFocus>
      {/* Beside the card, which may go with its last row before the dialog has gone. */}
      {asked !== undefined && (
        <VerifyDialog
          session={session}
          open={asks}
          change={asked}
          send={unlink}
          bankId={{ operation: "unlinkOidc", change: ({ provider }) => ({ provider }), send: unlink }}
          notDone={texts.text(UNSURE.words)}
          mayBeMade
          onDone={(account) => {
            gone(account, unlinked(account));
          }}
          onRefused={({ code }) => {
            const wasGone = code === "oidc-link-not-found";
            if (wasGone) {
              gone(asked, notLinked(asked));
            }
            return wasGone;
          }}
          onUnsure={() => {
            if (closed()) {
              tell(UNSURE);
            } else {
              setLost({ becomes: "unlinked", ...asked });
            }
          }}
          onClose={() => {
            setAsks(false);
          }}
          finalFocus={() => {
            if (opener.current?.isConnected === true) {
              return opener.current;
            }
            return heading.current === null && sectionHeading !== undefined ? sectionHeading.current : heading.current;
          }}
        />
      )}
    </>
  );
}

interface AccountRowProps {
  readonly account: Account;
  readonly start: StartLink;
  /** The card's heading, which takes the focus of a row that goes. */
  readonly heading: RefObject<HTMLHeadingElement | null>;
  /** Whether the person has just come back from the link of this account. */
  readonly arrives: boolean;
  /** The row's button is pressed; `detail` is 0 for a press of a key. */
  readonly onPress: (button: HTMLButtonElement, detail: number) => void;
}

/** One provider, with the person's account there. The form is what a failure asks whether the person has gone from (verification/change-failure.tsx); nothing in it is sent. */
function AccountRow({ account: { provider, name, brand, link }, start, heading, arrives, onPress }: AccountRowProps) {
  const { t } = useMeTexts();
  const button = useRef<HTMLButtonElement>(null);
  const lostText = useRef<HTMLDivElement>(null);
  const sectionHeading = useSectionHeading();
  useEffect(() => {
    // The section's heading had the focus meanwhile.
    if (arrives && !goneFrom(sectionHeading?.current)) {
      focusText(button.current);
    }
  }, [arrives, sectionHeading]);
  // A start of another tab's, or of an earlier press, says nothing of an account that is linked.
  const starts = link === undefined && start.provider === provider;
  const addressLost = starts && start.lost;
  useEffect(() => {
    const text = lostText.current;
    if (text !== null && !goneFrom(text.closest("form"))) {
      focusText(text);
    }
  }, [addressLost]);
  return (
    <li className="py-3">
      <GivesFocus to={heading}>
        <form className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <ProviderLogo brand={brand} />
            <div className="min-w-0 flex-[1_1_8rem]">
              <p className="font-medium">{name}</p>
              <p className="text-sm text-muted-foreground">{link === undefined ? t("me.security.not-linked") : <Isolated text={t("me.security.linked-to", { account: VALUE })}>{link.accountLabel}</Isolated>}</p>
            </div>
            <Button
              ref={button}
              type="button"
              variant="outline"
              className={`${CARD_BUTTON} ms-auto self-center`}
              aria-label={link === undefined ? t("me.security.link-named", { name }) : t("me.security.unlink-named", { name })}
              busy={starts && start.busy}
              disabledReason={start.online ? undefined : t("outside.needs-connection")}
              onClick={({ currentTarget, detail }) => {
                onPress(currentTarget, detail);
              }}
            >
              {link === undefined ? t("me.security.link") : t("me.security.unlink")}
            </Button>
          </div>
          <GivesFocus to={button}>
            {addressLost && <AnswerLost place={lostText}>{t("me.security.link-lost")}</AnswerLost>}
            <ChangeFailure
              failure={starts ? start.failure : undefined}
              notDone={t("me.security.link-not-made")}
              busy={start.busy}
              onRetry={() => {
                void start.again(provider);
              }}
            />
          </GivesFocus>
        </form>
      </GivesFocus>
    </li>
  );
}

/** The provider's logo on white in both themes, as its brand asks, or NortFox's own icon in the same place. */
function ProviderLogo({ brand }: { readonly brand: Brand | undefined }): ReactNode {
  return (
    <span data-slot="provider-logo" className={`flex aspect-square h-10 shrink-0 items-center justify-center ${brand === undefined ? "" : "rounded-md border border-border bg-white"}`}>
      {brand === undefined ? <KeyRound aria-hidden className="size-5" /> : <BrandLogo brand={brand} />}
    </span>
  );
}

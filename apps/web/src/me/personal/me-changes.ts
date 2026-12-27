// SPDX-License-Identifier: AGPL-3.0-only

// What the page does with the profile that a change of the person's own data
// answers (plan 2.5, G9; issue #148): updateMe, confirmPersonalEmail and
// addPersonalIdentityNumber. The session takes the person, with no call, so
// the user menu and the greeting show a new name at once. It keeps its
// language, which "Språk" may have changed since. getMe's answer in the cache
// takes exactly the profile: a field that the profile lacks, such as a mobile
// number that was taken away or a change of the e-mail address that has
// ended, goes from it too, and what the profile does not hold, the linked
// accounts, the company, the membership and the permissions, stays.
//
// The profile is the whole person, as the server had them when it made the
// change, and the answer may come late. So what the page has got since the
// change was sent stays: another row's new value, a change of the address
// that has begun, or what another tab saved. `sends` gives what the page has
// as a change goes, useChange keeps it (verification/use-change.ts), and
// `takeProfile` takes from the profile only what the page still has as it was
// then. The page cannot tell which of two values is the later one, so it then
// asks the server, which useChange sees to.
//
// Two changes of the same thing may run at once: the first one's answer is
// slow, so the person closes its dialog and sends another value. The page
// knows which of these the person wants: the one that they sent last. So what
// the first one gave the page, by its answer or by a read, gives way to the
// second one's answer. And the first one's answer changes nothing of it when
// it comes after. This holds for the thing that a change changes. Of every
// other thing its answer tells only what the server had then.
//
// A read of getMe that runs may hold the person as they were, so it is
// cancelled, and made again: it may have been about to tell what another tab
// changed, and a section that waits for it would else wait for ever. The
// cache holds no answer to change when another tab's news has just emptied
// it: the page then shows the profile over what it showed last
// (shared/read-place.tsx) until the read answers, so the saved value stands
// beside its notice. The cache itself gets nothing: what the page showed last
// may be another company's, with that company's permissions.

import type { Me, Operations, Profile, Session, User } from "@nortfox/client";
import { hashKey } from "@tanstack/react-query";
import { useLayoutEffect, useMemo, useRef } from "react";
import { useClient } from "../../api/client.ts";
import { ME_QUERY_KEY, useSession } from "../../app/session.tsx";
import { useMeCache } from "../shared/me-cache.ts";
import type { ShowMeanwhile } from "../shared/read-place.tsx";

/** Every field of what a change answers, by the thing that it is a part of: the fields of one thing change together. */
type Things<T> = Readonly<Record<keyof T, string>>;

/** The type check fails on a field that the contract adds, until it stands here. The person has things of their own. */
const OF_PROFILE = { personalIdentityNumber: "pin", mobile: "mobile", twoStep: "two-step", emailChange: "e-mail change" } as const satisfies Things<Omit<Profile, "user">>;
/** A first name never stands with another change's last name. */
const OF_USER = { id: "id", number: "number", name: "name", firstName: "name", lastName: "name", email: "e-mail", language: "language" } as const satisfies Things<User>;

/** Some fields of the person. */
type Fields = Partial<User & Profile>;

/** A row's change, as updateMe takes it, without its verification. */
export type PersonChange = { readonly firstName: string; readonly lastName: string } | { readonly mobile: string | null } | { readonly email: string };

/** What a change sends. A new address waits for its code, and `null` stands for that code: no address waits after it. */
export type Sends = PersonChange | { readonly email: null };

/** The thing that a change changes. */
const thingOf = (sends: Sends): string => ("email" in sends ? OF_PROFILE.emailChange : "mobile" in sends ? OF_PROFILE.mobile : OF_USER.name);

/** Whether the page's fields of the thing that a change changes are what it sends. */
function isSent(sends: Sends, { emailChange, ...fields }: Fields): boolean {
  const shows: Readonly<Record<string, unknown>> = { ...fields, email: emailChange?.email };
  return Object.entries(sends).every(([field, value]) => (shows[field] ?? null) === value);
}

/** What the page has of the person as a change is sent: getMe's answer as it shows, and the session's person. */
export interface PersonHad {
  readonly me: Me;
  readonly user: User;
  /** What the change sends; none for the personnummer, which is added once. */
  readonly sends: Sends | undefined;
  /** The changes that were sent before it, and whose answer the page had not taken. */
  readonly earlier: readonly PersonHad[];
  /** The things that a change sent after it has given the page. */
  readonly overtaken: Set<string>;
}

/** The changes whose answer the page has not taken, for each client, which is one for each load of the page: a change outlives the section that sent it. One that was refused stays, and does no harm. */
const running = new WeakMap<Operations, Set<PersonHad>>();

/** The person on the page, for the rows that change them. */
export interface PersonOnPage {
  /** A change is sent: what the page has now, which useChange keeps for `takeProfile`. */
  readonly sends: (sends?: Sends) => PersonHad;
  /** Takes the profile that a change answered into the page, which had `had` before the change. */
  readonly takeProfile: (profile: Profile, had: PersonHad) => void;
}

/** Whether the page takes a thing from a change's answer, when it has `now` of it, and `before` of it as the change was sent. */
function takes({ sends, earlier, overtaken }: PersonHad, thing: string, now: Fields, before: Fields): boolean {
  if (overtaken.has(thing)) {
    return false;
  }
  const own = (one: Sends | undefined): one is Sends => one !== undefined && thingOf(one) === thing;
  return hashKey([now]) === hashKey([before]) || (own(sends) && earlier.some((one) => own(one.sends) && isSent(one.sends, now)));
}

/** The fields of `things` after a change, each thing as `answer` has it, or as `now` has it. */
function newest<T extends object>(things: Things<T>, now: T, before: T, answer: T, had: PersonHad): T {
  const of = (one: T, thing: string) => Object.fromEntries(Object.entries(one).filter(([field]) => (things as Readonly<Record<string, string>>)[field] === thing));
  const names = [...new Set(Object.values<string>(things))];
  return Object.assign({}, ...names.map((thing) => of(takes(had, thing, of(now, thing), of(before, thing)) ? answer : now, thing))) as T;
}

/** getMe's answer after a change that answered `profile`. */
function withProfile(me: Me, profile: Profile, had: PersonHad): Me {
  const others = Object.fromEntries(Object.entries(me).filter(([field]) => !(field in OF_PROFILE))) as Omit<Me, keyof typeof OF_PROFILE>;
  return { ...others, ...newest<Pick<Me, keyof typeof OF_PROFILE>>(OF_PROFILE, me, had.me, profile, had), user: newest(OF_USER, me.user, had.me.user, profile.user, had) };
}

/** The person on the page that shows `me` in `session`; `showMeanwhile` changes what it shows while the cache holds no answer. */
export function usePersonOnPage({ user }: Session, me: Me, showMeanwhile: ShowMeanwhile<Me>): PersonOnPage {
  const client = useClient();
  const { userChanged } = useSession();
  const { now, readAgain } = useMeCache();
  const shown = useRef({ me, user });
  useLayoutEffect(() => {
    shown.current = { me, user };
  }, [me, user]);
  return useMemo(() => {
    const changes = running.get(client) ?? new Set();
    running.set(client, changes);
    return {
      sends: (sends) => {
        const had: PersonHad = {
          me: now().getQueryData<Me>(ME_QUERY_KEY) ?? shown.current.me,
          user: shown.current.user,
          sends,
          earlier: [...changes],
          overtaken: new Set(),
        };
        changes.add(had);
        return had;
      },
      takeProfile: (profile, had) => {
        changes.delete(had);
        if (had.sends !== undefined) {
          for (const one of had.earlier) {
            one.overtaken.add(thingOf(had.sends));
          }
        }
        userChanged(profile.user, (has) => newest(OF_USER, has, had.user, profile.user, had));
        const cache = now();
        const reads = cache.isFetching({ queryKey: ME_QUERY_KEY }) > 0;
        // Before the promise that it gives, the read is cancelled and the answer that it was to replace is back.
        void cache.cancelQueries({ queryKey: ME_QUERY_KEY });
        const known = cache.getQueryData<Me>(ME_QUERY_KEY);
        if (known === undefined) {
          showMeanwhile((shows) => withProfile(shows, profile, had));
        } else {
          cache.setQueryData<Me>(ME_QUERY_KEY, withProfile(known, profile, had));
        }
        if (reads) {
          void readAgain();
        }
      },
    };
  }, [client, userChanged, now, readAgain, showMeanwhile]);
}

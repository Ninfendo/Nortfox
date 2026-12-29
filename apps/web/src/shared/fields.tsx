// SPDX-License-Identifier: AGPL-3.0-only

// The fields of the login form, the other pages outside the app and the
// profile pages (docs/design/rules.md, section 3; login.md, section 1;
// profile.md): the label above,
// 40 px tall, the help text under the field, and an inline error in its
// place, with aria-invalid and the error as the field's description. The
// password field has the show and hide toggle "Visa lösenord" with
// aria-pressed, and a new password its hint. The one-time code field keeps
// six digits and drops every other character, as typed or pasted. No secret
// is checked for spelling: a browser's checker may send the text it checks
// to a server, so the password, the one-time code and the recovery code say
// spellcheck="false". Nor may a phone's keyboard put a word that it knows in
// the place of what is typed in such a field, or in an address's, so both say
// autocorrect="off". A password says autocapitalize="none" too: while it
// shows, its field is a text field, which an iPhone begins with a capital.
// Nor does the page's HTML hold a secret: React writes what a
// field holds in its value attribute too, and a secret's field keeps that
// one empty (`secret`). Such a field is emptied as it goes from the page:
// React keeps the last text field that had the focus until the focus moves,
// which it never does on a page that the browser keeps for Back. An e-mail
// address's field is a text field with an address's keyboard (EmailField),
// never type="email". A field has a name only when its form gives it one, as
// the login form does: a browser may save what a field with a name it knows
// holds, such as a personnummer.
//
// While "Visa lösenord" is on, the password's field is a text field. Chromium
// writes what a text field holds to its session file on disk, for a tab that
// is opened again, and the password would stay there after the sign-out. It
// leaves out a field that says autocomplete="off". So the password's field
// says that while it shows its text, and else what a password manager knows
// it by. In a form with two passwords both say it while either shows: a
// browser that finds one of them by its name takes that one for the only
// password, and asks for no more (me/security/password-card.tsx).

import { Button, Field, FieldDescription, FieldError, FieldLabel, Input } from "@nortfox/ui";
import { Eye, EyeOff } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref, type RefObject } from "react";
import { useTexts } from "../app/texts.tsx";
import { wordsOf, type Said } from "./said.ts";

export interface TextFieldProps {
  readonly label: string;
  /** The name that a browser and a password manager may know the field by; none by default. */
  readonly name?: string | undefined;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly onBlur?: (() => void) | undefined;
  /** Never "email": use EmailField, which keeps the address as typed. */
  readonly type?: "text" | "tel" | "password" | undefined;
  readonly autoComplete?: string | undefined;
  readonly inputMode?: "numeric" | "email" | "tel" | undefined;
  readonly maxLength?: number | undefined;
  /** Whether it holds a secret, which stands in no attribute then, as in a password's field and a code's. */
  readonly secret?: true | undefined;
  /** False for a secret, which the browser's spell checker must not read, and for an address, neither of which a phone's keyboard may correct; the browser's own choice by default. */
  readonly spellCheck?: false | undefined;
  /** "none" for text whose first letter the browser must leave as typed; the browser's own choice by default. */
  readonly autoCapitalize?: "none" | undefined;
  /** The help text under the field, which an error takes the place of. */
  readonly hint?: string | undefined;
  /** The id of a text of the form that describes the field, where a help text would, while nothing stands under it. */
  readonly describedBy?: string | undefined;
  /** Whether the field shows its value and takes no other, as while the value is on its way to the server. */
  readonly readOnly?: boolean | undefined;
  /** What is wrong with it: in no language yet (said.ts), or as a page under /me writes it, whose words are not the first file's (me/texts.ts). */
  readonly error?: Said | string | undefined;
  readonly inputRef?: Ref<HTMLInputElement> | undefined;
  readonly className?: string | undefined;
  /** What stands inside the field at its right end, such as the password's toggle. */
  readonly after?: ReactNode;
}

/**
 * What a secret's field does that another does not, from the place that it
 * stands in.
 *
 * It keeps what it holds out of its value attribute, and so out of the page's
 * HTML. React sets `defaultValue`, which is that attribute, as it draws the
 * field, and again after each letter. The field is given one of its own that
 * keeps nothing. Its value is untouched.
 *
 * Once it has gone from the page it holds nothing, and stands in nothing, so
 * what keeps it keeps neither the secret nor what stood around it, such as
 * the key of an authenticator app over its code. It asks whether it has gone:
 * React's StrictMode, in development, runs this for a field that stays too.
 */
function useSecretField(secret: true | undefined): RefObject<HTMLDivElement | null> {
  const place = useRef<HTMLDivElement>(null);
  const fieldOf = () => (secret ? place.current?.querySelector("input") : undefined);
  useLayoutEffect(() => {
    const field = fieldOf();
    if (field) {
      field.removeAttribute("value");
      Object.defineProperty(field, "defaultValue", { configurable: true, get: () => "", set: () => undefined });
    }
  }, [secret]);
  useEffect(() => {
    const field = fieldOf();
    return () => {
      if (field?.isConnected === false) {
        field.value = "";
        field.remove();
      }
    };
  }, [secret]);
  return place;
}

export function TextField({
  label,
  name,
  value,
  onChange,
  onBlur,
  type = "text",
  autoComplete,
  inputMode,
  maxLength,
  secret,
  spellCheck,
  autoCapitalize,
  hint,
  describedBy,
  readOnly,
  error,
  inputRef,
  className = "h-10",
  after,
}: TextFieldProps) {
  const texts = useTexts();
  const id = useId();
  const place = useSecretField(secret);
  const below = error ?? hint;
  return (
    <Field data-invalid={error !== undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <div ref={place} className="relative">
        <Input
          ref={inputRef}
          id={id}
          name={name}
          className={className}
          type={type}
          autoComplete={autoComplete}
          inputMode={inputMode}
          maxLength={maxLength}
          spellCheck={spellCheck}
          autoCorrect={spellCheck === false ? "off" : undefined}
          autoCapitalize={autoCapitalize}
          value={value}
          readOnly={readOnly}
          aria-invalid={error !== undefined}
          aria-describedby={below === undefined ? describedBy : `${id}-below`}
          onChange={(event) => {
            onChange(event.target.value);
          }}
          onBlur={onBlur}
        />
        {after}
      </div>
      {error !== undefined ? <FieldError id={`${id}-below`}>{typeof error === "string" ? error : wordsOf(error, texts)}</FieldError> : hint !== undefined && <FieldDescription id={`${id}-below`}>{hint}</FieldDescription>}
    </Field>
  );
}

export type EmailFieldProps = Omit<TextFieldProps, "type" | "inputMode" | "after" | "autoComplete" | "className" | "secret" | "spellCheck" | "autoCapitalize">;

/**
 * An e-mail address, as the person types it. With type="email" Chromium
 * gives the field's value with a domain of å, ä or ö as xn--..., which the
 * server refuses (the contract's address.ts). That type also drops the
 * spaces around the address, and a text field keeps them, so the page trims
 * the address that it sends.
 */
export function EmailField(props: EmailFieldProps) {
  return <TextField {...props} autoComplete="email" inputMode="email" autoCapitalize="none" spellCheck={false} />;
}

export type PasswordFieldProps = Omit<TextFieldProps, "type" | "inputMode" | "after" | "autoComplete" | "className" | "secret" | "spellCheck" | "autoCapitalize"> & {
  /** current-password where the person gives the password, new-password where they choose one. The field says "off" while it shows its text. */
  readonly autoComplete: "current-password" | "new-password";
};

/** A password, with "Visa lösenord" inside the field on its right (rules.md, section 3). */
export function PasswordField(props: PasswordFieldProps) {
  const [shown, setShown] = useState(false);
  return <ToggledPasswordField {...props} hides={!shown} shown={shown} onShown={setShown} />;
}

export type ToggledPasswordFieldProps = PasswordFieldProps & {
  readonly shown: boolean;
  /** The person has pressed "Visa lösenord". */
  readonly onShown: (shown: boolean) => void;
  /** Whether it says its autoComplete: every password of its form is hidden. */
  readonly hides: boolean;
};

/** The same for a form that keeps whether it shows, since it has two passwords, or empties the field and hides what is typed next. */
export function ToggledPasswordField({ shown, onShown, hides, autoComplete, ...props }: ToggledPasswordFieldProps) {
  const { t } = useTexts();
  return (
    <TextField
      {...props}
      type={shown ? "text" : "password"}
      autoComplete={hides ? autoComplete : "off"}
      secret
      spellCheck={false}
      autoCapitalize="none"
      className="h-10 pe-10"
      after={
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="absolute top-1/2 right-1 -translate-y-1/2"
          aria-label={t("login.show-password")}
          aria-pressed={shown}
          onClick={() => {
            onShown(!shown);
          }}
        >
          {shown ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
        </Button>
      }
    />
  );
}

export type CodeFieldProps = Omit<TextFieldProps, "type" | "inputMode" | "after" | "autoComplete" | "className" | "maxLength" | "secret" | "spellCheck" | "autoCapitalize">;

/** A one-time code of six digits: one field, every other character dropped, a pasted code taken whole (rules.md, section 3). */
export function CodeField({ onChange, ...props }: CodeFieldProps) {
  return (
    <TextField
      {...props}
      autoComplete="one-time-code"
      inputMode="numeric"
      secret
      spellCheck={false}
      className="h-10 font-num tabular-nums tracking-wider"
      onChange={(value) => {
        onChange(value.replace(/\D/gu, "").slice(0, 6));
      }}
    />
  );
}

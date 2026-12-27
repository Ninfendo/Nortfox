// SPDX-License-Identifier: AGPL-3.0-only

// The controls of the theme switcher (issue #13, I33; plan 2.10; D13;
// docs/design/theming.md, The switcher), which the side panel "Utseende"
// and the page "Mitt utseende" both show. They stand in theming.md's order,
// each a radio group named by its heading, or by its group's heading and
// its own, such as "Meny Färg": one Tab stop, whose arrows move and choose.
// Every choice goes on the page at once and is saved by appearance.ts, which
// takes the settings that the choice changes and no other.
// A control shows the value in force. The saved one stays saved while a
// lock holds another in its place, and comes back when the lock goes: the
// engine's resolveAppearance says which locks hold, and their reasons are
// the catalogue's. A lock on the whole setting takes the choices away and
// shows the value with its reason (rules.md, section 4); a lock on some of
// the choices leaves them in place, not to be picked, with the reason under
// them. In System, which may be light or dark, an inverted menu can be
// picked, and the reason says what dark does while it is. A change that
// another tab saved may put a lock on the setting that has focus, or take
// away or bar the choice with focus: focus stays in the setting then, on its
// chosen value or on the box with the locked one.
// Each base colour offers its own grey as the theme colour and for the
// charts, so a change of the base takes a grey along. The swatches show the
// mode that the page shows: a hue as the theme data has it, and a chart's
// five shades as the look gives them, after the AA adjustment. Talformat stands
// last. Its examples are one made-up amount, drawn as every amount is, each
// in its own choice's form: the default's in the form that the browser gives
// now.
// What the server refuses of a value shows on that value's control.

import { APPEARANCE_SETTINGS, HUES, SHADCN_THEMES, resolveAppearance, type AppearanceSetting, type AppearanceValues, type BaseColour, type LockId, type ModeName, type ThemeColour } from "@nortfox/engine";
import type { TextKey } from "@nortfox/i18n";
import { Amount, cn, FieldDescription, FieldError, RadioGroup, RadioOption, RadioSwatch, RadioTile, useMediaQuery } from "@nortfox/ui";
import { Lock } from "lucide-react";
import { useId, useLayoutEffect, useRef, type ReactNode, type Ref } from "react";
import type { Appearance } from "../app/appearance.ts";
import { DARK_SCHEME } from "../app/look.ts";
import { NumberFormOf } from "../app/number-format.tsx";
import { useTexts } from "../app/texts.tsx";
import { fieldSaid, wordsOf } from "../shared/said.ts";
import { StyleShape } from "./style-shape.tsx";

/** What names a setting's radio group and says why it is as it is. */
interface Named {
  readonly labelledBy: string;
  readonly describedBy: string | undefined;
  readonly invalid: true | undefined;
}

type Level = 2 | 3 | 4;

function Heading({ level, id, children }: { readonly level: Level; readonly id: string; readonly children: string }) {
  const Tag = ({ 2: "h2", 3: "h3", 4: "h4" } as const)[level];
  return (
    <Tag id={id} className={cn("min-w-0 font-medium wrap-anywhere", level === 2 ? "text-base" : "text-sm")}>
      {children}
    </Tag>
  );
}

interface SettingProps {
  readonly heading: string;
  readonly level: Level;
  /** The id of the heading of the group that it stands in, such as Meny's: the setting's name starts with it. */
  readonly of?: string | undefined;
  /** The name of the choice, beside the heading, where the choices show none. */
  readonly chosen?: string | undefined;
  /** Why the setting, or some of its choices, are locked, or what else it does. */
  readonly note?: string | undefined;
  /** What the server refused of its value. */
  readonly error?: string | undefined;
  /** The value that a lock on the whole setting gives: it stands in the place of the choices, with the note. */
  readonly locked?: string | undefined;
  readonly children: (named: Named) => ReactNode;
}

/** A setting: its heading, its choices, and what is said of them. */
function Setting({ heading, level, of, chosen, note, error, locked, children }: SettingProps) {
  const id = useId();
  const headingId = `${id}-heading`;
  const noteId = `${id}-note`;
  const errorId = `${id}-error`;
  const labelledBy = of === undefined ? headingId : `${of} ${headingId}`;
  const describedBy = [note !== undefined && noteId, error !== undefined && errorId].filter((one) => one !== false).join(" ") || undefined;
  const root = useRef<HTMLDivElement>(null);
  const focused = useRef(false);
  // The browser gives focus to the body when the control that has it goes. One that a lock bars stays, and would keep
  // focus where its arrows may go nowhere.
  useLayoutEffect(() => {
    const now = document.activeElement;
    if (focused.current && (now === document.body || now?.matches("[role=radio][aria-disabled=true]") === true)) {
      root.current?.querySelector<HTMLElement>("[role=radio][aria-checked=true], [role=group]")?.focus();
    }
  });
  return (
    <div
      ref={root}
      className="flex min-w-0 flex-col gap-2"
      onFocus={() => {
        focused.current = true;
      }}
      onBlur={({ target }) => {
        // A window that loses focus keeps the control with focus as its own, for its return.
        focused.current = target === document.activeElement;
      }}
    >
      <div className="flex flex-wrap items-baseline gap-x-2">
        <Heading level={level} id={headingId}>
          {heading}
        </Heading>
        {chosen !== undefined && <span className="text-sm text-muted-foreground">{chosen}</span>}
      </div>
      {locked === undefined ? (
        children({ labelledBy, describedBy, invalid: error === undefined ? undefined : true })
      ) : (
        <div role="group" tabIndex={-1} aria-labelledby={labelledBy} aria-describedby={describedBy} className="rounded-md">
          <p className="flex min-h-8 items-center gap-2 rounded-md bg-muted px-3 py-1 text-sm wrap-anywhere">
            <Lock aria-hidden className="size-4 shrink-0" />
            {locked}
          </p>
        </div>
      )}
      {note !== undefined && <FieldDescription id={noteId}>{note}</FieldDescription>}
      {error !== undefined && <FieldError id={errorId}>{error}</FieldError>}
    </div>
  );
}

/** Settings under one heading, such as Meny's Färg and Accent. */
function Settings({ heading, level, children }: { readonly heading: string; readonly level: Level; readonly children: (of: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-4">
      <Heading level={level} id={id}>
        {heading}
      </Heading>
      {children(id)}
    </div>
  );
}

interface ChoicesProps<Value extends string> {
  readonly named: Named;
  readonly value: Value;
  readonly onChoose: (value: Value) => void;
  readonly className: string;
  readonly children: ReactNode;
}

/** A setting's radio group, named and described by what stands around it. */
function Choices<Value extends string>({ named, value, onChoose, className, children }: ChoicesProps<Value>) {
  return (
    <RadioGroup
      aria-labelledby={named.labelledBy}
      aria-describedby={named.describedBy}
      aria-invalid={named.invalid}
      value={value}
      onValueChange={(chosen) => {
        onChoose(chosen as Value);
      }}
      className={className}
    >
      {children}
    </RadioGroup>
  );
}

/** The columns of a setting's choices, as many as there is room for, each wide enough for its names, but never wider than the setting itself. */
const COLUMNS = {
  short: "grid-cols-[repeat(auto-fill,minmax(min(100%,6rem),1fr))]",
  middle: "grid-cols-[repeat(auto-fill,minmax(min(100%,8.5rem),1fr))]",
  long: "grid-cols-[repeat(auto-fill,minmax(min(100%,9.75rem),1fr))]",
} as const;

interface OptionsProps<Value extends string> {
  readonly named: Named;
  readonly ids: readonly Value[];
  readonly value: Value;
  readonly name: (id: Value) => string;
  readonly onChoose: (id: Value) => void;
  readonly columns: keyof typeof COLUMNS;
  /** Whether a lock keeps this choice from being picked. */
  readonly barred?: (id: Value) => boolean;
}

/** A setting's choices as radios, each with its name beside it. */
function Options<Value extends string>({ named, ids, value, name, onChoose, columns, barred = () => false }: OptionsProps<Value>) {
  return (
    <Choices named={named} value={value} onChoose={onChoose} className={cn("grid gap-x-2 gap-y-1", COLUMNS[columns])}>
      {ids.map((id) => (
        <RadioOption key={id} value={id} disabled={barred(id)}>
          {name(id)}
        </RadioOption>
      ))}
    </Choices>
  );
}

/** A setting's choices as swatches, each with the shades that `colours` gives. */
function Swatches<Colour extends ThemeColour>({ named, ids, value, name, onChoose, colours }: { readonly named: Named; readonly ids: readonly Colour[]; readonly value: Colour; readonly name: (id: Colour) => string; readonly onChoose: (id: Colour) => void; readonly colours: (id: Colour) => readonly string[] }) {
  return (
    <Choices named={named} value={value} onChoose={onChoose} className="flex flex-wrap gap-1">
      {ids.map((id) => (
        <RadioSwatch key={id} value={id} name={name(id)} colours={colours(id)} />
      ))}
    </Choices>
  );
}

function isHue(colour: ThemeColour): colour is Exclude<ThemeColour, BaseColour> {
  return (HUES as readonly string[]).includes(colour);
}

/** The colour that a swatch shows: a hue's own, and a grey's middle shade, since the greys' own primary is near black in each. */
function swatchOf(colour: ThemeColour, mode: ModeName): readonly string[] {
  return [isHue(colour) ? SHADCN_THEMES[colour][mode].primary : SHADCN_THEMES[colour][mode]["muted-foreground"]];
}

/** The tokens of a chart's five shades. */
const CHART_TOKENS = ["chart-1", "chart-2", "chart-3", "chart-4", "chart-5"] as const;

/** The five shades that a chart has with these values and the chart colour `chart`: the look's, after the AA adjustment. */
function chartOf(values: AppearanceValues, chart: ThemeColour, mode: ModeName): readonly string[] {
  const { tokens } = resolveAppearance({ ...values, chart })[mode];
  return CHART_TOKENS.map((token) => String(tokens[token]));
}

/**
 * Talformat's example, in the form of the choice that it stands at. It can be
 * marked and copied, as every amount can: it lies over the radio's hit area,
 * so a drag may start at its first character. The label around it is
 * selectable too, since the browser then takes a drag over its text as no
 * click on it, and the form is not chosen.
 */
function Example({ of }: { readonly of: AppearanceValues["numberFormat"] }) {
  return (
    <NumberFormOf setting={of}>
      <Amount minor={-123450n} currency="SEK" allSek className="relative z-10" />
    </NumberFormOf>
  );
}

export interface AppearanceControlsProps {
  readonly appearance: Appearance;
  readonly values: AppearanceValues;
  /** The level of a setting's heading: 2 under a page's title, 3 under the panel's. */
  readonly level: 2 | 3;
  readonly ref: Ref<HTMLDivElement>;
}

export function AppearanceControls({ appearance, values, level, ref }: AppearanceControlsProps) {
  const texts = useTexts();
  const { t } = texts;
  const dark = useMediaQuery(DARK_SCHEME);
  const resolved = resolveAppearance(values);
  const mode: ModeName = values.mode === "system" ? (dark ? "dark" : "light") : values.mode;
  const under = level === 2 ? 3 : 4;
  /** A name or a reason that the catalogue holds by an id of the engine's. */
  const word = (key: string) => texts.text({ key: `appearance.${key}` as TextKey });
  const lock = (ids: readonly LockId[]) => {
    const held = resolved.locks.find((id) => ids.includes(id));
    return held === undefined ? undefined : word(`lock.${held}`);
  };
  const change = (changed: Partial<AppearanceValues>) => {
    appearance.change(changed, values);
  };
  /** What the server refused of a setting's value, in the person's language. */
  const errorOf = (setting: AppearanceSetting) => {
    const problem = appearance.problems.find(({ pointer }) => pointer === `/${setting}`);
    return problem === undefined ? undefined : wordsOf(fieldSaid(problem), texts);
  };
  const colour = (id: ThemeColour) => word(`colour.${id}`);
  const swatch = (id: ThemeColour) => swatchOf(id, mode);
  const colours: readonly ThemeColour[] = [values.base, ...HUES];
  const isInverted = (menu: AppearanceValues["menu"]) => menu.startsWith("inverted");
  const square = lock(["lyra-square-corners", "sera-square-corners"]);
  const accentLock = lock(["translucent-menu-accent"]);
  const bodyName = word(`font.${values.body}`);
  return (
    <div ref={ref} className="flex flex-col gap-6">
      <Setting heading={t("appearance.setting.mode")} level={level} error={errorOf("mode")}>
        {(named) => <Options named={named} ids={APPEARANCE_SETTINGS.mode} value={values.mode} name={(id) => word(`mode.${id}`)} onChoose={(id) => { change({ mode: id }); }} columns="short" />}
      </Setting>
      <Setting heading={t("appearance.setting.style")} level={level} error={errorOf("style")}>
        {(named) => (
          <Choices named={named} value={values.style} onChoose={(style) => { change({ style }); }} className="grid grid-cols-[repeat(auto-fit,minmax(max(5rem,20%),1fr))] gap-2 max-[768px]:grid-cols-2">
            {APPEARANCE_SETTINGS.style.map((style) => (
              <RadioTile key={style} value={style} picture={<StyleShape of={style} />}>
                {word(`style.${style}`)}
              </RadioTile>
            ))}
          </Choices>
        )}
      </Setting>
      <Setting heading={t("appearance.setting.base")} chosen={colour(values.base)} level={level} error={errorOf("base")}>
        {(named) => (
          <Swatches
            named={named}
            ids={APPEARANCE_SETTINGS.base}
            value={values.base}
            name={colour}
            onChoose={(base) => {
              // A grey goes along with the base. A hue stays, so it is no part of the change.
              change({ base, ...(!isHue(values.accent) && { accent: base }), ...(!isHue(values.chart) && { chart: base }) });
            }}
            colours={swatch}
          />
        )}
      </Setting>
      <Setting heading={t("appearance.setting.accent")} chosen={colour(resolved.accent)} level={level} error={errorOf("accent")}>
        {(named) => <Swatches named={named} ids={colours} value={resolved.accent} name={colour} onChoose={(accent) => { change({ accent }); }} colours={swatch} />}
      </Setting>
      <Setting heading={t("appearance.setting.chart")} chosen={colour(resolved.chart)} level={level} error={errorOf("chart")}>
        {(named) => (
          <Swatches
            named={named}
            ids={colours}
            value={resolved.chart}
            name={colour}
            onChoose={(chart) => { change({ chart }); }}
            colours={(id) => chartOf(values, id, mode)}
          />
        )}
      </Setting>
      <Setting
        heading={t("appearance.setting.radius")}
        level={level}
        locked={square === undefined ? undefined : t("appearance.square-corners")}
        note={square ?? (values.style === "rhea" ? t("appearance.lock.rhea-large-radius") : undefined)}
        error={errorOf("radius")}
      >
        {(named) => (
          <Options
            named={named}
            ids={APPEARANCE_SETTINGS.radius}
            value={resolved.radius}
            name={(id) => word(`radius.${id}`)}
            onChoose={(radius) => { change({ radius }); }}
            columns="short"
            barred={(id) => id === "large" && values.style === "rhea"}
          />
        )}
      </Setting>
      <Settings heading={t("appearance.setting.tables")} level={level}>
        {(of) => (
          <>
            <Setting heading={t("appearance.setting.density")} of={of} level={under} error={errorOf("density")}>
              {(named) => <Options named={named} ids={APPEARANCE_SETTINGS.density} value={values.density} name={(id) => word(`density.${id}`)} onChoose={(density) => { change({ density }); }} columns="short" />}
            </Setting>
            <Setting heading={t("appearance.setting.row-tint")} of={of} level={under} error={errorOf("rowTint")}>
              {(named) => <Options named={named} ids={APPEARANCE_SETTINGS.rowTint} value={values.rowTint} name={(id) => word(`row-tint.${id}`)} onChoose={(rowTint) => { change({ rowTint }); }} columns="short" />}
            </Setting>
          </>
        )}
      </Settings>
      <Settings heading={t("appearance.setting.menu")} level={level}>
        {(of) => (
          <>
            <Setting
              heading={t("appearance.setting.menu-colour")}
              of={of}
              level={under}
              note={values.mode === "dark" ? t("appearance.lock.dark-inverted-menu") : lock(["dark-inverted-menu"])}
              error={errorOf("menu")}
            >
              {(named) => (
                <Options
                  named={named}
                  ids={APPEARANCE_SETTINGS.menu}
                  value={values.mode === "dark" ? resolved.dark.menu : values.menu}
                  name={(id) => word(`menu.${id}`)}
                  onChoose={(menu) => { change({ menu }); }}
                  columns="middle"
                  barred={(id) => values.mode === "dark" && isInverted(id)}
                />
              )}
            </Setting>
            <Setting
              heading={t("appearance.setting.menu-accent")}
              of={of}
              level={under}
              locked={accentLock === undefined ? undefined : t("appearance.menu-accent.subtle")}
              note={accentLock}
              error={errorOf("menuAccent")}
            >
              {(named) => <Options named={named} ids={APPEARANCE_SETTINGS.menuAccent} value={values.menuAccent} name={(id) => word(`menu-accent.${id}`)} onChoose={(menuAccent) => { change({ menuAccent }); }} columns="middle" />}
            </Setting>
          </>
        )}
      </Settings>
      <Settings heading={t("appearance.setting.fonts")} level={level}>
        {(of) => (
          <>
            <Setting
              heading={t("appearance.setting.body")}
              of={of}
              level={under}
              note={resolved.locks.includes("numbers-in-inter") ? t("appearance.numbers-in-inter", { font: bodyName }) : undefined}
              error={errorOf("body")}
            >
              {(named) => <Options named={named} ids={APPEARANCE_SETTINGS.body} value={values.body} name={(id) => word(`font.${id}`)} onChoose={(body) => { change({ body }); }} columns="long" />}
            </Setting>
            <Setting heading={t("appearance.setting.heading")} of={of} level={under} error={errorOf("heading")}>
              {(named) => (
                <Options
                  named={named}
                  ids={APPEARANCE_SETTINGS.heading}
                  value={values.heading}
                  name={(id) => word(id === "inherit" ? "heading.inherit" : `font.${id}`)}
                  onChoose={(heading) => { change({ heading }); }}
                  columns="long"
                />
              )}
            </Setting>
          </>
        )}
      </Settings>
      <Setting heading={t("appearance.setting.number-format")} level={level} note={t("appearance.number-format.note")} error={errorOf("numberFormat")}>
        {(named) => (
          <Choices named={named} value={values.numberFormat} onChoose={(numberFormat) => { change({ numberFormat }); }} className="grid gap-y-1">
            {APPEARANCE_SETTINGS.numberFormat.map((id) => (
              <RadioOption key={id} value={id} className="select-text">
                {id === "browser" && <>{t("appearance.number-format.browser")} </>}
                <Example of={id} />
              </RadioOption>
            ))}
          </Choices>
        )}
      </Setting>
    </div>
  );
}

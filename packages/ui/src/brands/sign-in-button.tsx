// SPDX-License-Identifier: AGPL-3.0-only

// A sign-in button (docs/design/screens/login.md, section 2; plan D51). A
// brand's button, BankID's, Google's, Microsoft's or Apple's, follows its
// brand's rules when the install serves the brand's logo file: the logo, the
// brand's title and its fixed colours, white in light and dark mode, which
// no style, theme or mode changes and the AA adjustment never touches.
// Without the file it is NortFox's own button with the brand's title, as is
// the button of a provider of the install's own. Every sign-in button is 40
// px tall and fills the column, so none is smaller than another, with its
// logo or icon 12 px from the left edge and its title in the middle. A title
// that is wider than its button breaks onto more lines, clear of the logo or
// the icon, and the button grows with it: the name of the install's own
// provider, of up to 100 characters, and a brand's title when the person has
// set a large text in the browser. The room that the logo has at the left is
// free at the right too, which keeps the title in the middle; a title that
// does not fit takes that room first, so a brand's name does not break. The
// caller passes the title, in the screen's language.

import { KeyRound } from "lucide-react";
import { cn } from "../cn.ts";
import { Button, type ButtonProps } from "../components/button.tsx";
import { BrandLogo, type Brand } from "./logo.tsx";

/** Each brand's fixed colours: the fill, the border and the title. Apple's border goes in dark mode. */
const BRAND_COLOURS: Readonly<Record<Brand, string>> = {
  bankid: "bg-white text-[#1F1F1F] border-[#747775] hover:bg-white hover:text-[#1F1F1F] dark:bg-white dark:hover:bg-white dark:border-[#747775]",
  google: "bg-white text-[#1F1F1F] border-[#747775] hover:bg-white hover:text-[#1F1F1F] dark:bg-white dark:hover:bg-white dark:border-[#747775]",
  microsoft: "bg-white text-[#5E5E5E] border-[#8C8C8C] hover:bg-white hover:text-[#5E5E5E] dark:bg-white dark:hover:bg-white dark:border-[#8C8C8C]",
  apple: "bg-white text-black border-black hover:bg-white hover:text-black dark:bg-white dark:hover:bg-white dark:border-transparent",
};

export type SignInButtonProps = Omit<ButtonProps, "children" | "variant" | "size"> & {
  /** The brand whose rules the button follows; none for a provider of the install's own. */
  readonly brand?: Brand | undefined;
  /** Whether the install serves the brand's logo file. Without it, the brand's button is NortFox's own. */
  readonly logo?: boolean | undefined;
  /** The button's title, such as "Logga in med Google". */
  readonly label: string;
};

export function SignInButton({ brand, logo = false, label, className, ...props }: SignInButtonProps) {
  // The brand whose own button this is: only with the brand's logo file.
  const branded = logo ? brand : undefined;
  return (
    <Button
      type="button"
      variant="outline"
      data-sign-in={brand ?? "provider"}
      className={cn(
        "relative h-auto min-h-10 w-full gap-0 py-2 pr-3 pl-10 text-sm font-medium whitespace-normal after:w-7 after:content-['']",
        branded !== undefined && BRAND_COLOURS[branded],
        className,
      )}
      {...props}
    >
      <span className="absolute left-3 flex items-center">{branded === undefined ? <KeyRound aria-hidden className="size-5" /> : <BrandLogo brand={branded} />}</span>
      <span className="max-w-full shrink-0 text-center break-words">{label}</span>
    </Button>
  );
}

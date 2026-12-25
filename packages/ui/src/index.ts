// SPDX-License-Identifier: AGPL-3.0-only

// The components of NortFox's screens, on Base UI, adapted from shadcn/ui
// (packages/ui/vendor/shadcn/SOURCE.md), and the theme runtime. Each
// component is presentational: the web app passes the data and the texts in
// (docs/plan.md, section 3; plan 2.2).

export { Amount, NumberFormProvider, useNumberForm, type AmountProps } from "./amount.tsx";
export { AmountField, type AmountFieldError, type AmountFieldProps } from "./amount-field.tsx";
export { BRANDS, BrandLogo, type Brand } from "./brands/logo.tsx";
export { SignInButton, type SignInButtonProps } from "./brands/sign-in-button.tsx";
export { cn, type WithClassName } from "./cn.ts";
export { Button, buttonVariants, type ButtonProps } from "./components/button.tsx";
export { Checkbox, RadioGroup, RadioGroupItem, RadioOption, RadioSwatch, RadioTile, Switch } from "./components/choice.tsx";
export {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxGroup,
  ComboboxInput,
  ComboboxItem,
  ComboboxLabel,
  ComboboxList,
  ComboboxSeparator,
} from "./components/combobox.tsx";
export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  type SheetSide,
} from "./components/dialog.tsx";
export { Alert, AlertAction, AlertDescription, AlertTitle, Badge, badgeVariants, ScrollArea, ScrollBar, Separator, Skeleton } from "./components/display.tsx";
export { Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet, Input, Label } from "./components/field.tsx";
export { Initials, initialsOf } from "./components/initials.tsx";
export { Menu, MenuContent, MenuGroup, MenuItem, MenuLabel, MenuRadioGroup, MenuRadioItem, MenuReason, MenuSeparator, MenuShortcut, MenuTrigger } from "./components/menu.tsx";
export {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./components/popover.tsx";
export { UiProvider } from "./components/provider.tsx";
export { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, type SelectContentProps, type SelectItemProps, type SelectProps } from "./components/select.tsx";
export {
  NARROW_SCREEN,
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useMediaQuery,
  useSidebar,
  type SidebarProps,
  type SidebarProviderProps,
} from "./components/sidebar.tsx";
export { Spinner, type SpinnerProps } from "./components/spinner.tsx";
export { FONTS, fontStack, type Font, type FontId } from "./fonts/fonts.ts";
export { applyLook, STYLE_FILES, type Look, type LookFonts, type StyleName, type Token } from "./theme/apply.ts";

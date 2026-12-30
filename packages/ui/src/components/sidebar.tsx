// SPDX-License-Identifier: AGPL-3.0-only
// Adapted from shadcn/ui's Base UI sidebar (MIT), apps/v4/registry/bases/base/ui/sidebar.tsx and hooks/use-mobile.ts (packages/ui/vendor/shadcn/SOURCE.md).

import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { cva, type VariantProps } from "class-variance-authority";
import { PanelLeftIcon } from "lucide-react";
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentProps, type CSSProperties, type RefObject } from "react";
import { cn } from "../cn.ts";
import { Button, type ButtonProps } from "./button.tsx";
import { Dialog, SheetContent, SheetTitle } from "./dialog.tsx";

/** The sidebar's widths (docs/design/app-shell.md): 256 px open, 56 px collapsed to its icons. */
const SIDEBAR_WIDTH = "16rem";
const SIDEBAR_WIDTH_ICON = "3.5rem";

/**
 * Under 768 px the sidebar is a sheet over the page (docs/design/app-shell.md,
 * The frame at phone width; plan 2.15, D54). The query alone decides: the
 * wide sidebar shows with no breakpoint of Tailwind's, whose md is 48rem
 * and so moves with the browser's default font size, to 960 px at 20 px.
 * The frame may give another.
 */
export const NARROW_SCREEN = "(max-width: 767.98px)";

interface SidebarState {
  readonly state: "expanded" | "collapsed";
  readonly open: boolean;
  readonly setOpen: (open: boolean) => void;
  readonly openNarrow: boolean;
  readonly setOpenNarrow: (open: boolean) => void;
  readonly narrow: boolean;
  readonly toggleSidebar: () => void;
  /** The toggle that the person used last, where focus goes back when the sheet closes. */
  readonly opener: RefObject<HTMLElement | null>;
}

const SidebarContext = createContext<SidebarState | null>(null);

/** The sidebar's state, inside a SidebarProvider. */
export function useSidebar(): SidebarState {
  const context = use(SidebarContext);
  if (context === null) {
    throw new Error("useSidebar must be used within a SidebarProvider.");
  }
  return context;
}

/** Whether a media query holds now, and again on each change. */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = matchMedia(query);
      list.addEventListener("change", onChange);
      return () => {
        list.removeEventListener("change", onChange);
      };
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => matchMedia(query).matches);
}

export type SidebarProviderProps = ComponentProps<"div"> & {
  readonly defaultOpen?: boolean | undefined;
  readonly open?: boolean | undefined;
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
  /** The media query under which the sidebar is a sheet. */
  readonly narrowQuery?: string | undefined;
};

/**
 * Holds whether the sidebar is open. shadcn's sidebar also kept that in a
 * cookie and toggled it with Ctrl+B; NortFox's keeps it in memory only and
 * adds no key of its own, since a route lists the keys it serves (D29). A
 * sheet that is open when the screen widens closes, so it opens on a
 * narrow screen only from its toggle, never by itself when the screen
 * narrows again (app-shell.md). It keeps the toggle that the person used
 * last, for the sheet to give focus back to.
 */
export function SidebarProvider({
  defaultOpen = true,
  open: openProp,
  onOpenChange,
  narrowQuery = NARROW_SCREEN,
  className,
  style,
  children,
  ...props
}: SidebarProviderProps) {
  const narrow = useMediaQuery(narrowQuery);
  const [openNarrow, setOpenNarrow] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!narrow) {
      setOpenNarrow(false);
    }
  }, [narrow]);
  const [ownOpen, setOwnOpen] = useState(defaultOpen);
  const open = openProp ?? ownOpen;
  const setOpen = useCallback(
    (value: boolean) => {
      setOwnOpen(value);
      onOpenChange?.(value);
    },
    [onOpenChange],
  );
  const toggleSidebar = useCallback(() => {
    if (narrow) {
      setOpenNarrow((shown) => !shown);
    } else {
      setOpen(!open);
    }
  }, [narrow, open, setOpen]);
  const state = open ? "expanded" : "collapsed";
  const value = useMemo<SidebarState>(
    () => ({ state, open, setOpen, openNarrow, setOpenNarrow, narrow, toggleSidebar, opener }),
    [state, open, setOpen, openNarrow, narrow, toggleSidebar],
  );
  const widths = { "--sidebar-width": SIDEBAR_WIDTH, "--sidebar-width-icon": SIDEBAR_WIDTH_ICON, ...style } as CSSProperties;
  return (
    <SidebarContext value={value}>
      <div
        data-slot="sidebar-wrapper"
        {...props}
        style={widths}
        className={cn("group/sidebar-wrapper flex min-h-svh w-full has-data-[variant=inset]:bg-sidebar", className)}
      >
        {children}
      </div>
    </SidebarContext>
  );
}

export type SidebarProps = ComponentProps<"div"> & {
  readonly side?: "left" | "right" | undefined;
  readonly collapsible?: "offcanvas" | "icon" | "none" | undefined;
  /**
   * The sidebar's name, which a screen reader reads for the sheet on a
   * narrow screen. On a wide screen the sidebar is a box without a role,
   * which ARIA lets no name stand on; the menu inside it, such as the
   * frame's <nav>, has its own.
   */
  readonly label: string;
};

/**
 * The sidebar. On a narrow screen it is a sheet, min(288px, 85%) wide
 * (app-shell.md), which a style's own width for a sheet does not change.
 * On a wide one it shows beside the content, whatever the font size.
 * When the sheet closes, focus goes back to the toggle that opened it
 * (app-shell.md): the sheet names it, since Safari, and Firefox on macOS,
 * give a button no focus when it is clicked or tapped, so the focus before
 * the sheet opened may be nowhere. Focus that left the sheet as it closed,
 * such as for a field of the page that the person chose, stays there.
 */
export function Sidebar({ side = "left", collapsible = "icon", label, className, children, ...props }: SidebarProps) {
  const { narrow, state, openNarrow, setOpenNarrow, opener } = useSidebar();
  if (collapsible === "none") {
    return (
      <div data-slot="sidebar" {...props} className={cn("flex h-full w-(--sidebar-width) flex-col bg-sidebar text-sidebar-foreground", className)}>
        {children}
      </div>
    );
  }
  if (narrow) {
    return (
      <Dialog open={openNarrow} onOpenChange={setOpenNarrow}>
        <SheetContent
          data-sidebar="sidebar"
          data-slot="sidebar"
          data-mobile="true"
          {...props}
          side={side}
          showCloseButton={false}
          finalFocus={() => {
            const focused = document.activeElement;
            const left = focused !== document.body && focused?.closest("[data-slot=sidebar]") === null;
            return left ? false : opener.current;
          }}
          className={cn("w-[min(288px,85%)] bg-sidebar p-0 text-sidebar-foreground", className)}
        >
          <SheetTitle className="sr-only">{label}</SheetTitle>
          <div className="flex h-full w-full flex-col">{children}</div>
        </SheetContent>
      </Dialog>
    );
  }
  return (
    <div
      className="group peer block text-sidebar-foreground"
      data-state={state}
      data-collapsible={state === "collapsed" ? collapsible : ""}
      data-variant="sidebar"
      data-side={side}
      data-slot="sidebar"
    >
      <div
        data-slot="sidebar-gap"
        className="cn-sidebar-gap relative w-(--sidebar-width) bg-transparent group-data-[collapsible=icon]:w-(--sidebar-width-icon) group-data-[collapsible=offcanvas]:w-0 group-data-[side=right]:rotate-180"
      />
      <div
        data-slot="sidebar-container"
        data-side={side}
        {...props}
        className={cn(
          "fixed inset-y-0 z-10 flex h-svh w-(--sidebar-width) transition-[left,right,width] duration-200 ease-linear group-data-[collapsible=icon]:w-(--sidebar-width-icon) group-data-[side=left]:border-r group-data-[side=right]:border-l data-[side=left]:left-0 data-[side=left]:group-data-[collapsible=offcanvas]:left-[calc(var(--sidebar-width)*-1)] data-[side=right]:right-0 data-[side=right]:group-data-[collapsible=offcanvas]:right-[calc(var(--sidebar-width)*-1)]",
          className,
        )}
      >
        <div data-sidebar="sidebar" data-slot="sidebar-inner" className="cn-sidebar-inner flex size-full flex-col">
          {children}
        </div>
      </div>
    </div>
  );
}

/** The button that opens and closes the sidebar. Its name, "Meny" on a wide screen and "Öppna menyn" on a narrow one on NortFox's screens, comes from the caller. */
export function SidebarTrigger({ className, onClick, label, ...props }: Omit<ButtonProps, "aria-label" | "children"> & { readonly label: string }) {
  const { toggleSidebar, open, openNarrow, narrow, opener } = useSidebar();
  return (
    <Button
      data-sidebar="trigger"
      data-slot="sidebar-trigger"
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      aria-expanded={narrow ? openNarrow : open}
      {...props}
      className={cn("cn-sidebar-trigger", className)}
      onClick={(event) => {
        onClick?.(event);
        opener.current = event.currentTarget;
        toggleSidebar();
      }}
    >
      <PanelLeftIcon aria-hidden className="cn-rtl-flip" />
    </Button>
  );
}

export function SidebarInset({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="sidebar-inset" {...props} className={cn("cn-sidebar-inset relative flex w-full flex-1 flex-col", className)} />;
}

export function SidebarHeader({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="sidebar-header" data-sidebar="header" {...props} className={cn("cn-sidebar-header flex flex-col", className)} />;
}

export function SidebarFooter({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="sidebar-footer" data-sidebar="footer" {...props} className={cn("cn-sidebar-footer flex flex-col", className)} />;
}

export function SidebarContent({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-content"
      data-sidebar="content"
      {...props}
      className={cn("cn-sidebar-content flex min-h-0 flex-1 flex-col overflow-auto group-data-[collapsible=icon]:overflow-hidden", className)}
    />
  );
}

export function SidebarGroup({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="sidebar-group" data-sidebar="group" {...props} className={cn("cn-sidebar-group relative flex w-full min-w-0 flex-col", className)} />;
}

/**
 * A group's label. When the sidebar is collapsed to its icons, the style
 * hides it and moves it up over the entry above it, so it then takes no
 * pointer: that entry keeps its hover and its clicks.
 */
export function SidebarGroupLabel({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="sidebar-group-label"
      data-sidebar="group-label"
      {...props}
      className={cn("cn-sidebar-group-label flex shrink-0 items-center outline-none group-data-[collapsible=icon]:pointer-events-none [&>svg]:shrink-0", className)}
    />
  );
}

export function SidebarMenu({ className, ...props }: ComponentProps<"ul">) {
  return <ul data-slot="sidebar-menu" data-sidebar="menu" {...props} className={cn("cn-sidebar-menu flex w-full min-w-0 flex-col", className)} />;
}

export function SidebarMenuItem({ className, ...props }: ComponentProps<"li">) {
  return <li data-slot="sidebar-menu-item" data-sidebar="menu-item" {...props} className={cn("group/menu-item relative", className)} />;
}

/** The focus ring is every control's (theme.css), and not the one that the styles draw here as a shadow. It stands over the next entry, whose fill would else cover its lower side. */
const sidebarMenuButtonVariants = cva(
  "cn-sidebar-menu-button peer/menu-button group/menu-button relative flex w-full items-center overflow-hidden focus-visible:z-10 focus-visible:ring-0 disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 [&>span:last-child]:truncate",
  {
    variants: {
      size: {
        default: "cn-sidebar-menu-button-size-default",
        sm: "cn-sidebar-menu-button-size-sm",
        lg: "cn-sidebar-menu-button-size-lg",
      },
    },
    defaultVariants: {
      size: "default",
    },
  },
);

/**
 * An entry of the menu: a button, or the link that `render` gives. The
 * current entry has isActive, which gives it the menu accent's colours; the
 * caller gives its link aria-current="page".
 */
export function SidebarMenuButton({
  render,
  isActive = false,
  size = "default",
  className,
  ...props
}: useRender.ComponentProps<"button"> & ComponentProps<"button"> & { readonly isActive?: boolean | undefined } & VariantProps<typeof sidebarMenuButtonVariants>) {
  return useRender({
    defaultTagName: "button",
    props: mergeProps<"button">({ className: cn(sidebarMenuButtonVariants({ size }), className) }, props),
    render,
    state: { slot: "sidebar-menu-button", sidebar: "menu-button", size, active: isActive },
  });
}

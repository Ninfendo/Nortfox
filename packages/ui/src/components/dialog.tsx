// SPDX-License-Identifier: AGPL-3.0-only
// Adapted from shadcn/ui's Base UI dialog and sheet (MIT), apps/v4/registry/bases/base/ui/{dialog,sheet}.tsx (packages/ui/vendor/shadcn/SOURCE.md).

import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { XIcon } from "lucide-react";
import { createContext, use, useCallback, type ComponentProps } from "react";
import { cn, type WithClassName } from "../cn.ts";
import { Button } from "./button.tsx";

/** Whether the dialog around a content is modal, as Base UI's modal prop says. */
const ModalContext = createContext<DialogPrimitive.Root.Props["modal"]>(true);

/**
 * A dialog: Esc closes it, and focus goes back to the control that opened
 * it. A sheet is a dialog at one side of the screen, such as the side panel
 * and the narrow sidebar. A modal one dims the page behind it with a
 * backdrop; with modal={false} there is no backdrop, and the page behind it
 * stays in use: Tab goes on from the sheet's last control to the page.
 */
export function Dialog(props: DialogPrimitive.Root.Props) {
  return (
    <ModalContext value={props.modal ?? true}>
      <DialogPrimitive.Root {...props} />
    </ModalContext>
  );
}

/** The backdrop over the page, under a modal dialog only: Base UI's own renders whatever the dialog's modal prop says. */
function Backdrop({ slot, className }: { readonly slot: string; readonly className: string }) {
  return use(ModalContext) === true ? <DialogPrimitive.Backdrop data-slot={slot} className={className} /> : null;
}

export function DialogTrigger(props: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

export function DialogClose(props: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

/** The close button in a dialog's corner. Its name, which a screen reader reads, comes from the caller. */
function CloseButton({ label, className }: { readonly label: string; readonly className: string }) {
  return (
    <DialogPrimitive.Close data-slot="dialog-close" render={<Button variant="ghost" size="icon-sm" className={className} aria-label={label} />}>
      <XIcon aria-hidden />
    </DialogPrimitive.Close>
  );
}

type CloseProps =
  | { readonly closeLabel: string; readonly showCloseButton?: true | undefined }
  | { readonly closeLabel?: undefined; readonly showCloseButton: false };

/**
 * A dialog's box, in the middle of the window. Its margins put it there, as
 * the browser's own put a <dialog>, and no translate, which would leave an odd
 * height on half a pixel and smear each line in it over two. In a low window,
 * or a large zoom, it is as high as the window allows, and scrolls. With keepMounted
 * what it holds stays in the document, hidden, while the dialog is closed.
 */
export function DialogContent({
  className,
  children,
  closeLabel,
  showCloseButton,
  keepMounted,
  ...props
}: WithClassName<DialogPrimitive.Popup.Props> & CloseProps & Pick<DialogPrimitive.Portal.Props, "keepMounted">) {
  return (
    <DialogPrimitive.Portal keepMounted={keepMounted}>
      <Backdrop slot="dialog-overlay" className="cn-dialog-overlay fixed inset-0 isolate z-50" />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        {...props}
        className={cn("cn-dialog-content fixed inset-0 z-50 m-auto h-fit max-h-[calc(100svh-2rem)] w-full overflow-y-auto outline-none", className)}
      >
        {children}
        {showCloseButton !== false && <CloseButton label={closeLabel} className="cn-dialog-close" />}
      </DialogPrimitive.Popup>
    </DialogPrimitive.Portal>
  );
}

export function DialogHeader({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="dialog-header" {...props} className={cn("cn-dialog-header flex flex-col", className)} />;
}

export function DialogFooter({ className, ...props }: ComponentProps<"div">) {
  return (
    <div data-slot="dialog-footer" {...props} className={cn("cn-dialog-footer flex flex-col-reverse gap-2 sm:flex-row sm:justify-end", className)} />
  );
}

export function DialogTitle({ className, ...props }: WithClassName<DialogPrimitive.Title.Props>) {
  return <DialogPrimitive.Title data-slot="dialog-title" {...props} className={cn("cn-dialog-title", className)} />;
}

export function DialogDescription({ className, ...props }: WithClassName<DialogPrimitive.Description.Props>) {
  return <DialogPrimitive.Description data-slot="dialog-description" {...props} className={cn("cn-dialog-description", className)} />;
}

export type SheetSide = "top" | "right" | "bottom" | "left";

/**
 * The ref of a sheet's popup, which lets Tab go on past the last control of a
 * sheet that is not modal. Base UI puts a focus guard after the popup, an
 * element of 1 px that shows no focus. It gives focus on to what follows the
 * sheet's trigger, and keeps it for a sheet that has none, such as one that a
 * menu opens. So the guard is no Tab stop there, and Tab goes on in the
 * page's own order. A modal sheet needs it: its guards keep Tab inside. The
 * guard before the popup stays: it takes Shift+Tab out to the page.
 */
function useGuardAfter(): (popup: HTMLElement | null) => void {
  const tabIndex = use(ModalContext) === false ? "-1" : "0";
  return useCallback(
    (popup) => {
      popup?.nextElementSibling?.setAttribute("tabindex", tabIndex);
    },
    [tabIndex],
  );
}

export function SheetContent({
  className,
  children,
  side = "right",
  closeLabel,
  showCloseButton,
  ...props
}: WithClassName<Omit<DialogPrimitive.Popup.Props, "ref">> & CloseProps & { readonly side?: SheetSide | undefined }) {
  const guardAfter = useGuardAfter();
  return (
    <DialogPrimitive.Portal>
      <Backdrop
        slot="sheet-overlay"
        className="cn-sheet-overlay fixed inset-0 z-50 transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0"
      />
      <DialogPrimitive.Popup
        data-slot="sheet-content"
        data-side={side}
        {...props}
        ref={guardAfter}
        className={cn(
          "cn-sheet-content data-ending-style:opacity-0 data-starting-style:opacity-0 data-[side=bottom]:data-ending-style:translate-y-[2.5rem] data-[side=bottom]:data-starting-style:translate-y-[2.5rem] data-[side=left]:data-ending-style:translate-x-[-2.5rem] data-[side=left]:data-starting-style:translate-x-[-2.5rem] data-[side=right]:data-ending-style:translate-x-[2.5rem] data-[side=right]:data-starting-style:translate-x-[2.5rem] data-[side=top]:data-ending-style:translate-y-[-2.5rem] data-[side=top]:data-starting-style:translate-y-[-2.5rem]",
          className,
        )}
      >
        {children}
        {showCloseButton !== false && <CloseButton label={closeLabel} className="cn-sheet-close" />}
      </DialogPrimitive.Popup>
    </DialogPrimitive.Portal>
  );
}

export function SheetHeader({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="sheet-header" {...props} className={cn("cn-sheet-header flex flex-col", className)} />;
}

export function SheetFooter({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="sheet-footer" {...props} className={cn("cn-sheet-footer mt-auto flex flex-col", className)} />;
}

export function SheetTitle({ className, ...props }: WithClassName<DialogPrimitive.Title.Props>) {
  return <DialogPrimitive.Title data-slot="sheet-title" {...props} className={cn("cn-sheet-title", className)} />;
}

export function SheetDescription({ className, ...props }: WithClassName<DialogPrimitive.Description.Props>) {
  return <DialogPrimitive.Description data-slot="sheet-description" {...props} className={cn("cn-sheet-description", className)} />;
}

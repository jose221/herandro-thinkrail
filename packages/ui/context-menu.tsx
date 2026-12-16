import * as ContextMenuPrimitive from "@radix-ui/react-context-menu";
import { RiArrowRightSLine as ChevronRight } from "@remixicon/react";
import type * as React from "react";
import { menuContentClass, menuItemClass, menuSeparatorClass } from "./menu-styles";
import { cn } from "./utils";

const ContextMenu = ContextMenuPrimitive.Root;
const ContextMenuTrigger = ContextMenuPrimitive.Trigger;
const ContextMenuSub = ContextMenuPrimitive.Sub;

function ContextMenuContent({
	className,
	...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Content>) {
	return (
		<ContextMenuPrimitive.Portal>
			<ContextMenuPrimitive.Content
				className={cn(
					menuContentClass,
					"max-h-[min(60vh,var(--radix-context-menu-content-available-height))] min-w-[min(12rem,var(--radix-context-menu-content-available-width))] max-w-[min(26rem,var(--radix-context-menu-content-available-width))]",
					className,
				)}
				{...props}
			/>
		</ContextMenuPrimitive.Portal>
	);
}

function ContextMenuItem({
	className,
	...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Item>) {
	return <ContextMenuPrimitive.Item className={cn(menuItemClass, className)} {...props} />;
}

function ContextMenuSeparator({
	className,
	...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Separator>) {
	return (
		<ContextMenuPrimitive.Separator className={cn(menuSeparatorClass, className)} {...props} />
	);
}

function isContextMenuKey(event: Pick<KeyboardEvent, "key" | "shiftKey">): boolean {
	return event.key === "ContextMenu" || (event.shiftKey && event.key === "F10");
}

function openContextMenuFromKeyboard(event: React.KeyboardEvent<HTMLElement>) {
	if (!isContextMenuKey(event)) return;
	event.preventDefault();
	const rect = event.currentTarget.getBoundingClientRect();
	event.currentTarget.dispatchEvent(
		new MouseEvent("contextmenu", { bubbles: true, clientX: rect.left, clientY: rect.bottom }),
	);
}

function ContextMenuSubTrigger({
	className,
	children,
	...props
}: React.ComponentProps<typeof ContextMenuPrimitive.SubTrigger>) {
	return (
		<ContextMenuPrimitive.SubTrigger
			className={cn(menuItemClass, "data-[state=open]:bg-control-bg-selected", className)}
			{...props}
		>
			{children}
			<ChevronRight className="ml-auto" />
		</ContextMenuPrimitive.SubTrigger>
	);
}

function ContextMenuSubContent({
	className,
	...props
}: React.ComponentProps<typeof ContextMenuPrimitive.SubContent>) {
	return (
		<ContextMenuPrimitive.Portal>
			<ContextMenuPrimitive.SubContent
				className={cn(
					"z-50 max-h-[min(60vh,var(--radix-context-menu-content-available-height))] min-w-[min(12rem,var(--radix-context-menu-content-available-width))] max-w-[min(26rem,var(--radix-context-menu-content-available-width))] overflow-y-auto rounded-md border border-border-default bg-container-elevated-bg p-4 text-text-default shadow-[var(--shadow-md)]",
					className,
				)}
				{...props}
			/>
		</ContextMenuPrimitive.Portal>
	);
}

export {
	ContextMenu,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuSeparator,
	ContextMenuSub,
	ContextMenuSubContent,
	ContextMenuSubTrigger,
	ContextMenuTrigger,
	isContextMenuKey,
	openContextMenuFromKeyboard,
};

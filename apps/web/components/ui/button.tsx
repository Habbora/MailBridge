import type { ComponentProps } from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "../../lib/utils";
const buttonVariants = cva(
	"inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2.5 font-semibold text-sm transition-colors disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-teal-400 [&_svg]:size-4",
	{
		variants: {
			variant: {
				default: "bg-teal-700 text-white hover:bg-teal-800",
				outline: "bg-white border border-slate-200 hover:bg-slate-50",
				ghost: "hover:bg-slate-100",
				destructive: "text-rose-700 hover:bg-rose-50",
			},
		},
		defaultVariants: { variant: "default" },
	},
);
export function Button({
	className,
	variant,
	asChild = false,
	...props
}: ComponentProps<"button"> &
	VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
	const Comp = asChild ? Slot : "button";
	return (
		<Comp
			data-slot="button"
			className={cn(buttonVariants({ variant, className }))}
			{...props}
		/>
	);
}

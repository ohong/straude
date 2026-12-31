import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils/cn";

const variantStyles = {
  primary: "bg-accent text-accent-foreground border-none hover:brightness-90 active:brightness-85",
  secondary: "bg-transparent text-foreground border border-border hover:bg-subtle",
  ghost: "bg-transparent text-foreground border-none hover:text-accent",
  "landing-secondary": "bg-transparent text-landing-text border border-landing-border hover:bg-landing-hover",
};

const sizeStyles = {
  sm: "px-3 py-2 text-xs",
  md: "px-4 py-2 text-sm",
  tall: "px-4 py-3 text-sm",
  lg: "px-6 py-3 text-base",
};

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: keyof typeof variantStyles;
  size?: keyof typeof sizeStyles;
}

export function buttonStyles({
  variant = "primary",
  size = "md",
  className,
}: Pick<ButtonProps, "variant" | "size" | "className"> = {}) {
  return cn(
    "inline-flex items-center justify-center rounded-(--radius-control) font-semibold transition-[filter,background-color,color,transform] duration-(--duration-control) active:scale-(--scale-pressed) disabled:opacity-50",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background",
    variantStyles[variant],
    sizeStyles[size],
    className,
  );
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ variant, size, className, ...props }, ref) => (
    <button ref={ref} className={buttonStyles({ variant, size, className })} {...props} />
  ),
);

Button.displayName = "Button";

import { cn } from "@/lib/utils/cn";

export interface FieldState {
  error?: boolean;
  errorId?: string;
}

const fieldStyles = {
  default: "px-4 py-3 text-base",
  compact: "px-3 py-2 text-sm",
  code: "px-4 py-3 font-mono text-sm",
};

export function fieldProps({
  error,
  errorId,
  variant = "default",
  className,
}: FieldState & { variant?: keyof typeof fieldStyles; className?: string }) {
  return {
    "aria-invalid": error || undefined,
    "aria-describedby": error && errorId ? errorId : undefined,
    className: cn(
      "w-full rounded-(--radius-control) border bg-input text-foreground placeholder:text-muted outline-none transition-[border-color,box-shadow] duration-(--duration-control)",
      fieldStyles[variant],
      error
        ? "border-error"
        : "border-border focus:border-accent focus:ring-3 focus:ring-accent/15",
      className,
    ),
  };
}

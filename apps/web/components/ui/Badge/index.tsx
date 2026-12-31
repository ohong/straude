import { cn } from "@/lib/utils/cn";

const variantStyles = {
  default: "bg-subtle text-foreground",
  accent: "bg-accent text-accent-foreground",
  verified: "text-accent",
  level: "bg-subtle font-mono tabular-nums text-accent",
  "rank-1": "bg-linear-to-br from-rank-gold-start to-rank-gold-end text-white",
  "rank-2": "bg-linear-to-br from-rank-silver-start to-rank-silver-end text-foreground",
  "rank-3": "bg-linear-to-br from-rank-bronze-start to-rank-bronze-end text-white",
  "rank-top10": "bg-accent text-accent-foreground",
};

interface BadgeProps {
  variant?: keyof typeof variantStyles;
  className?: string;
  children: React.ReactNode;
  title?: string;
}

export function Badge({ variant = "default", className, children, title }: BadgeProps) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex items-center gap-1 rounded-(--radius-control) px-2 py-0.5 text-xs font-semibold leading-tight",
        variantStyles[variant],
        className,
      )}
    >
      {children}
    </span>
  );
}

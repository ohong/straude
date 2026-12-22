import Link from "next/link";
import type { ReactNode } from "react";

export function ProfileLink({ username, children, className }: {
  username?: string | null;
  children: ReactNode;
  className?: string;
}) {
  return username ? (
    <Link href={`/u/${username}`} className={className}>{children}</Link>
  ) : (
    <span className={className}>{children}</span>
  );
}

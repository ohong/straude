import type { Ref } from "react";
import { countryFlag, type COUNTRIES } from "@/lib/constants/regions";
import { cn } from "@/lib/utils/cn";

interface CountryListProps {
  ref: Ref<HTMLUListElement>;
  listId: string;
  countries: typeof COUNTRIES;
  value: string;
  highlight: number;
  onSelect: (code: string) => void;
  onHighlight: (index: number) => void;
}

export function CountryList({
  ref,
  listId,
  countries,
  value,
  highlight,
  onSelect,
  onHighlight,
}: CountryListProps) {
  return (
    <ul
      ref={ref}
      id={listId}
      role="listbox"
      aria-label="Countries"
      className="absolute left-0 right-0 top-full z-20 mt-1 max-h-60 overflow-y-auto rounded-(--radius-control) border border-border bg-input shadow-sm"
    >
      {countries.length === 0 ? (
        <li className="px-4 py-3 text-sm text-muted">No countries found</li>
      ) : (
        countries.map((c, i) => (
          <li
            key={c.code}
            role="option"
            aria-selected={c.code === value}
            id={`${listId}-${i}`}
            data-index={i}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onSelect(c.code)}
            onPointerEnter={() => onHighlight(i)}
            className={cn(
              "w-full cursor-pointer px-4 py-2 text-left text-sm",
              i === highlight && "bg-hover",
              c.code === value && "bg-highlight-row font-medium",
            )}
          >
            {countryFlag(c.code)} {c.name}
          </li>
        ))
      )}
    </ul>
  );
}

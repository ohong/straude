export function ChartPills<T extends string>({
  options,
  value,
  onChange,
}: {
  options: readonly { key: T; label: string }[];
  value: T;
  onChange: (key: T) => void;
}) {
  return (
    <div className="flex gap-0.5">
      {options.map((option) => (
        <button
          key={option.key}
          type="button"
          onClick={() => onChange(option.key)}
          className="rounded-md px-2.5 py-1 text-xs font-medium transition-colors duration-100"
          style={{
            backgroundColor:
              value === option.key
                ? "var(--admin-pill-active-bg)"
                : "var(--admin-pill-bg)",
            color:
              value === option.key
                ? "var(--admin-pill-active-fg)"
                : "var(--admin-fg-secondary)",
          }}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

import { useState } from "react";
import { Input } from "@/components/ui/Input";

function cents(value: string) {
  const amount = Number(value);
  return amount >= 0.01 && amount <= 10000 && /^\d+(\.\d{1,2})?$/.test(value)
    ? Math.round(amount * 100)
    : 0;
}

export function SeatCheck({ seats, contributors }: { seats: number; contributors: number }) {
  const [cost, setCost] = useState("100");
  const [rate, setRate] = useState("100");
  const bill = cents(cost) * seats;
  const hourly = cents(rate);
  const minutes = bill && hourly ? Math.ceil(bill * 60 / (hourly * contributors)) : null;

  return (
    <section id="break-even" aria-labelledby="seat-heading" className="mt-5 grid scroll-mt-8 items-center gap-5 rounded-xl border border-muted/20 bg-background p-5 sm:p-6 lg:grid-cols-[1fr_1.2fr_1fr] lg:gap-8">
      <div>
        <h3 id="seat-heading" className="text-lg font-semibold tracking-tight">Time to break even</h3>
        <p className="mt-1 text-sm text-muted">Adjust the example costs for {seats} AI seats. The result is a target. Actual time saved is unknown.</p>
      </div>
      <div className="grid grid-cols-2 gap-4">
        <label className="text-sm font-medium">
          $ per seat / month
          <Input type="number" inputMode="decimal" min="0.01" max="10000" step="0.01" value={cost}
            onChange={event => setCost(event.target.value)} error={!bill} errorId="seat-error" className="mt-2" />
        </label>
        <label className="text-sm font-medium">
          $ per engineer-hour
          <Input type="number" inputMode="decimal" min="0.01" max="10000" step="0.01" value={rate}
            onChange={event => setRate(event.target.value)} error={!hourly} errorId="seat-error" className="mt-2" />
        </label>
      </div>
      <div role="status" className="min-w-0 text-sm">
        {minutes !== null ? (
          <>
            <strong className="block font-mono text-2xl tabular-nums wrap-anywhere">{minutes.toLocaleString("en-US")} min each</strong>
            <p className="mt-1 text-muted">If all {contributors} contributors save that much per month, they cover the ${(bill / 100).toLocaleString("en-US", { minimumFractionDigits: bill % 100 ? 2 : 0 })} monthly bill.</p>
          </>
        ) : <p id="seat-error" className="text-error">Enter both amounts from $0.01 to $10,000 with up to two decimal places.</p>}
      </div>
    </section>
  );
}

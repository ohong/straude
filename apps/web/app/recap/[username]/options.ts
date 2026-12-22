import { DEFAULT_BACKGROUND_ID, getBackgroundById } from "@/lib/recap-backgrounds";

export function recapOptions({ period, bg }: { period?: string | null; bg?: string | null }) {
  return {
    period: period === "month" ? "month" : "week",
    bg: getBackgroundById(bg ?? DEFAULT_BACKGROUND_ID),
  } as const;
}

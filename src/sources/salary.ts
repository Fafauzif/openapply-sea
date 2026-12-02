import type { NormalizedJob } from "../types.js";
import { str } from "./http.js";

type Salary = Pick<NormalizedJob, "salaryMin" | "salaryMax" | "salaryCurrency" | "salaryPeriod">;

export function salaryPeriodOf(interval: unknown): NormalizedJob["salaryPeriod"] {
  const unit = str(interval).trim().toLowerCase().replace(/^(?:per|1)[\s_-]+/, "").replace(/^\/\s*/, "");
  if (/^(?:yearly|years?|annual(?:ly)?|annum|y|yrs?|tahun(?:an)?)$/.test(unit)) return "year";
  if (/^(?:monthly|months?|mo|bulan(?:an)?)$/.test(unit)) return "month";
  if (/^(?:hourly|hours?|hrs?|h|jam(?:an)?)$/.test(unit)) return "hour";
  return undefined;
}

const positive = (value: unknown): number | undefined => {
  const amount = typeof value === "number" || typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(amount) && amount > 0 ? amount : undefined;
};

/** Keep the provider's amounts in its stated currency and period. */
export function structuredSalary(min: unknown, max: unknown, currency: unknown, interval?: unknown): Salary | undefined {
  const salaryPeriod = salaryPeriodOf(interval);
  if (!salaryPeriod && str(interval).trim()) return undefined;
  const salaryMin = positive(min);
  const salaryMax = positive(max);
  if (salaryMin === undefined && salaryMax === undefined) return undefined;
  const code = str(currency).trim().toUpperCase();
  const salaryCurrency = ({ RP: "IDR", "S$": "SGD" } as Record<string, string>)[code] ?? (code || undefined);
  return {
    salaryMin, salaryMax, salaryPeriod, salaryCurrency,
  };
}

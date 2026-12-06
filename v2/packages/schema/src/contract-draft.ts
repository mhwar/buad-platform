import { z } from "zod";
import { FEE_BASES, FEE_TYPES, PROJECT_TYPES } from "./enums";

const num = (max = 1e12) => z.coerce.number().min(0).max(max);
const date = z
  .string()
  .trim()
  .refine((v) => v === "" || /^\d{4}-\d{2}-\d{2}$/.test(v), "invalid_date");

/**
 * «تجهيز العقد» on an opportunity: the settings the project will start with once the opportunity is
 * won (contract number and date, VAT, the fees of the agreement, the project's dates and place).
 * The contract value itself is not here: it follows the agreed price.
 */
export const contractDraftFields = {
  contractNo: z.string().trim().max(100),
  contractDate: date,
  vatIncluded: z.boolean(),
  vatPct: num(100),
  execV: num(),
  execType: z.enum(FEE_TYPES),
  execBase: z.enum(FEE_BASES),
  mktV: num(),
  mktType: z.enum(FEE_TYPES),
  mktBase: z.enum(FEE_BASES),
  mktInternal: z.boolean(),
  cbV: num(),
  cbType: z.enum(FEE_TYPES),
  cbBase: z.enum(FEE_BASES),
  cfV: num(),
  cfType: z.enum(FEE_TYPES),
  cfBase: z.enum(FEE_BASES),
  type: z.enum(PROJECT_TYPES),
  location: z.string().trim().max(200),
  startDate: date,
  endDate: date,
  payDate: date,
};

/** The fees are the organisation's own cut, so only people who edit finance see or change them. */
export const FEE_KEYS = [
  "execV",
  "execType",
  "execBase",
  "mktV",
  "mktType",
  "mktBase",
  "mktInternal",
  "cbV",
  "cbType",
  "cbBase",
  "cfV",
  "cfType",
  "cfBase",
] as const;

const pct = (t?: string, v?: number) => t !== "pct" || v === undefined || v <= 100;

export const contractDraftInput = z
  .object(contractDraftFields)
  .partial()
  .refine(
    (d) =>
      pct(d.execType, d.execV) &&
      pct(d.mktType, d.mktV) &&
      pct(d.cbType, d.cbV) &&
      pct(d.cfType, d.cfV),
    { message: "pct_over_100" },
  );
export type ContractDraft = z.output<typeof contractDraftInput>;

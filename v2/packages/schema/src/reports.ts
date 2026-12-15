import { z } from "zod";

/** What a project report is: a periodic one, the final one, or anything else. */
export const REPORT_KINDS = [
  "progress",
  "final",
  "signed",
  "annex",
  "incoming",
  "minutes",
  "delivery",
  "other",
] as const;
export const REPORT_KIND_LABELS: Record<(typeof REPORT_KINDS)[number], string> = {
  progress: "تقرير دوري",
  final: "تقرير ختامي",
  signed: "عقد موقّع",
  annex: "ملحق موقّع",
  incoming: "خطاب وارد",
  minutes: "محضر",
  delivery: "إثبات تسليم",
  other: "مرفق آخر",
};

/** Files kept as project reports (checked against the bytes, never the browser's label). */
export const REPORT_MIME = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  png: "image/png",
  jpg: "image/jpeg",
} as const;
export const MAX_REPORT_BYTES = 15 * 1024 * 1024;
export const MAX_REPORTS_PER_PROJECT = 200;

/** Sent in the query string; the file itself is the request body. */
export const reportInput = z.object({
  title: z.string().trim().min(1).max(200),
  kind: z.enum(REPORT_KINDS).default("progress"),
  date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .or(z.literal(""))
    .default(""),
  documentId: z.string().max(100).default(""),
  documentVersion: z.coerce.number().int().nonnegative().default(0),
  reference: z.string().trim().max(120).default(""),
  note: z.string().trim().max(1000).default(""),
  fileName: z.string().trim().max(200).default(""),
});
export type ReportInput = z.input<typeof reportInput>;

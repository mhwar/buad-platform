import { type ContractDraft, contractDraftFields, FEE_KEYS } from "@buad/schema/contract-draft";
import { projectFinance, projects } from "@buad/schema/db";
import { DEFAULT_CTRL } from "@buad/schema/finance";
import { and, eq } from "drizzle-orm";
import type { Db } from "../auth/service";
import { nowSec } from "./common";
import { BUILT_IN_DEFAULTS, savedProjectDefaults } from "./settings";

const KEYS = Object.keys(contractDraftFields) as (keyof ContractDraft)[];
const PROJECT_KEYS = ["type", "location", "startDate", "endDate", "payDate"] as const;

/** What was saved on the opportunity (bad or missing JSON reads as nothing saved). */
export function readDraft(text: string): ContractDraft {
  try {
    const v = JSON.parse(text) as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of KEYS) if (v && k in v) out[k] = v[k];
    return out as ContractDraft;
  } catch {
    return {};
  }
}

/** Every field with a value: the saved ones over the organisation's defaults over the built-in ones. */
export async function draftValues(db: Db, orgId: string, saved: ContractDraft) {
  const defaults = { ...BUILT_IN_DEFAULTS, ...((await savedProjectDefaults(db, orgId)) ?? {}) };
  const base: Record<string, unknown> = {
    contractNo: "",
    contractDate: "",
    type: "other",
    location: "",
    startDate: "",
    endDate: "",
    payDate: "",
  };
  for (const k of KEYS) if (k in defaults) base[k] = (defaults as Record<string, unknown>)[k];
  return { ...base, ...saved } as Required<ContractDraft>;
}

/**
 * Gives a project just made from a won opportunity the settings prepared on it: its type, place and
 * dates, and the contract number, VAT and fees in «المالية». Nothing saved = nothing changes. When the
 * price is agreed (a quote), the contract value follows it: with VAT if the contract includes it.
 */
export async function applyContractDraft(
  db: Db,
  me: { id: string; orgId: string },
  projectId: string,
  text: string,
  agreed?: { net: number; total: number },
) {
  const d = readDraft(text);
  if (!Object.keys(d).length) return;
  const set: Record<string, unknown> = {};
  for (const k of PROJECT_KEYS) if (d[k] !== undefined && d[k] !== "") set[k] = d[k];
  if (Object.keys(set).length)
    await db
      .update(projects)
      .set({ ...set, updatedBy: me.id, updatedAt: nowSec() })
      .where(and(eq(projects.id, projectId), eq(projects.orgId, me.orgId)));
  const ctrl: Record<string, unknown> = {};
  for (const k of KEYS)
    if (!(PROJECT_KEYS as readonly string[]).includes(k) && d[k] !== undefined) ctrl[k] = d[k];
  if (!Object.keys(ctrl).length) return;
  const [p] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!p) return;
  const [row] = await db
    .select()
    .from(projectFinance)
    .where(eq(projectFinance.projectId, projectId))
    .limit(1);
  const included = (ctrl.vatIncluded as boolean | undefined) ?? row?.vatIncluded ?? false;
  const value = agreed
    ? included
      ? agreed.total
      : agreed.net
    : (row?.contractValue ?? p.expectedValue);
  const t = nowSec();
  if (row) {
    await db
      .update(projectFinance)
      .set({
        ...ctrl,
        ...(row.cvLocked ? {} : { contractValue: value }),
        version: row.version + 1,
        updatedBy: me.id,
        updatedAt: t,
      })
      .where(eq(projectFinance.projectId, projectId));
    return;
  }
  const defaults = (await savedProjectDefaults(db, me.orgId)) ?? {};
  await db.insert(projectFinance).values({
    ...DEFAULT_CTRL,
    ...defaults,
    opCats: "[]",
    ...ctrl,
    contractValue: value,
    projectId,
    orgId: me.orgId,
    version: 1,
    createdBy: me.id,
    createdAt: t,
    updatedBy: me.id,
    updatedAt: t,
  });
}

/** Whether a role may see or change the agreement's fees (the organisation's own cut). */
export const feeKeys: readonly string[] = FEE_KEYS;

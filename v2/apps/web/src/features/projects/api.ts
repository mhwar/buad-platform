import type { ProjectInput } from "@buad/schema/clients";
import { queryOptions } from "@tanstack/react-query";
import { api } from "../../api";
import { ok } from "../../lib/format";

export type ProjectStatus = "draft" | "active" | "completed" | "paused" | "cancelled";
export type ProjectListItem = {
  id: string;
  number: string;
  name: string;
  type: string;
  status: ProjectStatus;
  visibility: "team" | "private";
  location: string;
  startDate: string;
  endDate: string;
  expectedValue: number;
  /** Contract total incl. VAT (halalas), from finance when set up. */
  contractTotal: number;
  archivedAt: number | null;
  /** Financially closed: no new entries until reopened. */
  closedAt?: number | null;
  /** «مشروع خارجي»: tracked for work only, never in any financial figure. */
  external?: boolean;
  /** Closed, and all it realized has been distributed. */
  fullyDistributed?: boolean;
  clientId: string;
  clientName: string;
  clientCode: string;
  clientLogoUrl: string;
  /** The service and package the project was contracted on ("" = none). */
  productId: string;
  productName: string;
  packageId: string;
  packageName: string;
  /** Health (list only): the value is an estimate (no contract yet), money in, work done, what is due. */
  estimated?: boolean;
  /** Approved receipts, halalas; null when the viewer may not see project finance. */
  received?: number | null;
  stagesTotal?: number;
  stagesDone?: number;
  tasksOpen?: number;
  tasksDone?: number;
  tasksOverdue?: number;
  nextDueDate?: string;
  nextDueAmount?: number | null;
  /** Active and past its end date. */
  late?: boolean;
};
export type Project = Omit<
  ProjectListItem,
  "clientName" | "clientCode" | "contractTotal" | "clientLogoUrl" | "productName"
> & {
  createdBy: string;
  ownerId: string;
  payDate: string;
  notes: string;
  createdAt: number;
  updatedAt: number;
  closedAt?: number | null;
  closeNote?: string;
};
export type ProjectDetail = {
  project: Project;
  service: {
    productId: string;
    productName: string;
    packageId: string;
    packageName: string;
  } | null;
  client: {
    id: string;
    code: string;
    name: string;
    type: string;
    archivedAt: number | null;
    logoUrl: string;
  } | null;
  financeExists?: boolean;
  /** The project's finance went through a finance-aware import (even if v1 had none). */
  financeImported?: boolean;
  /** «بدأ كفرصة»: where the project came from (only for people who may see sales). */
  origin?: {
    opportunity: { id: string; name: string; createdAt: number };
    quote: { id: string; number: string } | null;
  } | null;
};
export type ProjectFilters = {
  q?: string;
  status?: string;
  clientId?: string;
  /** A product id, or "none" for projects without a service. */
  product?: string;
  type?: string;
  flag?: "late" | "due";
  /** "1" external only, "0" internal only. */
  external?: "0" | "1";
  sort?: "newest" | "name" | "value" | "deadline";
  archived?: "0" | "1";
};

export const projectKeys = {
  all: ["projects"] as const,
  list: (f: ProjectFilters) => ["projects", "list", f] as const,
  detail: (id: string) => ["projects", "detail", id] as const,
};

export const projectsQuery = (f: ProjectFilters) =>
  queryOptions({
    queryKey: projectKeys.list(f),
    queryFn: async () =>
      ok<{ items: ProjectListItem[]; counts: Record<string, number> }>(
        await api.api.projects.$get({
          query: {
            sort: f.sort ?? "newest",
            archived: f.archived ?? "0",
            ...(f.q ? { q: f.q } : {}),
            ...(f.status ? { status: f.status } : {}),
            ...(f.clientId ? { clientId: f.clientId } : {}),
            ...(f.product ? { product: f.product } : {}),
            ...(f.type ? { type: f.type } : {}),
            ...(f.flag ? { flag: f.flag } : {}),
            ...(f.external ? { external: f.external } : {}),
          },
        }),
      ),
    placeholderData: (prev) => prev,
  });

export const projectQuery = (id: string) =>
  queryOptions({
    queryKey: projectKeys.detail(id),
    queryFn: async () => ok<ProjectDetail>(await api.api.projects[":id"].$get({ param: { id } })),
  });

export const createProject = async (body: ProjectInput) =>
  ok<{ id: string; number: string }>(await api.api.projects.$post({ json: body }));
export const updateProject = async (id: string, body: Partial<ProjectInput>) =>
  ok<{ ok: true }>(await api.api.projects[":id"].$patch({ param: { id }, json: body }));
export const archiveProject = async (id: string, restore = false) =>
  ok<{ ok: true }>(
    await (restore
      ? api.api.projects[":id"].restore.$post({ param: { id } })
      : api.api.projects[":id"].archive.$post({ param: { id } })),
  );
/** «نقل إلى المبيعات»: a draft project goes back to the pipeline as an opportunity (its id). */
export const moveToSales = async (id: string) =>
  ok<{ ok: true; id: string }>(await api.api.projects[":id"]["to-sales"].$post({ param: { id } }));
export const deleteProject = async (id: string) =>
  ok<{ ok: true }>(await api.api.projects[":id"].$delete({ param: { id } }));

/** «التقارير»: files made outside the platform, kept with the project. */
export type ProjectReport = {
  id: string;
  title: string;
  kind: typeof import("@buad/schema/reports").REPORT_KINDS[number];
  reference: string;
  review: "pending" | "verified" | "rejected" | null;
  digest: string;
  reportDate: string;
  note: string;
  fileName: string;
  mime: string;
  size: number;
  createdBy: string;
  createdAt: number;
};
export const reportsKey = (id: string) => ["projects", "reports", id] as const;
export const reportsQuery = (id: string) =>
  queryOptions({
    queryKey: reportsKey(id),
    queryFn: async () =>
      (await ok<{ items: ProjectReport[] }>(await fetch(`/api/projects/${id}/reports`))).items,
  });
export const uploadReport = async (
  id: string,
  file: File,
  d: {
    title: string;
    kind: string;
    date: string;
    note: string;
    reference: string;
    documentId: string;
    documentVersion: string;
  },
) =>
  ok<{ ok: true; id: string }>(
    await fetch(
      `/api/projects/${id}/reports?${new URLSearchParams({ ...d, fileName: file.name })}`,
      { method: "POST", headers: { "content-type": "application/octet-stream" }, body: file },
    ),
  );
export const reviewFile = async (id: string, rid: string, decision: "verified" | "rejected") =>
  ok<{ ok: true }>(
    await fetch(`/api/projects/${id}/reports/${rid}/review`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ decision }),
    }),
  );
export const deleteReport = async (id: string, rid: string) =>
  ok<{ ok: true }>(await fetch(`/api/projects/${id}/reports/${rid}`, { method: "DELETE" }));
export const reportFileUrl = (id: string, rid: string) => `/api/projects/${id}/reports/${rid}/file`;

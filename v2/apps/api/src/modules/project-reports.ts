import { documents, documentVersions, projectReports } from "@buad/schema/db";
import {
  MAX_REPORT_BYTES,
  MAX_REPORTS_PER_PROJECT,
  REPORT_MIME,
  reportInput,
} from "@buad/schema/reports";
import { zValidator } from "@hono/zod-validator";
import { and, count, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import { requireAuth, requireRW, type Vars } from "../auth/middleware";
import type { FileStore } from "./assets";
import { audit } from "./audit";
import { newId, nowSec } from "./common";
import { loadVisible } from "./projects";

type Env = { Bindings: { JWT_SECRET: string; FILES?: FileStore }; Variables: Vars };

type ReportMime = (typeof REPORT_MIME)[keyof typeof REPORT_MIME];

/**
 * The bytes must really be the type claimed. PDF, PNG and JPEG are told apart by their first bytes;
 * Word and Excel files are both ZIP packages, so the file's own extension says which of the two.
 */
export function sniffReport(b: Uint8Array, fileName: string): ReportMime | null {
  const head = (n: number) => String.fromCharCode(...b.slice(0, n));
  if (head(5) === "%PDF-") return REPORT_MIME.pdf;
  if (b[0] === 0x89 && head(4).slice(1) === "PNG") return REPORT_MIME.png;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return REPORT_MIME.jpg;
  if (b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04) {
    const ext = fileName.toLowerCase().split(".").pop();
    if (ext === "docx") return REPORT_MIME.docx;
    if (ext === "xlsx") return REPORT_MIME.xlsx;
  }
  return null;
}

const digestOf = async (bytes: Uint8Array<ArrayBuffer>) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
const signed = (kind: string) => kind === "signed" || kind === "annex";
const asciiName = (s: string) => s.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");

/** «التقارير»: reports made outside the platform, kept with the project (upload, list, open, delete). */
export const projectReportsApp = new Hono<Env>()
  .use(requireAuth)
  .use(requireRW("projects.view", "projects.edit"))

  .get("/:id/reports", async (c) => {
    const db = c.get("db");
    const p = await loadVisible(db, c.get("user"), c.req.param("id"));
    if (!p) return c.json({ ok: false, error: "not_found" }, 404);
    const rows = await db
      .select()
      .from(projectReports)
      .where(eq(projectReports.projectId, p.id))
      .orderBy(desc(projectReports.createdAt));
    return c.json({
      ok: true,
      items: rows
        .filter((r) => !signed(r.kind) || c.get("user").perms.includes("documents.view"))
        .map(({ r2Key: _k, orgId: _o, projectId: _p, ...r }) => r),
    });
  })

  // The file is the request body; its description is in the query string.
  .post("/:id/reports", zValidator("query", reportInput), async (c) => {
    const db = c.get("db");
    const me = c.get("user");
    if (!c.env.FILES) return c.json({ ok: false, error: "storage_unavailable" }, 503);
    const p = await loadVisible(db, me, c.req.param("id"));
    if (!p) return c.json({ ok: false, error: "not_found" }, 404);
    const input = c.req.valid("query");
    const protectedFile = signed(input.kind);
    let approvalId: string | null = null;
    let reference = input.reference;
    if (protectedFile) {
      if (!me.perms.includes("documents.edit") || !me.perms.includes("documents.view"))
        return c.json({ ok: false, error: "forbidden" }, 403);
      if (!input.date || !z.string().date().safeParse(input.date).success)
        return c.json({ ok: false, error: "date_required" }, 400);
      if (input.documentId) {
        const [target] = await db
          .select({
            number: documents.number,
            approvalId: documentVersions.id,
            version: documentVersions.version,
          })
          .from(documents)
          .innerJoin(documentVersions, eq(documents.id, documentVersions.documentId))
          .where(
            and(
              eq(documents.id, input.documentId),
              eq(documents.projectId, p.id),
              eq(documents.kind, "contract"),
              eq(documents.status, "approved"),
              eq(documents.version, input.documentVersion),
            ),
          )
          .orderBy(desc(documentVersions.version))
          .limit(1);
        if (!target) return c.json({ ok: false, error: "contract_changed" }, 409);
        approvalId = target.approvalId;
        reference = target.number + " · نسخة " + target.version;
      } else if (!reference) return c.json({ ok: false, error: "reference_required" }, 400);
    }
    const len = Number(c.req.header("content-length") ?? 0);
    if (len > MAX_REPORT_BYTES) return c.json({ ok: false, error: "too_large" }, 413);
    const bytes = new Uint8Array(await c.req.arrayBuffer());
    if (bytes.byteLength === 0) return c.json({ ok: false, error: "empty_file" }, 400);
    if (bytes.byteLength > MAX_REPORT_BYTES) return c.json({ ok: false, error: "too_large" }, 413);
    const mime = sniffReport(bytes, input.fileName);
    if (
      protectedFile &&
      (mime !== REPORT_MIME.pdf ||
        !input.fileName.toLowerCase().endsWith(".pdf") ||
        !new TextDecoder().decode(bytes.slice(-1024)).includes("%%EOF"))
    )
      return c.json({ ok: false, error: "signed_pdf_required" }, 415);
    if (!mime) return c.json({ ok: false, error: "unsupported_type" }, 415);
    const [n] = await db
      .select({ n: count() })
      .from(projectReports)
      .where(eq(projectReports.projectId, p.id));
    if ((n?.n ?? 0) >= MAX_REPORTS_PER_PROJECT)
      return c.json({ ok: false, error: "too_many_reports" }, 409);
    const digest = await digestOf(bytes);
    const id = newId("rpt");
    const key = `org/${me.orgId}/reports/${p.id}/${id}`;
    await c.env.FILES.put(key, bytes, { httpMetadata: { contentType: mime } });
    await db.insert(projectReports).values({
      id,
      orgId: me.orgId,
      projectId: p.id,
      title: input.title,
      kind: input.kind,
      digest,
      reference,
      approvalId,
      documentId: approvalId ? input.documentId : null,
      review: protectedFile ? "pending" : null,
      reportDate: input.date,
      note: input.note,
      fileName: input.fileName,
      mime,
      size: bytes.byteLength,
      r2Key: key,
      createdBy: me.id,
      createdAt: nowSec(),
    });
    await audit(db, me, {
      entity: "project",
      entityId: p.id,
      action: "report_add",
      summary: `رفع ملف «${input.title}» إلى المشروع ${p.number}`,
    });
    return c.json({ ok: true, id }, 201);
  })

  .post(
    "/:id/reports/:rid/review",
    zValidator("json", z.object({ decision: z.enum(["verified", "rejected"]) })),
    async (c) => {
      const db = c.get("db"),
        me = c.get("user");
      if (!me.perms.includes("documents.view") || !me.perms.includes("documents.edit"))
        return c.json({ ok: false, error: "forbidden" }, 403);
      const p = await loadVisible(db, me, c.req.param("id"));
      if (!p) return c.json({ ok: false, error: "not_found" }, 404);
      const [r] = await db
        .select()
        .from(projectReports)
        .where(and(eq(projectReports.projectId, p.id), eq(projectReports.id, c.req.param("rid"))));
      if (!r || !signed(r.kind)) return c.json({ ok: false, error: "not_found" }, 404);
      if (r.createdBy === me.id)
        return c.json({ ok: false, error: "second_reviewer_required" }, 403);
      const review = c.req.valid("json").decision;
      if (review === "verified") {
        const obj = await c.env.FILES?.get(r.r2Key);
        if (!obj || (await digestOf(new Uint8Array(await obj.arrayBuffer()))) !== r.digest)
          return c.json({ ok: false, error: "integrity_error" }, 409);
      }
      const changed = await db
        .update(projectReports)
        .set({ review, reviewedBy: me.id, reviewedAt: nowSec() })
        .where(and(eq(projectReports.id, r.id), eq(projectReports.review, "pending")))
        .returning({ id: projectReports.id });
      if (!changed.length) return c.json({ ok: false, error: "already_reviewed" }, 409);
      await audit(db, me, {
        entity: "project",
        entityId: p.id,
        action: "file_review",
        summary: (review === "verified" ? "تحقق من" : "رفض") + " «" + r.title + "»",
        detail: { fileId: r.id, review, digest: r.digest },
      });
      return c.json({ ok: true });
    },
  )

  .get("/:id/reports/:rid/file", async (c) => {
    const db = c.get("db");
    const p = await loadVisible(db, c.get("user"), c.req.param("id"));
    if (!p) return c.json({ ok: false, error: "not_found" }, 404);
    const [r] = await db
      .select()
      .from(projectReports)
      .where(and(eq(projectReports.id, c.req.param("rid")), eq(projectReports.projectId, p.id)))
      .limit(1);
    if (r && signed(r.kind) && !c.get("user").perms.includes("documents.view"))
      return c.json({ ok: false, error: "not_found" }, 404);
    const obj = r && c.env.FILES ? await c.env.FILES.get(r.r2Key) : null;
    if (!r || !obj) return c.json({ ok: false, error: "not_found" }, 404);
    const name = r.fileName || r.title;
    const data = await obj.arrayBuffer();
    if (signed(r.kind)) {
      if ((await digestOf(new Uint8Array(data))) !== r.digest)
        return c.json({ ok: false, error: "integrity_error" }, 409);
      await audit(db, c.get("user"), {
        entity: "project",
        entityId: p.id,
        action: "file_download",
        summary: "تنزيل «" + r.title + "»",
        detail: { fileId: r.id },
      });
    }
    return new Response(data, {
      headers: {
        "content-type": r.mime,
        "content-disposition": `attachment; filename="${asciiName(name)}"; filename*=UTF-8''${encodeURIComponent(name)}`,
        "x-content-type-options": "nosniff",
        "content-security-policy": "sandbox",
        "cache-control": "private, no-store",
      },
    });
  })

  .delete("/:id/reports/:rid", async (c) => {
    const db = c.get("db");
    const me = c.get("user");
    const p = await loadVisible(db, me, c.req.param("id"));
    if (!p) return c.json({ ok: false, error: "not_found" }, 404);
    const [r] = await db
      .select()
      .from(projectReports)
      .where(and(eq(projectReports.id, c.req.param("rid")), eq(projectReports.projectId, p.id)))
      .limit(1);
    if (!r) return c.json({ ok: false, error: "not_found" }, 404);
    if (signed(r.kind)) return c.json({ ok: false, error: "locked_original" }, 409);
    await db.delete(projectReports).where(eq(projectReports.id, r.id));
    try {
      await c.env.FILES?.delete?.(r.r2Key);
    } catch (err) {
      // The row is gone either way; an orphaned file is harmless.
      console.error("report_file_delete_failed", err);
    }
    await audit(db, me, {
      entity: "project",
      entityId: p.id,
      action: "report_remove",
      summary: `حذف ملف «${r.title}» من المشروع ${p.number}`,
    });
    return c.json({ ok: true });
  });

import { MAX_REPORT_BYTES, REPORT_KIND_LABELS, REPORT_KINDS } from "@buad/schema/reports";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileText, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  Badge,
  Button,
  Card,
  confirmAction,
  Dialog,
  DialogActions,
  Field,
  Input,
  Notice,
  Select,
  Textarea,
} from "../../components/ui";
import { ApiError, day, fromEpoch } from "../../lib/format";
import { deleteReport, reportFileUrl, reportsKey, reportsQuery, uploadReport } from "./api";

const ACCEPT = ".pdf,.docx,.xlsx,.png,.jpg,.jpeg";
const ERRORS: Record<string, string> = {
  unsupported_type: "نوع الملف غير مدعوم. المسموح: PDF أو Word (docx) أو Excel (xlsx) أو صورة.",
  too_large: "حجم الملف أكبر من 15 ميغابايت.",
  empty_file: "الملف فارغ.",
  too_many_reports: "بلغ المشروع الحد الأقصى من التقارير.",
  storage_unavailable: "التخزين غير متاح الآن، حاولوا لاحقاً.",
};
const size = (n: number) =>
  n >= 1024 * 1024
    ? `${(n / 1024 / 1024).toFixed(1)} م.ب`
    : `${Math.max(1, Math.round(n / 1024))} ك.ب`;

/** «التقارير» of a project: reports made elsewhere (PDF, Word, Excel), kept here with the project. */
export function ReportsSection({ projectId, canEdit }: { projectId: string; canEdit: boolean }) {
  const qc = useQueryClient();
  const q = useQuery(reportsQuery(projectId));
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const items = q.data ?? [];

  const remove = async (id: string, title: string) => {
    if (
      !(await confirmAction({
        title: "حذف التقرير؟",
        text: `سيُحذف «${title}» وملفه نهائياً.`,
        action: "حذف",
        danger: true,
      }))
    )
      return;
    try {
      await deleteReport(projectId, id);
      setError(null);
      await qc.invalidateQueries({ queryKey: reportsKey(projectId) });
    } catch {
      setError("تعذّر حذف التقرير");
    }
  };

  return (
    <Card className="p-0">
      <div className="flex items-center justify-between px-5 pt-5">
        <h2 className="font-semibold">التقارير</h2>
        {canEdit && (
          <Button onClick={() => setAdding(true)}>
            <Plus className="size-4" /> رفع تقرير
          </Button>
        )}
      </div>
      {error && (
        <div className="px-5 pt-3">
          <Notice>{error}</Notice>
        </div>
      )}
      {q.isPending ? (
        <div className="m-5 h-24 animate-pulse rounded-xl bg-slate-100 dark:bg-slate-800" />
      ) : items.length === 0 ? (
        <div className="px-5 pb-10 pt-6 text-center">
          <p className="text-sm text-muted">لا توجد تقارير لهذا المشروع بعد.</p>
          {canEdit && (
            <p className="mt-1 text-xs text-muted">
              ارفعوا تقريراً أُعدّ خارج المنصة (PDF أو Word أو Excel) ليبقى مع المشروع.
            </p>
          )}
        </div>
      ) : (
        <ul className="mt-4 divide-y border-t">
          {items.map((r) => (
            <li key={r.id} className="flex items-center gap-3 px-5 py-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand">
                <FileText className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{r.title}</span>
                <span className="text-xs text-muted">
                  {r.reportDate ? `${day(r.reportDate)} · ` : ""}
                  <span dir="ltr">{size(r.size)}</span> · رُفع {fromEpoch(r.createdAt)}
                </span>
                {r.note && <span className="mt-0.5 block text-xs text-muted">{r.note}</span>}
              </span>
              <Badge tone={r.kind === "final" ? "green" : "gray"}>
                {REPORT_KIND_LABELS[r.kind]}
              </Badge>
              <a
                href={reportFileUrl(projectId, r.id)}
                download={r.fileName || r.title}
                className="rounded-lg p-2 text-muted transition hover:bg-brand-soft hover:text-brand"
                aria-label={`تنزيل ${r.title}`}
                title="تنزيل"
              >
                <Download className="size-4" />
              </a>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => remove(r.id, r.title)}
                  className="rounded-lg p-2 text-muted transition hover:bg-danger-soft hover:text-danger-ink"
                  aria-label={`حذف ${r.title}`}
                  title="حذف"
                >
                  <Trash2 className="size-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {adding && <UploadDialog projectId={projectId} onClose={() => setAdding(false)} />}
    </Card>
  );
}

function UploadDialog({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<string>("progress");
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = (f: File | null) => {
    setFile(f);
    setError(null);
    if (f && !title) setTitle(f.name.replace(/\.[^.]+$/, ""));
  };
  const save = async () => {
    if (!file) return setError("اختاروا ملف التقرير");
    if (!title.trim()) return setError("اكتبوا عنوان التقرير");
    if (file.size > MAX_REPORT_BYTES) return setError(ERRORS.too_large ?? "");
    setBusy(true);
    setError(null);
    try {
      await uploadReport(projectId, file, { title: title.trim(), kind, date, note: note.trim() });
      await qc.invalidateQueries({ queryKey: reportsKey(projectId) });
      onClose();
    } catch (e) {
      const code = e instanceof ApiError ? String((e.body as { error?: string })?.error ?? "") : "";
      setError(ERRORS[code] ?? "تعذّر رفع التقرير");
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title="رفع تقرير"
      dirty={!!file || !!note}
      footer={
        <DialogActions onCancel={onClose}>
          <Button onClick={save} disabled={busy}>
            {busy ? "جارٍ الرفع…" : "رفع"}
          </Button>
        </DialogActions>
      }
    >
      <div className="space-y-4">
        {error && <Notice>{error}</Notice>}
        <Field label="الملف" hint="PDF أو Word (docx) أو Excel (xlsx) أو صورة، حتى 15 ميغابايت">
          <Input type="file" accept={ACCEPT} onChange={(e) => pick(e.target.files?.[0] ?? null)} />
        </Field>
        <Field label="العنوان">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="النوع">
            <Select value={kind} onChange={(e) => setKind(e.target.value)}>
              {REPORT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {REPORT_KIND_LABELS[k]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="تاريخ التقرير (اختياري)">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} dir="ltr" />
          </Field>
        </div>
        <Field label="ملاحظة (اختياري)">
          <Textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={1000}
            rows={2}
          />
        </Field>
      </div>
    </Dialog>
  );
}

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
import type { DocListItem } from "../documents/api";
import {
  deleteReport,
  reportFileUrl,
  reportsKey,
  reportsQuery,
  reviewFile,
  uploadReport,
} from "./api";

const ACCEPT = ".pdf,.docx,.xlsx,.png,.jpg,.jpeg";
const ERRORS: Record<string, string> = {
  contract_changed: "تغيّرت نسخة العقد. حدّث الصفحة واختر عقدًا معتمدًا.",
  signed_pdf_required: "أرفق أصلًا مكتملًا بصيغة PDF.",
  date_required: "أدخل تاريخ التوقيع.",
  reference_required: "اختر العقد المعتمد أو أدخل رقم العقد الخارجي.",
  unsupported_type: "نوع الملف غير مدعوم. المسموح: PDF أو Word (docx) أو Excel (xlsx) أو صورة.",
  too_large: "حجم الملف أكبر من 15 ميغابايت.",
  empty_file: "الملف فارغ.",
  too_many_reports: "بلغ المشروع الحد الأقصى من الملفات.",
  storage_unavailable: "التخزين غير متاح الآن، حاولوا لاحقاً.",
};
const size = (n: number) =>
  n >= 1024 * 1024
    ? `${(n / 1024 / 1024).toFixed(1)} م.ب`
    : `${Math.max(1, Math.round(n / 1024))} ك.ب`;

type Props = {
  projectId: string;
  canEdit: boolean;
  userId: string;
  canSign: boolean;
  contracts: DocListItem[];
};
const protectedKind = (k: string) => k === "signed" || k === "annex";
export function ReportsSection({ projectId, canEdit, userId, canSign, contracts }: Props) {
  const [filter, setFilter] = useState("");
  const qc = useQueryClient();
  const q = useQuery(reportsQuery(projectId));
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const items = (q.data ?? []).filter((r) => !filter || r.kind === filter);
  const review = async (id: string, title: string, decision: "verified" | "rejected") => {
    const approve = decision === "verified";
    if (
      !(await confirmAction({
        title: approve ? "تأكيد التحقق من الأصل؟" : "رفض النسخة؟",
        text: `راجع نص «${title}» والأطراف والتواقيع والملاحق قبل القرار النهائي. يبقى الملف محفوظًا في الحالتين.`,
        action: approve ? "تحققت من الأصل" : "رفض النسخة",
        danger: !approve,
      }))
    )
      return;
    try {
      await reviewFile(projectId, id, decision);
      setError(null);
    } catch {
      setError("تعذّر تسجيل القرار. تحقق من حالة الملف والصلاحيات.");
    }
    await qc.invalidateQueries({ queryKey: reportsKey(projectId) });
  };

  const remove = async (id: string, title: string) => {
    if (
      !(await confirmAction({
        title: "حذف الملف؟",
        text: `سيُحذف «${title}» نهائياً.`,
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
      setError("تعذّر حذف الملف");
    }
  };

  return (
    <Card className="p-0">
      <div className="flex flex-wrap gap-2 items-center justify-between px-5 pt-5">
        <h2 className="font-semibold">الملفات المرفوعة</h2>
        {canEdit && (
          <Button onClick={() => setAdding(true)}>
            <Plus className="size-4" /> رفع ملف
          </Button>
        )}
      </div>
      <div className="px-5 pt-3">
        <Select
          aria-label="تصفية الملفات"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        >
          <option value="">كل الملفات ({q.data?.length ?? 0})</option>
          {REPORT_KINDS.map((k) => (
            <option key={k} value={k}>
              {REPORT_KIND_LABELS[k]}
            </option>
          ))}
        </Select>
        {q.isError && <Notice>تعذّر تحميل الملفات</Notice>}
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
          <p className="text-sm text-muted">لا توجد ملفات بهذا التصنيف.</p>
        </div>
      ) : (
        <ul className="mt-4 divide-y border-t">
          {items.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-2 px-4 py-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand">
                <FileText className="size-4" />
              </span>
              <span className="min-w-32 flex-1">
                <span className="block truncate font-medium">{r.title}</span>
                <span className="text-xs text-muted">
                  {r.reportDate ? `${day(r.reportDate)} · ` : ""}
                  <span dir="ltr">{size(r.size)}</span> · رُفع {fromEpoch(r.createdAt)}
                </span>
                {r.reference && <span className="block text-sm break-words">{r.reference}</span>}
                {r.review && (
                  <span className="block text-sm font-semibold">
                    {r.review === "verified"
                      ? "تم التحقق"
                      : r.review === "rejected"
                        ? "مرفوض"
                        : "قيد التحقق"}
                  </span>
                )}
                {r.digest && protectedKind(r.kind) && (
                  <span dir="ltr" className="block break-all text-xs text-muted">
                    SHA-256 · {r.digest}
                  </span>
                )}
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
              {canEdit && canSign && r.review === "pending" && r.createdBy !== userId && (
                <div className="flex w-full flex-wrap gap-2">
                  <Button onClick={() => review(r.id, r.title, "verified")}>تأكيد التحقق</Button>
                  <Button variant="secondary" onClick={() => review(r.id, r.title, "rejected")}>
                    رفض النسخة
                  </Button>
                </div>
              )}
              {canEdit && !protectedKind(r.kind) && (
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
      {adding && (
        <UploadDialog
          canSign={canSign}
          contracts={contracts}
          onSaved={setFilter}
          projectId={projectId}
          onClose={() => setAdding(false)}
        />
      )}
    </Card>
  );
}

function UploadDialog({
  projectId,
  onClose,
  canSign,
  contracts,
  onSaved,
}: Pick<Props, "projectId" | "canSign" | "contracts"> & {
  onSaved: (kind: string) => void;
  onClose: () => void;
}) {
  const [reference, setReference] = useState("");
  const [docId, setDocId] = useState("");
  const qc = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<string>("progress");
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const signed = protectedKind(kind);
  const contract = signed ? contracts.find((d) => d.id === docId) : undefined;
  const pick = (f: File | null) => {
    setFile(f);
    setError(null);
    if (f && !title) setTitle(f.name.replace(/\.[^.]+$/, ""));
  };
  const save = async () => {
    if (!file) return setError("اختاروا الملف");
    if (!title.trim()) return setError("اكتبوا عنوان الملف");
    if (!file.size) return setError("الملف فارغ.");
    if (
      signed &&
      (!date || (!contract && !reference.trim()) || !file.name.toLowerCase().endsWith(".pdf"))
    )
      return setError("اختر ملف PDF وتاريخ التوقيع وعقدًا معتمدًا أو رقم العقد الخارجي.");
    if (file.size > MAX_REPORT_BYTES) return setError(ERRORS.too_large ?? "");
    setBusy(true);
    setError(null);
    try {
      await uploadReport(projectId, file, {
        title: title.trim(),
        kind,
        date,
        note: note.trim(),
        reference: contract ? "" : reference.trim(),
        documentId: contract?.id ?? "",
        documentVersion: String(contract?.version ?? 0),
      });
      await qc.invalidateQueries({ queryKey: reportsKey(projectId) });
      onSaved(kind);
      onClose();
    } catch (e) {
      const code = e instanceof ApiError ? String((e.body as { error?: string })?.error ?? "") : "";
      setError(ERRORS[code] ?? "تعذّر رفع الملف");
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(v) => !v && onClose()}
      title="رفع ملف"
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
        <Field
          label="الملف"
          hint={
            signed
              ? "الأصل بصيغة PDF حتى 15 ميغابايت. يُحفظ دون حذف وينتظر تحقق شخص آخر."
              : "PDF أو Word (docx) أو Excel (xlsx) أو صورة، حتى 15 ميغابايت"
          }
        >
          <Input
            type="file"
            accept={signed ? ".pdf" : ACCEPT}
            onChange={(e) => pick(e.target.files?.[0] ?? null)}
          />
        </Field>
        <Field label="العنوان">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="النوع">
            <Select value={kind} onChange={(e) => setKind(e.target.value)}>
              {REPORT_KINDS.filter((k) => canSign || !protectedKind(k)).map((k) => (
                <option key={k} value={k}>
                  {REPORT_KIND_LABELS[k]}
                </option>
              ))}
            </Select>
          </Field>
          <Field label={signed ? "تاريخ التوقيع" : "تاريخ الملف (اختياري)"}>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} dir="ltr" />
          </Field>
        </div>
        {signed && (
          <Field label="العقد المعتمد">
            <Select value={docId} onChange={(e) => setDocId(e.target.value)}>
              <option value="">مرجع خارجي</option>
              {contracts.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.number} · {d.title}
                </option>
              ))}
            </Select>
          </Field>
        )}
        {!contract && (
          <Field label={signed ? "رقم العقد الخارجي" : "المرجع (اختياري)"}>
            <Input
              value={reference}
              maxLength={120}
              onChange={(e) => setReference(e.target.value)}
            />
          </Field>
        )}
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

import { BALANCE_DEFS, execOverrun } from "@buad/domain";
import { CATEGORY_LABELS, entryInput, VAT_EXTRACT_PCT } from "@buad/schema/finance";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";
import {
  Badge,
  Button,
  confirmAction,
  Dialog,
  DialogActions,
  Field,
  Input,
  Notice,
  Select,
  Tabs,
  Textarea,
  toast,
} from "../../components/ui";
import { ApiError, sar, today } from "../../lib/format";
import { useCan } from "../../session";
import { vatSettingsQuery } from "../finance-overview/vat-api";
import { uploadImage } from "../org/OrgSettings";
import { type Entry, type Finance, financeApi, financeKey } from "./api";
import { type TaxInvoiceForm, TaxInvoiceSection } from "./TaxInvoiceSection";

type Form = z.input<typeof entryInput>;
const BUILTIN = [
  "salary",
  "logistics",
  "materials",
  "other",
  "exec",
  "mkt",
  "cashback",
  "cf",
  "vat",
];
const msg: Record<string, string> = {
  required: "الوصف مطلوب",
  amount_positive: "المبلغ يجب أن يكون أكبر من صفر",
};

/** Add or edit an entry (v1 «إضافة قيد مالي»), with the «من الاتفاقية» tab for contract items. */
export function EntryDialog({
  open,
  onOpenChange,
  projectId,
  fin,
  existing,
  startTab = "new",
  projectName,
  preset,
  onSettings,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  projectId: string;
  fin: Finance;
  existing?: Entry;
  startTab?: "new" | "agreement";
  /** Shown in the title when the dialog is opened away from the project (e.g. from a client card). */
  projectName?: string;
  /** Prefills a new entry (e.g. classifying a project's unclassified amount as an expense). */
  preset?: Partial<Form>;
  /** Opens the project's contract settings; without it that way out of an overrun is not offered. */
  onSettings?: () => void;
}) {
  const qc = useQueryClient();
  const api = financeApi(projectId);
  const [tab, setTab] = useState<"new" | "agreement">(startTab);
  const [error, setError] = useState<string | null>(null);
  const defaults: Form = existing
    ? {
        date: existing.date,
        description: existing.description,
        cat: existing.cat,
        type: existing.type,
        amount: existing.amount / 100,
        profitMargin: existing.profitMargin,
        profitMarginType: existing.profitMarginType,
        status: existing.status,
        note: existing.note,
        cfKind: existing.cfKind ?? "",
        assetId: existing.assetId ?? "",
        fromProfit: (existing.fromProfit ?? 0) / 100,
      }
    : {
        date: today(),
        description: "",
        cat: "other",
        type: "expense",
        amount: 0,
        profitMargin: 0,
        profitMarginType: "pct",
        status: "",
        note: "",
        cfKind: "",
        assetId: "",
        fromProfit: 0,
        ...preset,
      };
  const f = useForm<Form>({ resolver: zodResolver(entryInput), values: defaults });
  const [hasProfit, setHasProfit] = useState(!!existing?.profitMargin);
  // «له فاتورة ضريبية»: independent of the profit margin above (the old 13.043% option).
  const [ti, setTi] = useState<TaxInvoiceForm | null>(
    existing?.taxInvoice
      ? {
          vatAmount: String(existing.vatAmount / 100),
          vatEdited: true,
          supplierName: existing.supplierName,
          supplierVatNo: existing.supplierVatNo,
          invoiceNo: existing.invoiceNo,
          invoiceDate: existing.invoiceDate,
        }
      : null,
  );
  const rate = useQuery(vatSettingsQuery).data?.rate ?? 15;
  const type = f.watch("type");
  const e = f.formState.errors;

  // Above «المتبقي للتنفيذ»: a warning with ways out, never a stop.
  const [way, setWay] = useState<OverrunWay>("note");
  const cat = f.watch("cat") ?? "other";
  const kept = Number(f.watch("fromProfit")) || 0;
  // The agreed fee and marketing arrive as zero for someone who may not see profit.
  const over =
    type === "expense" && !(fin.profitHidden && (cat === "exec" || cat === "mkt"))
      ? execOverrun(
          fin,
          {
            type,
            cat,
            amount: Math.round((Number(f.watch("amount")) || 0) * 100),
            status: f.watch("status"),
            fromProfit: Math.round(kept * 100),
          },
          existing?.id,
        )
      : 0;

  const close = (v: boolean) => {
    if (!v) {
      setError(null);
      setTab(startTab);
      f.reset(defaults);
    }
    onOpenChange(v);
  };
  const apply = (res: Finance) => qc.setQueryData(financeKey(projectId), res);

  const save = f.handleSubmit(async (v) => {
    setError(null);
    const taxInvoice =
      v.type === "expense" && ti
        ? {
            vatAmount: ti.vatEdited ? Number(ti.vatAmount) || 0 : undefined,
            supplierName: ti.supplierName,
            supplierVatNo: ti.supplierVatNo,
            invoiceNo: ti.invoiceNo,
            invoiceDate: ti.invoiceDate || v.date || "",
          }
        : existing?.taxInvoice
          ? null // removed
          : undefined;
    const body = {
      ...v,
      profitMargin: hasProfit ? v.profitMargin : 0,
      taxInvoice,
      // The part above what is left, borne by the company: the rest stays on execution.
      fromProfit: over && way === "profit" ? Math.min(kept + over, Number(v.amount)) : kept,
      // Saved above the budget without a word: the entry says so itself.
      note: over && way === "note" && !v.note?.trim() ? overrunNote(over) : v.note,
    };
    try {
      apply(existing ? await api.updateEntry(existing.id, body) : await api.addEntry(body));
      toast(existing ? "حُفظ القيد" : "أُضيف القيد");
      close(false);
      if (over && way === "settings") onSettings?.();
    } catch {
      setError("تعذّر الحفظ، حاولوا مرة أخرى");
    }
  });
  const remove = async () => {
    if (
      !existing ||
      !(await confirmAction({ title: "حذف هذا القيد؟", action: "حذف القيد", danger: true }))
    )
      return;
    apply(await api.deleteEntry(existing.id));
    close(false);
  };
  const registerAll = async () => {
    setError(null);
    try {
      apply(await api.registerAllAgreement());
    } catch {
      setError("تعذّر التسجيل");
    }
  };
  const register = async (item: string) => {
    setError(null);
    try {
      apply(await api.registerAgreement(item));
    } catch (x) {
      setError(
        x instanceof ApiError && x.body.error === "zero_amount"
          ? "قيمة هذا البند صفر"
          : "تعذّر التسجيل",
      );
    }
  };

  // Categories shown for the chosen type: custom ones respect their income/expense setting.
  const custom = fin.categories.filter((c) => c.type === "both" || c.type === type);
  const budgetCats = fin.budget.filter((b) => b.name && b.amount > 0);
  const registered = new Set(fin.entries.filter((x) => x.source === "agreement").map((x) => x.cat));
  const s = fin.summary;
  const agreement = [
    { item: "exec", label: "أتعاب التنفيذ", amount: s.execAmt, kind: "دخل", always: true },
    { item: "cf", label: "ضريبة القيمة المضافة", amount: s.cfAmt, kind: "مصروف" },
    { item: "mkt", label: "التسويق", amount: s.mkt, kind: "مصروف" },
    { item: "cashback", label: "كاش باك", amount: s.cb, kind: "مصروف" },
  ].filter((a) => a.always || a.amount > 0);

  return (
    <Dialog
      open={open}
      onOpenChange={close}
      dirty={f.formState.isDirty}
      title={
        (existing ? "تعديل القيد" : "إضافة قيد مالي") + (projectName ? ` · ${projectName}` : "")
      }
      wide
    >
      {!existing && (
        <Tabs
          items={[
            { to: "", label: "بند جديد", active: tab === "new", onClick: () => setTab("new") },
            {
              to: "",
              label: "من الاتفاقية",
              active: tab === "agreement",
              onClick: () => setTab("agreement"),
            },
          ]}
        />
      )}
      {error && <Notice>{error}</Notice>}
      {tab === "agreement" && !existing ? (
        <>
          {agreement.some((a) => !registered.has(a.item) && a.amount > 0) && (
            <div className="mb-3 flex items-center justify-between gap-3 rounded-lg bg-brand-soft/60 px-3 py-2 text-sm">
              <span>سجّلوا كل بنود الاتفاقية غير المسجلة بنقرة واحدة.</span>
              <Button onClick={registerAll}>تسجيل الكل</Button>
            </div>
          )}
          <table className="w-full text-sm">
            <thead className="border-b text-right text-xs text-muted">
              <tr>
                <th className="p-2 font-medium">البند</th>
                <th className="p-2 font-medium">المبلغ</th>
                <th className="p-2 font-medium">النوع</th>
                <th className="p-2" />
              </tr>
            </thead>
            <tbody>
              {[
                ...agreement.map((a) => ({
                  key: a.item,
                  label: a.label,
                  amount: a.amount,
                  kind: a.kind,
                })),
                ...budgetCats.map((b) => ({
                  key: `bdg_${b.id}`,
                  label: b.name,
                  amount: b.amount / 100,
                  kind: "مصروف",
                })),
              ].map((r) => (
                <tr key={r.key} className="border-b last:border-0">
                  <td className="p-2">{r.label}</td>
                  <td className="p-2" dir="ltr">
                    {sar(r.amount)}
                  </td>
                  <td className="p-2">
                    <Badge tone={r.kind === "دخل" ? "green" : "amber"}>{r.kind}</Badge>
                  </td>
                  <td className="p-2 text-left">
                    {registered.has(r.key) ? (
                      <Badge tone="blue">✓ مسجّل</Badge>
                    ) : (
                      <Button onClick={() => register(r.key)} disabled={r.amount <= 0}>
                        تسجيل
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      ) : (
        <form onSubmit={save} className="space-y-4" noValidate>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="التاريخ">
              <Input type="date" {...f.register("date")} />
            </Field>
            <Field label="النوع">
              <Select {...f.register("type")}>
                <option value="expense">مصروف</option>
                <option value="income">دخل</option>
              </Select>
            </Field>
            <Field
              label="الوصف *"
              error={
                e.description?.message
                  ? (msg[e.description.message] ?? "قيمة غير صحيحة")
                  : undefined
              }
              className="sm:col-span-2"
            >
              <Input autoFocus {...f.register("description")} />
            </Field>
            <Field label="التصنيف">
              <Select {...f.register("cat")}>
                {/* VAT paid to ZATCA is not a project cost: kept only on entries that already use it. */}
                {BUILTIN.filter((k) => k !== "vat" || existing?.cat === "vat").map((k) => (
                  <option key={k} value={k}>
                    {CATEGORY_LABELS[k]}
                  </option>
                ))}
                {custom.length > 0 && (
                  <optgroup label="تصنيفات مخصصة">
                    {custom.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </optgroup>
                )}
                {budgetCats.length > 0 && (
                  <optgroup label="بنود الميزانية">
                    {budgetCats.map((b) => (
                      <option key={b.id} value={`bdg_${b.id}`}>
                        {b.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </Select>
            </Field>
            {f.watch("cat") === "cf" && (
              <Field
                label="ما هذا البند؟"
                hint="ضريبة العقد المحجوزة للهيئة تظهر في صفحة الضريبة، ولا تُعدّ تكلفة"
              >
                <Select {...f.register("cfKind")}>
                  <option value="">لم يُحدد بعد</option>
                  <option value="vat">ضريبة العقد المحجوزة للهيئة</option>
                  <option value="fee">رسوم فعلية (منصات، تحويلات…)</option>
                </Select>
              </Field>
            )}
            <Field label="المبلغ (ر.س) *" error={e.amount ? msg.amount_positive : undefined}>
              <Input
                type="number"
                inputMode="decimal"
                min={0}
                step="0.01"
                dir="ltr"
                {...f.register("amount")}
              />
            </Field>
            <Field label="الحالة">
              <Select {...f.register("status")}>
                <option value="">—</option>
                <option value="paid">مدفوع</option>
                <option value="pending">معلق</option>
                <option value="cancelled">ملغي</option>
              </Select>
            </Field>
            <label className="flex items-center gap-2 self-end pb-2.5 text-sm">
              <input
                type="checkbox"
                checked={hasProfit}
                onChange={(ev) => setHasProfit(ev.target.checked)}
                className="size-4 accent-[var(--color-brand)]"
              />
              يحتوي على ربح
            </label>
            {hasProfit && (
              <div className="grid grid-cols-[1fr_auto] items-end gap-2 sm:col-span-2">
                <Field label="هامش الربح">
                  <Input
                    type="number"
                    min={0}
                    step="0.001"
                    dir="ltr"
                    {...f.register("profitMargin")}
                  />
                </Field>
                <Select
                  aria-label="نوع هامش الربح"
                  {...f.register("profitMarginType")}
                  className="w-auto"
                >
                  <option value="pct">%</option>
                  <option value="fixed">مبلغ ثابت</option>
                </Select>
                <Button
                  variant="ghost"
                  className="col-span-2 justify-self-start"
                  onClick={() => {
                    f.setValue("profitMargin", VAT_EXTRACT_PCT);
                    f.setValue("profitMarginType", "pct");
                  }}
                >
                  احتساب نسبة الضريبة {VAT_EXTRACT_PCT}%
                </Button>
              </div>
            )}
          </div>
          {type === "expense" && (
            <TaxInvoiceSection
              value={ti}
              onChange={setTi}
              amount={Number(f.watch("amount")) || 0}
              rate={rate}
            />
          )}
          <ReceiptFile
            assetId={f.watch("assetId") ?? ""}
            onChange={(id) => f.setValue("assetId", id, { shouldDirty: true })}
          />
          {kept > 0 && (
            <p className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
              <span>
                منه <b>{sar(kept)}</b> مخصوم من الربح
              </span>
              <Button
                variant="ghost"
                onClick={() => f.setValue("fromProfit", 0, { shouldDirty: true })}
              >
                إلغاء الخصم من الربح
              </Button>
            </p>
          )}
          {over > 0 && (
            <Overrun
              over={over}
              left={fin.summary.remainingExec}
              way={way}
              setWay={setWay}
              // The amount is only offered to someone who sees the profit it comes out of.
              profit={fin.profitHidden ? null : fin.summary.profit}
              settings={!!onSettings}
            />
          )}
          <Field label="ملاحظة">
            <Textarea rows={2} {...f.register("note")} />
          </Field>
          <div className="border-t pt-4">
            <DialogActions
              onCancel={() => close(false)}
              aside={
                existing && (
                  <Button variant="ghost" className="text-danger-ink" onClick={remove}>
                    حذف القيد
                  </Button>
                )
              }
            >
              <Button type="submit" disabled={f.formState.isSubmitting}>
                {existing ? "حفظ التعديل" : "إضافة القيد"}
              </Button>
            </DialogActions>
          </div>
        </form>
      )}
    </Dialog>
  );
}

type OverrunWay = "note" | "profit" | "settings";
const overrunNote = (over: number) => `تجاوز «${BALANCE_DEFS.exec.label}» بمبلغ ${sar(over)}`;

/**
 * This expense goes above «المتبقي للتنفيذ». Nothing is stopped or deducted by itself: the
 * person says how the difference is covered, or saves it with a note and settles it later.
 */
function Overrun({
  over,
  left,
  way,
  setWay,
  profit,
  settings,
}: {
  over: number;
  left: number;
  way: OverrunWay;
  setWay: (w: OverrunWay) => void;
  /** null = this person may not see the profit. */
  profit: number | null;
  settings: boolean;
}) {
  const ways: { id: OverrunWay; label: string; hint: string }[] = [
    { id: "note", label: "حفظ مع ملاحظة", hint: "يبقى التجاوز ظاهراً حتى تتم تسويته" },
    ...(profit !== null && profit > 0
      ? [
          {
            id: "profit" as const,
            label: `خصم ${sar(over)} من ربح المشروع`,
            hint:
              over > profit
                ? `أكبر من الربح الحالي ${sar(profit)}، فيصبح المشروع خاسراً`
                : `يصبح الربح ${sar(profit - over)} بدل ${sar(profit)}`,
          },
        ]
      : []),
    ...(settings
      ? [
          {
            id: "settings" as const,
            label: "حفظ ثم تعديل إعدادات المشروع",
            hint: "لتغيير قيمة الربح، أو رفع قيمة العقد إذا وافق العميل",
          },
        ]
      : []),
  ];
  return (
    <fieldset className="rounded-xl border border-warning-line bg-warning-soft p-3 text-sm">
      <legend className="sr-only">تجاوز {BALANCE_DEFS.exec.label}</legend>
      <p role="status" className="font-semibold">
        هذا المصروف يتجاوز «{BALANCE_DEFS.exec.label}» بمبلغ {sar(over)}
      </p>
      <p className="mt-1 text-xs text-muted">
        {BALANCE_DEFS.exec.label} الآن {sar(left)}. كيف تغطّون الفرق؟
      </p>
      <div className="mt-2 space-y-2">
        {ways.map((w) => (
          <label key={w.id} className="flex cursor-pointer items-start gap-2">
            <input
              type="radio"
              name="overrun"
              checked={way === w.id}
              onChange={() => setWay(w.id)}
              className="mt-1 size-4 accent-[var(--color-brand)]"
            />
            <span>
              {w.label}
              <span className="block text-xs text-muted">{w.hint}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** «الإيصال أو الفاتورة»: the paper behind the entry (PDF or image, up to 2MB), as for sales invoices. */
function ReceiptFile({ assetId, onChange }: { assetId: string; onChange: (id: string) => void }) {
  const can = useCan();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  if (!can("assets.edit") && !assetId) return null;
  return (
    <div>
      <p className="mb-1 text-sm font-medium">الإيصال أو الفاتورة (PDF أو صورة)</p>
      <div className="flex flex-wrap items-center gap-2">
        {can("assets.edit") && (
          <label className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border px-3 text-sm hover:bg-brand-soft">
            <FileText className="size-4" />
            {busy ? "جارٍ الرفع…" : assetId ? "استبدال الملف" : "رفع الملف"}
            <input
              type="file"
              accept="application/pdf,image/png,image/jpeg,image/webp"
              className="sr-only"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                setBusy(true);
                setErr("");
                try {
                  onChange((await uploadImage(file)).id);
                } catch {
                  setErr("تعذّر رفع الملف (PDF أو صورة حتى 2MB)");
                } finally {
                  setBusy(false);
                }
              }}
            />
          </label>
        )}
        {assetId && (
          <>
            <a
              href={`/api/assets/${assetId}`}
              target="_blank"
              rel="noreferrer"
              className="text-sm text-brand underline"
            >
              عرض المرفق
            </a>
            {can("assets.edit") && (
              <button
                type="button"
                className="text-sm text-muted underline"
                onClick={() => onChange("")}
              >
                إزالة
              </button>
            )}
          </>
        )}
      </div>
      {err && <p className="mt-1 text-xs text-danger-ink">{err}</p>}
    </div>
  );
}

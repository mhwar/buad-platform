import { summarize } from "@buad/domain";
import type { ContractDraft } from "@buad/schema/contract-draft";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Button, Card, Field, Input, Notice, Select } from "../../components/ui";
import { ApiError, ok, sar } from "../../lib/format";
import { FEE_ROWS } from "../finance/labels";
import { PROJECT_TYPE_LABELS } from "../labels";
import { send } from "../team/queries";

type Values = Required<ContractDraft>;
type Prep = {
  converted: boolean;
  saved: boolean;
  canFees: boolean;
  values: Partial<Values>;
};

const key = (id: string) => ["product-requests", "contract", id] as const;
const FEE_DEFAULTS = {
  execV: 0,
  execType: "pct",
  execBase: "gross",
  mktV: 0,
  mktType: "pct",
  mktBase: "gross",
  mktInternal: false,
  cbV: 0,
  cbType: "pct",
  cbBase: "gross",
  cfV: 0,
  cfType: "pct",
  cfBase: "net",
} as const;

/**
 * «تجهيز العقد»: the contract settings the project will start with once this opportunity is won
 * (the same ones «إعدادات العقد» holds in a project). Saved on the opportunity; nothing reaches the
 * books until the project is made. The contract value itself follows the agreed price.
 */
export function ContractPrep({
  id,
  canEdit,
  valueRiyals,
}: {
  id: string;
  canEdit: boolean;
  /** The opportunity's expected value (riyals), only to show how the agreement divides it. */
  valueRiyals: number;
}) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: key(id),
    queryFn: async () => ok<Prep>(await fetch(`/api/product-requests/${id}/contract`)),
  });
  const [d, setD] = useState<Partial<Values>>({});
  const [dirty, setDirty] = useState(false);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState("");

  useEffect(() => {
    if (q.data && !dirty) setD(q.data.values);
  }, [q.data, dirty]);

  if (q.isPending) return <Card className="h-64 animate-pulse" aria-busy />;
  if (!q.data) return <Card>تعذّر تحميل تجهيز العقد</Card>;
  const { converted, canFees } = q.data;
  const ro = !canEdit || converted;
  const set = <K extends keyof Values>(k: K, v: Values[K]) => {
    setD((x) => ({ ...x, [k]: v }));
    setDirty(true);
    setState("idle");
  };
  const num = (v: string) => (v === "" ? 0 : Number(v));
  const save = async () => {
    setState("saving");
    setError("");
    try {
      await send("PUT", `/api/product-requests/${id}/contract`, d);
      setDirty(false);
      setState("saved");
      await qc.invalidateQueries({ queryKey: key(id) });
    } catch (e) {
      const code = e instanceof ApiError ? String(e.body.error ?? "") : "";
      setError(
        code === "already_converted"
          ? "تحوّلت الفرصة إلى مشروع؛ عدّلوا إعدادات العقد من المشروع."
          : "تعذّر الحفظ، تحققوا من الاتصال والقيم المدخلة.",
      );
      setState("idle");
    }
  };

  const f = { ...FEE_DEFAULTS, ...d };
  const live = summarize({
    ctrl: {
      contractNo: "",
      contractDate: "",
      opCats: [],
      ...f,
      vatIncluded: d.vatIncluded ?? false,
      vatPct: d.vatPct ?? 15,
      contractValue: Math.round(valueRiyals * 100),
    },
    entries: [],
    budget: [],
  });

  return (
    <Card className="space-y-6">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="font-semibold">تجهيز العقد</h2>
          <p className="text-xs text-muted">
            ما تُجهّزه هنا ينتقل إلى المشروع عند فوز الفرصة. لا يدخل في المالية قبل ذلك.
          </p>
        </div>
        {!ro && (
          <Button onClick={save} disabled={!dirty || state === "saving"}>
            {state === "saving" ? "جارٍ الحفظ…" : state === "saved" && !dirty ? "حُفظ ✓" : "حفظ"}
          </Button>
        )}
      </div>
      {converted && (
        <Notice tone="blue">تحوّلت هذه الفرصة إلى مشروع. تُعدَّل إعدادات العقد من المشروع نفسه.</Notice>
      )}
      {error && <Notice>{error}</Notice>}

      <section aria-label="العقد والضريبة" className="grid gap-4 sm:grid-cols-2">
        <Field label="رقم العقد">
          <Input
            dir="ltr"
            value={d.contractNo ?? ""}
            disabled={ro}
            onChange={(e) => set("contractNo", e.target.value)}
          />
        </Field>
        <Field label="تاريخ العقد">
          <Input
            type="date"
            value={d.contractDate ?? ""}
            disabled={ro}
            onChange={(e) => set("contractDate", e.target.value)}
          />
        </Field>
        <div className="grid grid-cols-[1fr_auto] items-end gap-2">
          <Field label="نسبة الضريبة %">
            <Input
              type="number"
              min={0}
              max={100}
              step="0.01"
              dir="ltr"
              value={d.vatPct ?? 15}
              disabled={ro}
              onChange={(e) => set("vatPct", num(e.target.value))}
            />
          </Field>
          <label className="mb-2.5 flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={d.vatIncluded ?? false}
              disabled={ro}
              onChange={(e) => set("vatIncluded", e.target.checked)}
              className="size-4 accent-[var(--color-brand)]"
            />
            شامل الضريبة
          </label>
        </div>
        <Field label="نوع المشروع">
          <Select
            value={d.type ?? "other"}
            disabled={ro}
            onChange={(e) => set("type", e.target.value as Values["type"])}
          >
            {Object.entries(PROJECT_TYPE_LABELS).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="الموقع">
          <Input
            value={d.location ?? ""}
            disabled={ro}
            onChange={(e) => set("location", e.target.value)}
          />
        </Field>
        <Field label="استلام الدفعة">
          <Input
            type="date"
            value={d.payDate ?? ""}
            disabled={ro}
            onChange={(e) => set("payDate", e.target.value)}
          />
        </Field>
        <Field label="بداية المشروع">
          <Input
            type="date"
            value={d.startDate ?? ""}
            disabled={ro}
            onChange={(e) => set("startDate", e.target.value)}
          />
        </Field>
        <Field label="نهاية المشروع">
          <Input
            type="date"
            value={d.endDate ?? ""}
            disabled={ro}
            onChange={(e) => set("endDate", e.target.value)}
          />
        </Field>
      </section>

      {canFees ? (
        <section aria-label="بنود الاتفاقية">
          <h3 className="mb-3 text-sm font-semibold">بنود الاتفاقية</h3>
          <div className="space-y-3">
            {FEE_ROWS.map(({ key: k, label }) => {
              const v = `${k}V` as const;
              const t = `${k}Type` as const;
              const b = `${k}Base` as const;
              return (
                <div
                  key={k}
                  className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[1.3fr_1fr_1fr_1fr]"
                >
                  <Field label={label}>
                    <Input
                      type="number"
                      min={0}
                      step="0.01"
                      dir="ltr"
                      value={f[v]}
                      disabled={ro}
                      onChange={(e) => set(v, num(e.target.value))}
                    />
                  </Field>
                  <Select
                    aria-label={`نوع ${label}`}
                    value={f[t]}
                    disabled={ro}
                    onChange={(e) => set(t, e.target.value as "pct")}
                  >
                    <option value="pct">%</option>
                    <option value="fixed">مبلغ ثابت</option>
                  </Select>
                  <Select
                    aria-label={`أساس ${label}`}
                    value={f[b]}
                    disabled={ro || f[t] === "fixed"}
                    onChange={(e) => set(b, e.target.value as "net")}
                  >
                    <option value="net">من الصافي</option>
                    <option value="gross">من الإجمالي</option>
                  </Select>
                  {k === "mkt" ? (
                    <label className="mb-2.5 flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={f.mktInternal}
                        disabled={ro}
                        onChange={(e) => set("mktInternal", e.target.checked)}
                        className="size-4 accent-[var(--color-brand)]"
                      />
                      داخلي (يُضاف للأرباح)
                    </label>
                  ) : (
                    <span />
                  )}
                </div>
              );
            })}
          </div>
          {valueRiyals > 0 && (
            <div className="mt-5 rounded-xl bg-brand-soft/60 p-4 text-sm" aria-label="شريط الحساب">
              <p className="mb-2 text-xs text-muted">
                كيف تتوزع القيمة المتوقعة ({sar(valueRiyals)}) حسب هذه البنود:
              </p>
              <Row label="قيمة العقد الكاملة" value={live.grossTotal} strong />
              {live.execAmt > 0 && <Row sign="−" label="أتعاب التنفيذ" value={live.execAmt} />}
              {live.mkt > 0 && <Row sign="−" label="التسويق" value={live.mkt} />}
              {live.cb > 0 && <Row sign="−" label="كاش باك" value={live.cb} />}
              {live.cfAmt > 0 && <Row sign="−" label="رسوم إضافية" value={live.cfAmt} />}
              <div className="my-2 border-t border-brand/20" />
              <Row sign="=" label="المتاح للتنفيذ" value={live.available} strong />
            </div>
          )}
        </section>
      ) : (
        <p className="text-xs text-muted">
          بنود الاتفاقية (النسب والرسوم) تظهر لمن يملك تعديل المالية.
        </p>
      )}
    </Card>
  );
}

function Row({
  sign,
  label,
  value,
  strong,
}: {
  sign?: string;
  label: string;
  value: number;
  strong?: boolean;
}) {
  return (
    <div className={`flex items-center justify-between py-1 ${strong ? "font-semibold" : ""}`}>
      <span>
        <span className="inline-block w-4 text-muted">{sign}</span>
        {label}
      </span>
      <span dir="ltr">{sar(value)}</span>
    </div>
  );
}

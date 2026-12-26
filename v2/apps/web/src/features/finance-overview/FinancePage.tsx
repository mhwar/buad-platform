import {
  BALANCE_DEFS,
  BUDGET_DIFF_LABEL,
  BUDGET_DIFF_NOTE,
  execLabel,
  FIN_CLOSE_LABEL,
  finCloseLabel,
  HEADLINE_BALANCES,
} from "@buad/domain";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import {
  AlertTriangle,
  Briefcase,
  Building2,
  ClipboardCheck,
  FileBarChart2,
  FileSpreadsheet,
  Percent,
  PieChart,
  Users,
  Wallet,
} from "lucide-react";
import { useState } from "react";
import { DataTable } from "../../components/DataTable";
import { FilterBar } from "../../components/FilterBar";
import {
  Badge,
  Button,
  Card,
  Dialog,
  DialogActions,
  EmptyState,
  Input,
  Notice,
  PageHeader,
  Pills,
  Segmented,
  Select,
  Stamp,
} from "../../components/ui";
import { day, pct, sar } from "../../lib/format";
import { financeApi } from "../finance/api";
import { label, PROJECT_STATUS_LABELS } from "../labels";
import { FINANCE_TAB_OF } from "../more/tabs";
import { ReceivablesPage } from "../receivables/ReceivablesPage";
import { YearReview } from "../year-review/YearReview";
import {
  type Overview,
  type OverviewProject,
  overviewQuery,
  type Period,
  type PeriodChoice,
  resolvePeriod,
} from "./api";
import { downloadArchive } from "./archive";
import { BalanceTile } from "./BalanceTile";
import { CompanyTab } from "./CompanyTab";
import { MonthlyBars, RankBars } from "./charts";
import { FinanceChecks } from "./FinanceChecks";
import {
  BUDGET_DIFF_SECTION,
  budgetDiffRows,
  hasPeriod,
  isSettled,
  LIFETIME_NOTE,
  PENDING_INCOME_LABEL,
  PERIOD_EXPENSE_LABEL,
  unclassifiedOf,
} from "./overview-figures";
import { PartnersTab } from "./PartnersTab";
import { PeriodPicker } from "./PeriodPicker";
import { QuarterCentre } from "./QuarterCentre";
import { ReceiptProposals } from "./ReceiptProposals";
import { Tile } from "./Tile";
import { VatTab } from "./VatTab";

const route = getRouteApi("/finance");
type SortKey = "profit" | "margin" | "gross";
type Tab = "overview" | "receivables" | "vat" | "profit";

/** «المالية»: the organisation's money at a glance, then the detail behind every number. */
export function FinancePage() {
  const s = route.useSearch();
  const navigate = route.useNavigate();
  const choice: PeriodChoice = { preset: s.preset, year: s.year, q: s.q, from: s.from, to: s.to };
  const r = resolvePeriod(choice);
  const filters = { client: s.client, status: s.status };
  const period: Period = { ...r.period, ...filters };
  const tab: Tab = FINANCE_TAB_OF[s.tab ?? "overview"] ?? "overview";
  const q = useQuery({ ...overviewQuery(period), enabled: tab === "overview" });
  // The previous quarter/year, for ▲▼ on the headline numbers.
  const prevQ = useQuery({
    ...overviewQuery({ ...(r.prev ?? {}), ...filters }),
    enabled: tab === "overview" && !!r.prev,
  });
  const clients = useQuery({ ...overviewQuery({}), enabled: tab === "overview" });
  const clientOptions = [
    ...new Map((clients.data?.projects ?? []).map((p) => [p.clientId, p.clientName])).entries(),
  ];
  const set = (patch: Partial<typeof s>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const [sort, setSort] = useState<SortKey>("profit");

  const [archive, setArchive] = useState(false);
  const reportLink = (
    <>
      <Button
        variant="secondary"
        className="hidden sm:inline-flex"
        onClick={() => setArchive(true)}
      >
        <FileSpreadsheet className="size-4" /> أرشيف Excel
      </Button>
      <Link
        to="/finance/report"
        search={tab === "overview" ? period : { from: period.from, to: period.to }}
        className="inline-flex items-center gap-2 rounded-lg bg-brand px-3.5 py-2 text-sm font-semibold text-white transition hover:bg-brand-strong dark:text-canvas"
      >
        <FileBarChart2 className="size-4" /> التقرير المالي
      </Link>
    </>
  );

  return (
    <>
      <PageHeader
        title="المالية"
        subtitle="عقود الجهة وأرباحها ومصروفاتها والتزاماتها، ومالية الشركة والشركاء"
        actions={reportLink}
        moreActions={[
          {
            label: "أرشيف Excel",
            hint: "كل المشاريع والقيود",
            icon: <FileSpreadsheet />,
            onSelect: () => setArchive(true),
          },
        ]}
      />
      <FinanceChecks />
      <div className="mb-4">
        <Segmented<Tab>
          label="أقسام المالية"
          value={tab}
          onChange={(v) => set({ tab: v === "overview" ? undefined : v })}
          items={[
            { value: "overview", label: "نظرة عامة", icon: <Briefcase className="size-4" /> },
            { value: "receivables", label: "التحصيل", icon: <Wallet className="size-4" /> },
            { value: "vat", label: "الضريبة", icon: <Percent className="size-4" /> },
            { value: "profit", label: "الأرباح والتوزيع", icon: <PieChart className="size-4" /> },
          ]}
        />
      </div>

      {archive && <ArchiveDialog onClose={() => setArchive(false)} />}
      {tab === "vat" ? (
        <VatTab />
      ) : tab === "receivables" ? (
        <div className="space-y-6">
          <ReceiptProposals />
          <ReceivablesPage />
        </div>
      ) : tab === "profit" ? (
        <ProfitTab
          year={s.py ?? new Date().getFullYear()}
          q={s.pq ?? 0}
          onChange={(py, pq) => set({ py, pq })}
        />
      ) : (
        <div className="space-y-10">
          <YearReview
            year={s.year ?? new Date().getFullYear()}
            onYear={(y) => set({ year: y === new Date().getFullYear() ? undefined : y })}
          />
          <section aria-labelledby="projects-profit" className="space-y-4">
            <h2 id="projects-profit" className="text-lg font-bold">
              ربحية المشاريع
            </h2>
            <FilterBar
              leading={
                <PeriodPicker
                  value={choice}
                  onChange={(c) =>
                    set({ preset: c.preset, year: c.year, q: c.q, from: c.from, to: c.to })
                  }
                />
              }
              fields={[
                {
                  key: "client",
                  label: "العميل",
                  value: s.client ?? "",
                  allLabel: "كل العملاء",
                  options: clientOptions.map(([id, name]) => ({ value: id, label: name })),
                },
                {
                  key: "status",
                  label: "الحالة",
                  value: s.status ?? "",
                  allLabel: "كل الحالات",
                  options: Object.entries(PROJECT_STATUS_LABELS).map(([k, l]) => ({
                    value: k,
                    label: l,
                  })),
                },
              ]}
              onChange={(k, v) => set({ [k]: v || undefined })}
            />
            {q.isPending ? (
              <div className="h-64 animate-pulse rounded-2xl bg-slate-200 dark:bg-slate-800" />
            ) : q.isError || !q.data ? (
              <EmptyState
                title="تعذّر تحميل المالية"
                action={<Button onClick={() => q.refetch()}>إعادة المحاولة</Button>}
              />
            ) : q.data.totals.projects === 0 ? (
              <EmptyState
                title="لا مشاريع في هذه الفترة"
                text="يدخل المشروع الفترة بتاريخ أول مبلغ استُلم منه (أو تاريخ عقده أو بدايته). جرّبوا «كل الفترات»."
              />
            ) : (
              <Dashboard
                data={q.data}
                prev={r.prev ? prevQ.data : undefined}
                prevLabel={r.prevLabel}
                sort={sort}
                setSort={setSort}
              />
            )}
          </section>
        </div>
      )}
    </>
  );
}

/**
 * «الأرباح والتوزيع»: one period at the top (a year, or one of its quarters) drives every part —
 * realized profit and its stamps, the company's own income and expenses, the distributions.
 * The balances above stay «since the start».
 */
function ProfitTab({
  year,
  q,
  onChange,
}: {
  year: number;
  q: number;
  onChange: (year: number, q: number) => void;
}) {
  const range = q
    ? {
        from: `${year}-${String((q - 1) * 3 + 1).padStart(2, "0")}-01`,
        to: new Date(Date.UTC(year, q * 3, 0)).toISOString().slice(0, 10),
      }
    : { from: `${year}-01-01`, to: `${year}-12-31` };
  const years = Array.from({ length: 4 }, (_, i) => new Date().getFullYear() - i);
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center gap-2" aria-label="فترة الأرباح">
        <Select
          aria-label="السنة"
          value={year}
          onChange={(e) => onChange(Number(e.target.value), q)}
          className="w-auto"
        >
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
        </Select>
        <Segmented
          inline
          label="الفترة"
          value={String(q)}
          onChange={(v) => onChange(year, Number(v))}
          items={[0, 1, 2, 3, 4].map((n) => ({
            value: String(n),
            label: n ? `ر${n}` : "السنة كاملة",
          }))}
        />
      </div>
      <QuarterCentre year={year} q={q} onQuarter={(n) => onChange(year, n)} />
      <section aria-labelledby="company-ledger" className="space-y-3">
        <h2 id="company-ledger" className="text-lg font-bold">
          إيرادات الشركة ومصروفاتها
        </h2>
        <p className="text-sm text-muted">
          ما يدخل الشركة ويخرج منها خارج المشاريع في الفترة؛ صافيه يدخل في الربح القابل للتوزيع.
        </p>
        <CompanyTab period={range} />
      </section>
      <section aria-labelledby="partners-dist" className="space-y-3">
        <h2 id="partners-dist" className="text-lg font-bold">
          الشركاء والتوزيعات
        </h2>
        <PartnersTab range={range} />
      </section>
    </div>
  );
}

export function Dashboard({
  data,
  prev,
  prevLabel,
  sort,
  setSort,
}: {
  data: Overview;
  prev?: Overview;
  prevLabel?: string;
  sort: SortKey;
  setSort: (k: SortKey) => void;
}) {
  const t = data.totals;
  const obligations = data.obligations.pending.length + data.obligations.unregistered.length;
  // Expected in, so listed apart and never added to the obligations.
  const pendingIncome = data.obligations.pendingIncome ?? [];
  const diffs = budgetDiffRows(data.projects);
  const settledCount = data.projects.filter(isSettled).length;
  // The period of the figures on screen (the response's own, not the one being loaded).
  const inPeriod = hasPeriod(data.period ?? {});
  const execOpen = t.execOpen ?? 0;
  const unclassified = t.unclassified ?? t.remaining ?? 0;
  return (
    <div className="space-y-6">
      {data.quality.length > 0 && <QualityCard items={data.quality} />}
      {/* Eight tiles: full rows in two columns and in four. */}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Tile
          title="قيمة العقود (شامل الضريبة)"
          value={sar(t.gross)}
          sub={`${t.projects} مشروع · ضريبة ${sar(t.vat)}${t.withoutFinance ? ` · ${t.withoutFinance} بلا مالية` : ""}`}
          delta={prev && { now: t.gross, prev: prev.totals.gross, label: prevLabel }}
        />
        <Tile
          title="صافي الربح"
          value={sar(t.profit)}
          sub={`هامش ${pct(t.margin)}`}
          tone={t.profit > 0 ? "good" : undefined}
          delta={prev && { now: t.profit, prev: prev.totals.profit, label: prevLabel }}
        />
        <Tile
          title="المستلم من العملاء"
          value={sar(t.received)}
          sub="بتاريخ وصوله للبنك"
          delta={prev && { now: t.received, prev: prev.totals.received, label: prevLabel }}
        />
        <Tile
          title="المصروفات"
          value={sar(t.spent)}
          sub={inPeriod ? "مصروفات المشاريع المدرجة لكامل عمرها" : undefined}
          delta={
            prev && { now: t.spent, prev: prev.totals.spent, label: prevLabel, lowerIsBetter: true }
          }
        />
        {/* What is left to receive and what is left to spend: never added. The third is under review. */}
        <BalanceTile
          title={BALANCE_DEFS.owed.plural}
          value={sar(t.owed ?? 0)}
          sub="رصيد تحصيل: ما لم يُستلم بعد من العقود"
          formula={BALANCE_DEFS.owed.formula}
          note={BALANCE_DEFS.owed.note}
        />
        <BalanceTile
          title={BALANCE_DEFS.exec.plural}
          value={sar(execOpen)}
          sub={
            settledCount
              ? `رصيد ميزانية التنفيذ · لا يشمل ${settledCount} مشروع مقفل أو ملغى`
              : "رصيد ميزانية التنفيذ"
          }
          tone={execOpen < 0 ? "bad" : undefined}
          formula={BALANCE_DEFS.exec.formula}
          note={BALANCE_DEFS.exec.note}
        />
        <Tile
          title="التزامات قائمة"
          value={sar(t.pending + t.unregistered)}
          sub={`${obligations} بند: مصروفات لم تُدفع وبنود اتفاقية غير مسجّلة`}
          tone={obligations ? "warn" : undefined}
        />
        <Tile
          title={PENDING_INCOME_LABEL}
          value={sar(t.pendingIncome ?? 0)}
          sub="لنا ولم يصل بعد · لا يدخل في الالتزامات"
        />
      </div>
      {inPeriod && <p className="text-xs text-muted">{LIFETIME_NOTE}</p>}

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <h2 className="mb-3 font-semibold">الحركة الشهرية</h2>
          <MonthlyBars data={data.monthly} />
          {inPeriod && (
            <p className="mt-3 text-xs text-muted">
              {PERIOD_EXPENSE_LABEL}: <b className="text-ink">{sar(t.periodExpense ?? 0)}</b> · دخل
              قيود الفترة: <b className="text-ink">{sar(t.periodIncome ?? 0)}</b>
            </p>
          )}
        </Card>
        <Card>
          <h2 className="mb-3 font-semibold">المصروفات حسب التصنيف</h2>
          <RankBars data={data.categories.slice(0, 8)} color="var(--color-series-2)" />
          {inPeriod && (
            <p className="mt-3 text-xs text-muted">
              {PERIOD_EXPENSE_LABEL}: <b className="text-ink">{sar(t.periodExpense ?? 0)}</b>
              {data.categories.length > 8 && ` · تُعرض أعلى 8 تصنيفات من ${data.categories.length}`}
            </p>
          )}
        </Card>
      </div>

      <Card className="p-0">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-5">
          <h2 className="font-semibold">ربحية المشاريع</h2>
          <p className="text-xs text-muted">رتّب بالنقر على رأس العمود</p>
        </div>
        <BalanceLegend />
        <div className="mt-4">
          <DataTable
            caption="ربحية المشاريع"
            rows={data.projects}
            initialSort={{ key: "profit", dir: "desc" }}
            rowKey={(p) => p.id}
            // On a phone: contract, profit, margin, then the two balances.
            cardFields={5}
            columns={[
              {
                key: "name",
                header: "المشروع",
                primary: true,
                sort: (p) => p.name,
                cell: (p) => (
                  <>
                    <FinanceLink id={p.id} name={p.name} />
                    <span className="block text-xs text-muted">
                      <span dir="ltr">{p.number}</span> · {p.clientName} ·{" "}
                      {label(PROJECT_STATUS_LABELS, p.status)}
                      {/* Execution status and financial close, side by side: two different things. */}
                      {" · "}
                      {p.closed ? (
                        <Stamp kind="closed">{finCloseLabel(true)}</Stamp>
                      ) : (
                        <span title={FIN_CLOSE_LABEL}>{finCloseLabel(false)}</span>
                      )}
                      {!p.hasFinance && <span className="text-warning-ink"> · بلا مالية</span>}
                    </span>
                  </>
                ),
              },
              {
                key: "gross",
                header: "قيمة العقد",
                numeric: true,
                sort: (p) => p.gross,
                cell: (p) => sar(p.gross),
              },
              {
                key: "spent",
                header: "المصروف",
                numeric: true,
                sort: (p) => p.spent,
                cell: (p) => sar(p.spent),
                hideOnCard: true,
              },
              {
                key: "profit",
                header: "صافي الربح",
                numeric: true,
                sort: (p) => p.profit,
                cell: (p) => <span className="font-semibold">{sar(p.profit)}</span>,
              },
              {
                key: "margin",
                header: "الهامش",
                numeric: true,
                sort: (p) => p.margin,
                cell: (p) => pct(p.margin),
              },
              {
                key: "owed",
                header: BALANCE_DEFS.owed.label,
                numeric: true,
                sort: (p) => p.owed ?? 0,
                cell: (p) => sar(p.owed ?? 0),
              },
              {
                key: "exec",
                header: BALANCE_DEFS.exec.label,
                numeric: true,
                sort: (p) => p.execOpen ?? 0,
                // A closed or cancelled project needs nothing more: its difference is listed below.
                cell: (p) =>
                  isSettled(p) ? (
                    <span className="text-muted" title={BUDGET_DIFF_NOTE}>
                      —
                    </span>
                  ) : (
                    <span className={(p.execOpen ?? 0) < 0 ? "text-danger-ink" : ""}>
                      {sar(p.execOpen ?? 0)}
                    </span>
                  ),
              },
            ]}
          />
        </div>
      </Card>

      <ReviewOnly projects={data.projects} total={unclassified} />

      {diffs.length > 0 && (
        <Card>
          <h2 className="mb-1 font-semibold">{BUDGET_DIFF_SECTION}</h2>
          <p className="mb-4 text-xs text-muted">{BUDGET_DIFF_NOTE}</p>
          <ul className="divide-y rounded-lg border text-sm">
            {diffs.map((p) => (
              <li key={p.id} className="flex items-center gap-3 p-3">
                <span className="min-w-0 flex-1">
                  <FinanceLink id={p.id} name={p.name} />
                  <span className="block text-xs text-muted">
                    {label(PROJECT_STATUS_LABELS, p.status)} · {finCloseLabel(!!p.closed)} ·{" "}
                    {execLabel(true, p.budgetDiff)}
                  </span>
                </span>
                {/* Negative = spent above the execution budget. */}
                <span
                  className={`font-semibold tabular-nums ${p.budgetDiff < 0 ? "text-warning-ink" : ""}`}
                >
                  {sar(p.budgetDiff)}
                </span>
              </li>
            ))}
            <li className="flex items-center justify-between gap-3 bg-canvas/60 p-3 font-semibold">
              <span>الإجمالي</span>
              <span className="tabular-nums">{sar(t.budgetDiff ?? 0)}</span>
            </li>
          </ul>
        </Card>
      )}

      <div className="grid gap-6 xl:grid-cols-3">
        <Card>
          <h2 className="mb-3 font-semibold">العملاء حسب قيمة العقود</h2>
          <RankBars
            data={data.clients.slice(0, 8).map((c) => ({ label: c.name, amount: c.gross }))}
          />
        </Card>
        <Card className="xl:col-span-2">
          <h2 className="mb-1 font-semibold">الالتزامات والمستحقات</h2>
          <p className="mb-4 text-xs text-muted">
            مصروفات معلّقة لم تُدفع، وبنود في الاتفاقية لم تُسجَّل في مالية مشروعها بعد (ومنها أتعاب
            التنفيذ، وهي للجهة نفسها لا لطرف آخر).
          </p>
          {obligations === 0 ? (
            <p className="py-6 text-center text-sm text-muted">لا التزامات قائمة ✓</p>
          ) : (
            <ul className="divide-y rounded-lg border text-sm">
              {data.obligations.unregistered.map((u) => (
                <li key={`${u.projectId}-${u.item}`} className="flex items-center gap-3 p-3">
                  <AlertTriangle className="size-4 shrink-0 text-warning-ink" />
                  <span className="min-w-0 flex-1">
                    <span className="font-medium">{u.item}</span> غير مسجّل ·{" "}
                    <FinanceLink id={u.projectId} name={u.projectName} />
                  </span>
                  <span className="font-semibold">{sar(u.amount)}</span>
                </li>
              ))}
              {data.obligations.pending.map((p, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: entries listed once
                <li key={i} className="flex items-center gap-3 p-3">
                  <Badge tone="amber">معلّق</Badge>
                  <span className="min-w-0 flex-1">
                    {p.description} · <FinanceLink id={p.projectId} name={p.projectName} />
                    <span className="block text-xs text-muted">{day(p.date)}</span>
                  </span>
                  <span className="font-semibold">{sar(p.amount)}</span>
                </li>
              ))}
            </ul>
          )}
          {pendingIncome.length > 0 && (
            <section aria-labelledby="pending-income" className="mt-5">
              <h3 id="pending-income" className="mb-1 text-sm font-semibold">
                {PENDING_INCOME_LABEL}
              </h3>
              <p className="mb-2 text-xs text-muted">
                قيود دخل معلّقة: مال متوقَّع دخوله، فلا يُجمع مع الالتزامات.
              </p>
              <ul className="divide-y rounded-lg border text-sm">
                {pendingIncome.map((p, i) => (
                  <li key={i} className="flex items-center gap-3 p-3">
                    <Badge tone="blue">دخل معلّق</Badge>
                    <span className="min-w-0 flex-1">
                      {p.description} · <FinanceLink id={p.projectId} name={p.projectName} />
                      <span className="block text-xs text-muted">{day(p.date)}</span>
                    </span>
                    <span className="font-semibold">{sar(p.amount)}</span>
                  </li>
                ))}
                <li className="flex items-center justify-between gap-3 bg-canvas/60 p-3 font-semibold">
                  <span>الإجمالي</span>
                  <span className="tabular-nums">{sar(t.pendingIncome ?? 0)}</span>
                </li>
              </ul>
            </section>
          )}
        </Card>
      </div>
    </div>
  );
}

/**
 * Contract money with no entry of any kind yet, project by project: a bookkeeping check, closed
 * until asked for, and never a tile beside the balances people decide with.
 */
function ReviewOnly({ projects, total }: { projects: OverviewProject[]; total: number }) {
  const d = BALANCE_DEFS.unclassified;
  const rows = projects
    .filter((p) => Math.abs(unclassifiedOf(p)) > 0.5)
    .sort((a, b) => unclassifiedOf(b) - unclassifiedOf(a));
  if (!rows.length) return null;
  return (
    <Card>
      <details className="text-sm">
        <summary className="cursor-pointer font-semibold">للمراجعة: {d.plural}</summary>
        <p className="mt-2 mb-4 text-xs text-muted">
          {d.formula}. {d.note}
        </p>
        <ul className="divide-y rounded-lg border">
          {rows.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 p-3">
              <FinanceLink id={p.id} name={p.name} />
              <span
                className={`font-semibold tabular-nums ${unclassifiedOf(p) < 0 ? "text-danger-ink" : ""}`}
              >
                {sar(unclassifiedOf(p))}
              </span>
            </li>
          ))}
          <li className="flex items-center justify-between gap-3 bg-canvas/60 p-3 font-semibold">
            <span>الإجمالي</span>
            <span className="tabular-nums">{sar(total)}</span>
          </li>
        </ul>
      </details>
    </Card>
  );
}

/** The names behind the table's balance columns, one tap away (the names come from the domain). */
function BalanceLegend() {
  return (
    <details className="px-5 pt-2 text-xs">
      <summary className="cursor-pointer text-brand">تعريف الرصيدين و{FIN_CLOSE_LABEL}</summary>
      <dl className="mt-2 space-y-2">
        {HEADLINE_BALANCES.map((k) => (
          <div key={k}>
            <dt className="font-semibold">{BALANCE_DEFS[k].label}</dt>
            <dd className="text-muted">
              {BALANCE_DEFS[k].formula}. {BALANCE_DEFS[k].note}
            </dd>
          </div>
        ))}
        <div>
          <dt className="font-semibold">{BUDGET_DIFF_LABEL}</dt>
          <dd className="text-muted">{BUDGET_DIFF_NOTE}</dd>
        </div>
        <div>
          <dt className="font-semibold">{FIN_CLOSE_LABEL}</dt>
          <dd className="text-muted">
            حالة مستقلة عن حالة التنفيذ: «{label(PROJECT_STATUS_LABELS, "completed")}» لا تعني «
            {finCloseLabel(true)}».
          </dd>
        </div>
      </dl>
    </details>
  );
}

function FinanceLink({ id, name }: { id: string; name: string }) {
  return (
    <Link
      to="/projects/$id"
      params={{ id }}
      search={{ view: "finance" }}
      className="text-brand hover:underline"
    >
      {name}
    </Link>
  );
}

/** «بيانات ناقصة»: what to complete so periods and statuses are right — fixable in place. */
function QualityCard({ items }: { items: Overview["quality"] }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const dates = items.filter((i) => i.missingReceipts).length;
  const statuses = items.reduce((a, i) => a + i.entriesWithoutStatus, 0);
  const refresh = () => qc.invalidateQueries({ queryKey: ["finance-overview"] });
  return (
    <Card className="border-warning-line bg-warning-soft/60">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-ink" />
          <div>
            <p className="font-semibold">بيانات ناقصة تؤثر على دقة الأرقام</p>
            <p className={`text-xs text-muted ${open ? "" : "line-clamp-2 sm:line-clamp-none"}`}>
              {dates > 0 &&
                `${dates} مشروع لم يُسجَّل له أي مبلغ مستلم (لا يُعرف ربعه ولا يدخل في التوزيع)`}
              {dates > 0 && statuses > 0 && " · "}
              {statuses > 0 && `${statuses} قيد بلا حالة (مدفوع/معلّق)`}
            </p>
          </div>
        </div>
        <Button
          variant="secondary"
          className="min-h-11 sm:min-h-0"
          onClick={() => setOpen((o) => !o)}
        >
          {open ? "إخفاء" : "إكمال الآن"}
        </Button>
      </div>
      {open && (
        <ul className="mt-4 divide-y rounded-lg border bg-surface text-sm">
          {items.map((i) => (
            <QualityRow key={i.projectId} item={i} onDone={refresh} />
          ))}
        </ul>
      )}
    </Card>
  );
}

function QualityRow({
  item: i,
  onDone,
}: {
  item: Overview["quality"][number];
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const api = financeApi(i.projectId);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setErr("");
    try {
      await fn();
      onDone();
    } catch {
      setErr("تعذّر الحفظ");
    } finally {
      setBusy(false);
    }
  };
  return (
    <li className="flex flex-wrap items-center gap-3 p-3">
      <span className="min-w-0 flex-1">
        <FinanceLink id={i.projectId} name={i.name} />
        <span className="block text-xs text-muted" dir="ltr">
          {i.number}
        </span>
      </span>
      {i.missingReceipts && (
        <Link
          to="/finance"
          search={{ tab: "quarter" }}
          className="inline-flex items-center rounded-lg border bg-surface px-3 py-2 text-sm font-semibold transition hover:bg-brand-soft"
        >
          راجعوا مقترح الاستلام واعتمدوه
        </Link>
      )}
      {i.entriesWithoutStatus > 0 && (
        <Button
          variant="secondary"
          disabled={busy}
          onClick={() => run(() => api.markUnsetStatus("paid"))}
        >
          اعتبار {i.entriesWithoutStatus} قيد مدفوعة
        </Button>
      )}
      {err && <span className="text-xs text-danger-ink">{err}</span>}
    </li>
  );
}

/** «أرشيف Excel»: choose projects (finished ones by default) → one .xlsx workbook. */
function ArchiveDialog({ onClose }: { onClose: () => void }) {
  const q = useQuery(overviewQuery({}));
  const all = q.data?.projects ?? [];
  const [picked, setPicked] = useState<string[] | null>(null);
  const chosen =
    picked ??
    all.filter((p) => p.status === "completed" || p.status === "cancelled").map((p) => p.id);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="أرشيف Excel للمشاريع"
      footer={
        <DialogActions onCancel={onClose}>
          <Button
            disabled={!chosen.length || busy}
            onClick={async () => {
              setBusy(true);
              setErr("");
              try {
                await downloadArchive(all.filter((p) => chosen.includes(p.id)));
                onClose();
              } catch {
                setErr("تعذّر تجهيز الملف");
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "جارٍ التجهيز…" : `تنزيل (${chosen.length} مشروع)`}
          </Button>
        </DialogActions>
      }
    >
      <p className="mb-3 text-sm text-muted">
        ملف واحد: ورقة ملخص، ثم ورقة لكل مشروع فيها العقد وتقرير الاتفاقية وكل المعاملات.
      </p>
      {err && <Notice>{err}</Notice>}
      <div className="max-h-72 space-y-1 overflow-y-auto rounded-lg border p-2 text-sm">
        {all.map((p) => (
          <label
            key={p.id}
            className="flex items-center justify-between gap-2 rounded px-2 py-1 hover:bg-brand-soft/50"
          >
            <span className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={chosen.includes(p.id)}
                onChange={(e) =>
                  setPicked(e.target.checked ? [...chosen, p.id] : chosen.filter((x) => x !== p.id))
                }
              />
              {p.name}
            </span>
            <span className="text-xs text-muted">{label(PROJECT_STATUS_LABELS, p.status)}</span>
          </label>
        ))}
      </div>
    </Dialog>
  );
}

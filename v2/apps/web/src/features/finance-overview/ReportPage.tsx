import {
  BALANCE_DEFS,
  BUDGET_DIFF_LABEL,
  BUDGET_DIFF_NOTE,
  FIN_CLOSE_LABEL,
  finCloseLabel,
} from "@buad/domain";
import { useQuery } from "@tanstack/react-query";
import { getRouteApi, Link } from "@tanstack/react-router";
import { Download, Printer } from "lucide-react";
import type { ReactNode } from "react";
import { Button, EmptyState } from "../../components/ui";
import { csvToRows, downloadSheet, printPage } from "../../lib/export";
import { day, fromEpoch, pct, sar } from "../../lib/format";
import { FitToWidth } from "../documents/FitToWidth";
import { type Block, PagedSheets } from "../documents/Pages";
import { PdfButton } from "../documents/PdfButton";
import { label, PROJECT_STATUS_LABELS } from "../labels";
import { type Period, periodQs, type Report, reportQuery } from "./api";
import { monthLabel } from "./charts";
import {
  type CompanyOverview,
  companyOverviewQuery,
  type Distribution,
  distributionsQuery,
} from "./company-api";
import {
  BUDGET_DIFF_SECTION,
  balanceLines,
  budgetDiffRows,
  hasPeriod,
  isSettled,
  PENDING_INCOME_LABEL,
  PERIOD_BASIS,
  PERIOD_BASIS_TEXT,
  PERIOD_EXPENSE_LABEL,
  unclassifiedOf,
  vatRows,
} from "./overview-figures";
import { section } from "./report-blocks";

const route = getRouteApi("/finance/report");
export const SHEET_STYLE = {
  "--doc-fs": "10pt",
  "--doc-lh": 1.6,
  "--doc-mx": "1.6cm",
} as React.CSSProperties;

const periodText = (p: Period) =>
  p.from || p.to
    ? `من ${p.from ? day(p.from) : "البداية"} إلى ${p.to ? day(p.to) : "اليوم"}`
    : "كل الفترات";

/** «العميل: … · الحالة: …», or nothing when the report covers every project. */
const filterText = ({ filter: f }: Report) =>
  [
    f.clientName && `العميل: ${f.clientName}`,
    f.status && `الحالة: ${label(PROJECT_STATUS_LABELS, f.status)}`,
  ]
    .filter(Boolean)
    .join(" · ");

/** «التقرير المالي»: the dashboard as an A4 report on the letterhead (print, PDF, Excel). */
export function ReportPage() {
  const s = route.useSearch();
  const period: Period = { from: s.from, to: s.to, client: s.client, status: s.status };
  const q = useQuery(reportQuery(period));
  const co = useQuery(companyOverviewQuery(period));
  const dists = useQuery(distributionsQuery);
  // Every section must be in before the pages are measured (the PDF waits for them).
  if (q.isPending || co.isPending || dists.isPending)
    return <div className="h-96 animate-pulse rounded-2xl bg-slate-200 dark:bg-slate-800" />;
  if (q.isError || !q.data)
    return (
      <EmptyState
        title="تعذّر إعداد التقرير"
        action={<Button onClick={() => q.refetch()}>إعادة المحاولة</Button>}
      />
    );
  const r = q.data;
  const only = filterText(r);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3 print:hidden">
        <div>
          <nav className="mb-1 text-sm text-muted">
            <Link to="/finance" className="hover:text-ink">
              ← المالية
            </Link>
          </nav>
          <h1 className="text-xl font-bold">التقرير المالي</h1>
          <p className="text-xs text-muted">
            {periodText(period)}
            {only && ` · ${only}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => downloadCsv(r, period)}>
            <Download className="size-4" /> تصدير Excel
          </Button>
          <Button variant="secondary" onClick={() => printPage()}>
            <Printer className="size-4" /> طباعة
          </Button>
          <PdfButton
            path={`/finance/report${periodQs(period)}`}
            name={`finance-report-${period.from || "all"}-${period.to || ""}`.replace(/-$/, "")}
          />
        </div>
      </div>
      <div className="print-root rounded-2xl bg-slate-100 p-3 sm:p-4 dark:bg-slate-900 print:bg-transparent print:p-0">
        <FitToWidth>
          <PagedSheets
            title="التقرير المالي"
            style={SHEET_STYLE}
            header={r.org.urls.headerAsset}
            footer={r.org.urls.footerAsset}
            // The company's own books are not one client's or one status's: they stay out of it.
            blocks={reportBlocks(r, period, only ? undefined : co.data, dists.data)}
          />
        </FitToWidth>
      </div>
    </>
  );
}

/** The report's sections as page blocks (exported so the sections can be tested). */
export function reportBlocks(
  r: Report,
  period: Period,
  company?: CompanyOverview,
  dists?: Distribution[],
): Block[] {
  // Distributions completed within the period (v1 printPfReport).
  const inPeriod = (dists ?? []).filter((d) => {
    if (d.status !== "completed" || !d.completedAt) return false;
    const day = new Date(d.completedAt * 1000).toISOString().slice(0, 10);
    return (!period.from || day >= period.from) && (!period.to || day <= period.to);
  });
  const t = r.totals;
  const pendingIncome = r.obligations.pendingIncome ?? [];
  const diffs = budgetDiffRows(r.projects);
  const only = filterText(r);
  return [
    {
      key: "intro",
      node: (
        <>
          <h1 className="doc-title">التقرير المالي</h1>
          <div className="st-meta">
            <div>
              <p>
                <b>الجهة:</b> {r.org.name}
              </p>
              <p>
                <b>الفترة:</b> {periodText(period)}
              </p>
              {only && (
                <p>
                  <b>يقتصر على:</b> {only}
                </p>
              )}
            </div>
            <div>
              <p>
                <b>تاريخ الإصدار:</b> {fromEpoch(r.generatedAt)}
              </p>
              <p>
                <b>عدد المشاريع:</b> {t.projects}
              </p>
            </div>
          </div>
        </>
      ),
    },
    ...section(
      "sum",
      "الملخص",
      [50, 50],
      ["البند", "المبلغ"],
      [
        ["قيمة العقود (شامل الضريبة)", sar(t.gross)],
        ["قيمة العقود قبل الضريبة", sar(t.net)],
        ["ضريبة القيمة المضافة", sar(t.vat)],
        ["المصروفات", sar(t.spent)],
        // With a period, the line above is the listed projects' whole life: say the period's too.
        ...(hasPeriod(period) ? [[PERIOD_EXPENSE_LABEL, sar(t.periodExpense ?? 0)]] : []),
        ["صافي الربح", `${sar(t.profit)} (هامش ${pct(t.margin)})`],
        ["المستلم من العملاء", sar(t.received)],
        // Three balances, three lines: never one «المتبقي».
        ...balanceLines(t).map((l) => [l.label, sar(l.amount)]),
        ["مصروفات معلّقة (قيود لم تُدفع)", sar(t.pending)],
        ...(t.pendingIncome ? [[PENDING_INCOME_LABEL, sar(t.pendingIncome)]] : []),
        ["بنود اتفاقية غير مسجّلة", sar(t.unregistered)],
      ],
    ),
    ...section(
      "prj",
      "ربحية المشاريع",
      [28, 17, 16, 16, 9, 14],
      ["المشروع", "قيمة العقد", "المصروف", "صافي الربح", "الهامش", "الحالة"],
      [...r.projects]
        .sort((a, b) => b.profit - a.profit)
        .map((p) => [
          <>
            {p.name}
            <span className="st-sub">
              {p.clientName} · <span dir="ltr">{p.number}</span>
            </span>
          </>,
          sar(p.gross),
          sar(p.spent),
          sar(p.profit),
          pct(p.margin),
          <>
            {label(PROJECT_STATUS_LABELS, p.status)}
            {!p.hasFinance && <span className="st-sub">بلا مالية</span>}
          </>,
        ]),
      ["الإجمالي", sar(t.gross), sar(t.spent), sar(t.profit), pct(t.margin), ""],
    ),
    // The balances get a table of their own: ten columns would not be readable on a page.
    ...section(
      "bal",
      "أرصدة المشاريع",
      [31, 18, 18, 18, 15],
      [
        "المشروع",
        BALANCE_DEFS.owed.label,
        BALANCE_DEFS.exec.label,
        BALANCE_DEFS.unclassified.label,
        FIN_CLOSE_LABEL,
      ],
      [...r.projects]
        .sort((a, b) => b.profit - a.profit)
        .map((p) => [
          <>
            {p.name}
            <span className="st-sub">
              {label(PROJECT_STATUS_LABELS, p.status)} · <span dir="ltr">{p.number}</span>
            </span>
          </>,
          sar(p.owed ?? 0),
          // A closed or cancelled project needs nothing more: its difference has its own section.
          isSettled(p) ? "—" : sar(p.execOpen ?? 0),
          sar(unclassifiedOf(p)),
          finCloseLabel(!!p.closed),
        ]),
      [
        "الإجمالي",
        sar(t.owed ?? 0),
        sar(t.execOpen ?? 0),
        sar(t.unclassified ?? t.remaining ?? 0),
        `${t.closedProjects ?? 0} ${finCloseLabel(true)}`,
      ],
    ),
    ...(diffs.length
      ? [
          ...section(
            "bdf",
            BUDGET_DIFF_SECTION,
            [45, 30, 25],
            ["المشروع", "الحالة", BUDGET_DIFF_LABEL],
            diffs.map((p) => [
              p.name,
              `${label(PROJECT_STATUS_LABELS, p.status)} · ${finCloseLabel(!!p.closed)}`,
              sar(p.budgetDiff),
            ]),
            ["الإجمالي", "", sar(t.budgetDiff ?? 0)],
          ),
          { key: "bdf-note", node: <p className="st-note">{BUDGET_DIFF_NOTE}</p> },
        ]
      : []),
    ...section(
      "mon",
      "الحركة الشهرية",
      [40, 30, 30],
      ["الشهر", "الإيرادات", "المصروفات"],
      r.monthly.map((m) => [monthLabel(m.month), sar(m.income), sar(m.expense)]),
    ),
    ...section(
      "cat",
      "المصروفات حسب التصنيف",
      [60, 40],
      ["التصنيف", "المبلغ"],
      r.categories.map((c) => [c.label, sar(c.amount)]),
    ),
    ...section(
      "obl",
      "الالتزامات والمستحقات",
      [45, 30, 25],
      ["البند", "المشروع", "المبلغ"],
      [
        ...r.obligations.unregistered.map((u) => [
          `${u.item} (غير مسجّل)`,
          u.projectName,
          sar(u.amount),
        ]),
        ...r.obligations.pending.map((p) => [
          `${p.description} (معلّق ${day(p.date)})`,
          p.projectName,
          sar(p.amount),
        ]),
      ],
    ),
    // Expected in, so listed apart and never added to the obligations.
    ...(pendingIncome.length
      ? section(
          "pin",
          PENDING_INCOME_LABEL,
          [45, 30, 25],
          ["البند", "المشروع", "المبلغ"],
          pendingIncome.map((p) => [
            `${p.description} (معلّق ${day(p.date)})`,
            p.projectName,
            sar(p.amount),
          ]),
          ["الإجمالي", "", sar(t.pendingIncome ?? 0)],
        )
      : []),
    ...section(
      "vat",
      "ضريبة القيمة المضافة حسب المشروع",
      [40, 30, 30],
      ["المشروع", "قبل الضريبة", "الضريبة"],
      // Every project with a contract amount, so the rows add up to the total under them.
      vatRows(r.projects).map((p) => [p.name, sar(p.net), sar(p.vat)]),
      ["الإجمالي", sar(t.net), sar(t.vat)],
    ),
    ...(company
      ? section(
          "co",
          "مالية الشركة",
          [60, 40],
          ["البند", "المبلغ"],
          [
            ["أرباح المشاريع", sar(company.calc.projectProfit)],
            ["إيرادات الخدمات", sar(company.calc.serviceIncome)],
            ["مصروفات الشركة", sar(company.calc.companyExpenses)],
            ["صافي ربح الشركة", sar(company.calc.netProfit)],
            ["المتاح للتوزيع (كل الفترات)", sar(company.allTime.available)],
            ["المحتجز (تشغيل/تطوير/احتياطي)", sar(company.retained.total)],
          ],
        )
      : []),
    ...(company
      ? section(
          "dst",
          "توزيعات الأرباح المعتمدة في الفترة",
          [40, 20, 20, 20],
          ["التوزيع", "الموزَّع", "المحتجز", "الشركاء"],
          inPeriod.map((d) => [
            d.periodLabel || "توزيع",
            sar(d.distributed),
            sar(d.retained),
            d.shares.map((x) => `${x.partnerName} ${sar(x.amount)}`).join("، "),
          ]),
        )
      : []),
    {
      key: "note",
      node: (
        <div className="st-note">
          <p>تُحسب الأرقام من مالية كل مشروع.</p>
          {PERIOD_BASIS.map((line) => (
            <p key={line}>{line}</p>
          ))}
          {only && <p>التقرير مقتصر على اختياركم، فلا يشمل مالية الشركة ولا التوزيعات.</p>}
        </div>
      ),
    },
  ];
}

const cell = (v: string | number) => `"${String(v).replaceAll('"', '""')}"`;

/** One CSV (UTF-8 BOM for Excel) with titled sections. */
export function reportCsv(r: Report, period: Period) {
  const t = r.totals;
  const pendingIncome = r.obligations.pendingIncome ?? [];
  const diffs = budgetDiffRows(r.projects);
  const UNCLASSIFIED = BALANCE_DEFS.unclassified.plural;
  const lines: (string | number)[][] = [
    ["التقرير المالي", r.org.name],
    ["الفترة", periodText(period)],
    ...(filterText(r) ? [["يقتصر على", filterText(r)]] : []),
    [],
    ["الملخص"],
    ["قيمة العقود (شامل الضريبة)", t.gross],
    ["قيمة العقود قبل الضريبة", t.net],
    ["ضريبة القيمة المضافة", t.vat],
    ["المصروفات", t.spent],
    ["صافي الربح", t.profit],
    ["هامش الربح %", t.margin],
    // The unclassified total first: its cell never moved (it was headed «المتبقي من العقود»).
    ...balanceLines(t)
      .sort((a, b) => Number(b.label === UNCLASSIFIED) - Number(a.label === UNCLASSIFIED))
      .map((l) => [l.label, l.amount]),
    ["المستلم من العملاء", t.received],
    ...(hasPeriod(period) ? [[PERIOD_EXPENSE_LABEL, t.periodExpense ?? 0]] : []),
    // After the old summary rows, so each of them stays in its cell.
    ["أساس الفترة", PERIOD_BASIS_TEXT],
    [],
    ["ربحية المشاريع"],
    [
      "رقم المشروع",
      "المشروع",
      "العميل",
      "قيمة العقد",
      "قبل الضريبة",
      "الضريبة",
      "المصروف",
      "صافي الربح",
      "الهامش %",
      // The same column as before (it was headed «المتبقي»), under its real name.
      BALANCE_DEFS.unclassified.label,
      // Appended at the end, so files built on the first ten columns keep working.
      "المستلم",
      BALANCE_DEFS.owed.label,
      BALANCE_DEFS.exec.label,
      BUDGET_DIFF_LABEL,
      FIN_CLOSE_LABEL,
      "تاريخ المشروع",
      "المستلم في الفترة",
    ],
    ...r.projects.map((p) => [
      p.number,
      p.name,
      p.clientName,
      p.gross,
      p.net,
      p.vat,
      p.spent,
      p.profit,
      p.margin,
      p.remaining,
      p.received ?? 0,
      p.owed ?? 0,
      p.execOpen ?? 0,
      p.budgetDiff ?? 0,
      finCloseLabel(!!p.closed),
      p.date,
      p.receivedInPeriod ?? 0,
    ]),
    [],
    ["الحركة الشهرية"],
    ["الشهر", "الإيرادات", "المصروفات"],
    ...r.monthly.map((m) => [m.month, m.income, m.expense]),
    [],
    ["المصروفات حسب التصنيف"],
    ...r.categories.map((c) => [c.label, c.amount]),
    [],
    ["الالتزامات"],
    ["البند", "المشروع", "المبلغ"],
    ...r.obligations.unregistered.map((u) => [`${u.item} (غير مسجّل)`, u.projectName, u.amount]),
    ...r.obligations.pending.map((p) => [
      `${p.description} (معلّق ${p.date})`,
      p.projectName,
      p.amount,
    ]),
    // New sections go after the existing ones.
    ...(pendingIncome.length
      ? [
          [],
          [PENDING_INCOME_LABEL],
          ["البند", "المشروع", "المبلغ"],
          ...pendingIncome.map((p) => [
            `${p.description} (معلّق ${p.date})`,
            p.projectName,
            p.amount,
          ]),
          ["الإجمالي", "", t.pendingIncome ?? 0],
        ]
      : []),
    ...(diffs.length
      ? [
          [],
          [BUDGET_DIFF_SECTION],
          ["المشروع", "الحالة", FIN_CLOSE_LABEL, BUDGET_DIFF_LABEL],
          ...diffs.map((p) => [
            p.name,
            label(PROJECT_STATUS_LABELS, p.status),
            finCloseLabel(!!p.closed),
            p.budgetDiff,
          ]),
          ["الإجمالي", "", "", t.budgetDiff ?? 0],
          [BUDGET_DIFF_NOTE],
        ]
      : []),
  ];
  return `﻿${lines.map((l) => l.map(cell).join(",")).join("\r\n")}`;
}

function downloadCsv(r: Report, period: Period) {
  void downloadSheet(
    `finance-report-${period.from || "all"}${period.to ? `-${period.to}` : ""}`,
    "التقرير المالي",
    csvToRows(reportCsv(r, period)),
  );
}

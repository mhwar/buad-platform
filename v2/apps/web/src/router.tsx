import { useQuery } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  lazyRouteComponent,
  Outlet,
  redirect,
  useRouterState,
} from "@tanstack/react-router";
import { Briefcase, House as Home_, Landmark, Menu, Users } from "lucide-react";
import { z } from "zod";
import { AccountPage } from "./account";
import { api } from "./api";
import { Logo } from "./brand";
import { PageSkeleton, RouteError } from "./components/Resilience";
import { AppShell } from "./components/shell/AppShell";
import { UpdateBanner, useServerVersion } from "./components/UpdateBanner";
import { ClientPage } from "./features/clients/ClientPage";
import { ClientsPage } from "./features/clients/ClientsPage";
import { DocumentsPage } from "./features/documents/DocumentsPage";
import { NotificationBell } from "./features/home/NotificationBell";
import { ComingSoon, SoonPage } from "./features/more/ComingSoon";
import { MoreIndex } from "./features/more/MoreIndex";
import { ProjectPage } from "./features/projects/ProjectPage";
import { ProjectsPage } from "./features/projects/ProjectsPage";
import { OpportunitiesPage } from "./features/sales/OpportunitiesPage";
import { SettingsHome } from "./features/settings/SettingsHome";
import { SettingsLayout } from "./features/settings/SettingsLayout";
import { TasksPage } from "./features/tasks/TasksPage";
import { MeetingsPage } from "./features/workspace/MeetingsPage";
import { Home } from "./home";
import { LoginPage, RecoverPage } from "./login";
import { queryClient } from "./query-client";
import { meQuery, setupStatusQuery } from "./session";
import { SetupPage } from "./setup";
import { ThemeToggle } from "./theme";

// Heavier pages load when first opened, not with the app.
const DocumentEditor = lazyRouteComponent(
  () => import("./features/documents/DocumentEditor"),
  "DocumentEditor",
);
const ProjectFinanceReport = lazyRouteComponent(
  () => import("./features/finance/ProjectFinanceReport"),
  "ProjectFinanceReport",
);
const FinancePage = lazyRouteComponent(
  () => import("./features/finance-overview/FinancePage"),
  "FinancePage",
);
const ReportPage = lazyRouteComponent(
  () => import("./features/finance-overview/ReportPage"),
  "ReportPage",
);
const VatReportPage = lazyRouteComponent(
  () => import("./features/finance-overview/VatReportPage"),
  "VatReportPage",
);
const ImportPage = lazyRouteComponent(() => import("./features/import/ImportPage"), "ImportPage");
const PlansPage = lazyRouteComponent(() => import("./features/plans/PlansPage"), "PlansPage");
const ProductsPage = lazyRouteComponent(
  () => import("./features/products/ProductsPage"),
  "ProductsPage",
);
const ExecutionReport = lazyRouteComponent(
  () => import("./features/reports/ExecutionReport"),
  "ExecutionReport",
);
const PortfolioReport = lazyRouteComponent(
  () => import("./features/reports/PortfolioReport"),
  "PortfolioReport",
);
const ReportsPage = lazyRouteComponent(
  () => import("./features/reports/ReportsPage"),
  "ReportsPage",
);
const SalesDashboard = lazyRouteComponent(
  () => import("./features/sales/SalesDashboard"),
  "SalesDashboard",
);
const StatementPage = lazyRouteComponent(
  () => import("./features/clients/StatementPage"),
  "StatementPage",
);
const SitePage = lazyRouteComponent(() => import("./features/site/SitePage"), "SitePage");
const ProductPublicPage = lazyRouteComponent(
  () => import("./features/site/ProductPublicPage"),
  "ProductPublicPage",
);
const ActivityPage = lazyRouteComponent(
  () => import("./features/team/ActivityPage"),
  "ActivityPage",
);
const TeamPage = lazyRouteComponent(() => import("./features/team/TeamPage"), "TeamPage");
const DataPage = lazyRouteComponent(() => import("./features/settings/DataPage"), "DataPage");
const QualityPage = lazyRouteComponent(
  () => import("./features/settings/QualityPage"),
  "QualityPage",
);
const DecisionsPage = lazyRouteComponent(
  () => import("./features/workspace/DecisionsPage"),
  "DecisionsPage",
);
const FollowupsPage = lazyRouteComponent(
  () => import("./features/sales/FollowupsPage"),
  "FollowupsPage",
);
const OpportunityPage = lazyRouteComponent(
  () => import("./features/sales/OpportunityPage"),
  "OpportunityPage",
);
const PrintDocumentPage = lazyRouteComponent(
  () => import("./features/documents/DocumentActions"),
  "PrintDocumentPage",
);
const PublicDocumentPage = lazyRouteComponent(
  () => import("./features/documents/PublicDocument"),
  "PublicDocumentPage",
);
const ProductBrochurePage = lazyRouteComponent(
  () => import("./features/products/BrochurePages"),
  "ProductBrochurePage",
);
const PublicBrochurePage = lazyRouteComponent(
  () => import("./features/products/BrochurePages"),
  "PublicBrochurePage",
);
const ProductBuilderPage = lazyRouteComponent(
  () => import("./features/products/ProductBuilder"),
  "ProductBuilderPage",
);
const QuotePrintPage = lazyRouteComponent(
  () => import("./features/sales/QuotePrint"),
  "QuotePrintPage",
);
const WebsiteEditorPage = lazyRouteComponent(
  () => import("./features/website/WebsiteEditor"),
  "WebsiteEditorPage",
);
const FinanceSettingsPage = lazyRouteComponent(
  () => import("./features/settings/FinanceSettings"),
  "FinanceSettingsPage",
);
const OrgSettingsPage = lazyRouteComponent(
  () => import("./features/org/OrgSettings"),
  "OrgSettingsPage",
);
const QuotesPage = lazyRouteComponent(() => import("./features/sales/SalesPage"), "QuotesPage");

const rootRoute = createRootRoute({ component: AppShell });

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/",
  beforeLoad: async () => {
    const me = await queryClient.ensureQueryData(meQuery);
    if (!me) throw redirect({ to: "/login" });
  },
  component: Home,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/login",
  beforeLoad: async () => {
    const me = await queryClient.ensureQueryData(meQuery);
    if (me) throw redirect({ to: "/" });
  },
  component: LoginPage,
});

const recoverRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/recover",
  beforeLoad: async () => {
    const me = await queryClient.ensureQueryData(meQuery);
    if (me) throw redirect({ to: "/" });
  },
  component: RecoverPage,
});

const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/setup",
  beforeLoad: async () => {
    // Only reachable while the one-time setup is available; otherwise it does not exist.
    const needs = await queryClient.fetchQuery({ ...setupStatusQuery, staleTime: 0 });
    if (!needs) throw redirect({ to: "/login" });
  },
  component: SetupPage,
});

/** Signed-in only: every business route uses this guard. */
const authed = async () => {
  const me = await queryClient.ensureQueryData(meQuery);
  if (!me) throw redirect({ to: "/login" });
};

// List filters live in the URL, so a filtered view can be bookmarked or shared.
const listSearch = {
  q: z.string().optional(),
  sort: z.enum(["newest", "name", "value"]).optional(),
  view: z.enum(["grid", "list"]).optional(),
  archived: z.boolean().optional(),
};

const clientsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/clients",
  validateSearch: lenient({
    ...listSearch,
    type: z.string().optional(),
    rel: z.enum(["active", "prospect", "former", "dormant", "new"]).optional(),
    owner: z.string().optional(),
    followup: z.enum(["due"]).optional(),
  }),
  beforeLoad: authed,
  component: ClientsPage,
});
const clientRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/clients/$id",
  validateSearch: lenient({ tab: z.enum(["overview", "projects", "crm"]).optional() }),
  beforeLoad: authed,
  component: ClientPage,
});
const statementRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/clients/$id/statement",
  beforeLoad: authed,
  component: StatementPage,
});
const projectsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/projects",
  validateSearch: lenient({
    ...listSearch,
    sort: z.enum(["newest", "name", "value", "deadline"]).optional(),
    status: z.string().optional(),
    product: z.string().optional(),
    type: z.string().optional(),
    flag: z.enum(["late", "due"]).optional(),
    // The URL may carry it as a number (?external=1) or a string: both mean the same.
    external: z.preprocess(
      (v) => (v === undefined || v === null || v === "" ? undefined : String(v)),
      z.enum(["0", "1"]).optional(),
    ),
  }),
  beforeLoad: authed,
  component: ProjectsPage,
});
const projectRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/projects/$id",
  // ?view= picks the section; the old ?tab= links keep working (they land on finance).
  validateSearch: lenient({
    view: z.enum(["finance", "documents", "execution", "reports"]).optional(),
    tab: z.string().optional(),
  }),
  beforeLoad: authed,
  component: ProjectPage,
});

// Public: a document sent by link (no sign-in; the token is the permission).
const shareRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/s/$token",
  component: PublicDocumentPage,
});

const printDocumentRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/print/documents/$docId",
  beforeLoad: authed,
  component: function PrintDocument() {
    const { docId } = printDocumentRoute.useParams();
    return <PrintDocumentPage docId={docId} />;
  },
});

/** Finance across the organisation: owner and managers only. */
const needs = (perm: string) => async () => {
  const me = await queryClient.ensureQueryData(meQuery);
  if (!me) throw redirect({ to: "/login" });
  if (!me.perms.includes(perm)) throw redirect({ to: "/" });
};
/**
 * A page's address is read field by field: a value that does not fit (an old link, a typed
 * address, a filter that was renamed) is dropped and that field falls back to its default,
 * instead of the whole page failing.
 */
function lenient<S extends z.ZodRawShape>(
  shape: S,
): (raw: Record<string, unknown>) => z.output<z.ZodObject<S>> {
  const schema = z.object(shape);
  return (raw) => {
    const out: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(shape)) {
      const r = (field as z.ZodType).safeParse(raw[key]);
      if (r.success && r.data !== undefined) out[key] = r.data;
    }
    return schema.parse(out);
  };
}

const periodSearch = {
  from: z.string().optional(),
  to: z.string().optional(),
};
const financeRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/finance",
  validateSearch: lenient({
    ...periodSearch,
    preset: z.enum(["all", "year", "last", "quarter", "custom"]).optional(),
    year: z.coerce.number().int().min(2000).max(2100).optional(),
    q: z.coerce.number().int().min(1).max(4).optional(),
    client: z.string().optional(),
    status: z.string().optional(),
    // «الأرباح والتوزيع» has its own period (pq = 0: the whole year), apart from the other tabs'.
    py: z.coerce.number().int().min(2000).max(2100).optional(),
    pq: z.coerce.number().int().min(0).max(4).optional(),
    // The four tabs, and the older names that still arrive from saved links.
    tab: z
      .enum([
        "overview",
        "receivables",
        "vat",
        "profit",
        "projects",
        "review",
        "quarter",
        "company",
        "partners",
      ])
      .optional(),
  }),
  beforeLoad: needs("treasury.view"),
  component: FinancePage,
});
const vatReportRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/finance/vat/report",
  validateSearch: lenient({
    year: z.coerce.number().int().min(2000).max(2100).catch(new Date().getFullYear()),
    q: z.coerce.number().int().min(1).max(4).catch(1),
  }),
  beforeLoad: needs("vat.view"),
  component: VatReportPage,
});
// Public website (no sign-in; the page owns the whole screen).
const siteRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/site",
  validateSearch: lenient({
    preview: z.coerce.boolean().optional(),
    fonts: z.coerce.boolean().optional(),
  }),
  component: SitePage,
});
const siteProductRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/site/p/$slug",
  component: ProductPublicPage,
});
const siteBrochureRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/site/p/$slug/brochure",
  component: function SiteBrochure() {
    const { slug } = siteBrochureRoute.useParams();
    return <PublicBrochurePage slug={slug} />;
  },
});
const printProductRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/print/products/$id",
  beforeLoad: needs("products.view"),
  component: function PrintProduct() {
    const { id } = printProductRoute.useParams();
    return <ProductBrochurePage id={id} />;
  },
});
const productsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/products",
  validateSearch: lenient({ tab: z.enum(["products", "overview", "requests"]).optional() }),
  // The requests inbox became «الفرص» under المبيعات; old links still land there.
  beforeLoad: async ({ search }) => {
    if ((search as { tab?: string }).tab === "requests") throw redirect({ to: "/sales" });
    await needs("products.view")();
  },
  component: ProductsPage,
});
const websiteRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/website",
  validateSearch: lenient({
    tab: z
      .enum(["overview", "identity", "home", "services", "works", "form", "seo", "history"])
      .optional(),
  }),
  beforeLoad: needs("site.view"),
  component: WebsiteEditorPage,
});
const productRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/products/$id",
  validateSearch: lenient({
    step: z
      .enum(["identity", "packages", "pricing", "performance", "intake", "content", "publish"])
      .optional(),
  }),
  beforeLoad: needs("products.view"),
  component: ProductBuilderPage,
});
const financeReportRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/finance/report",
  validateSearch: lenient({
    ...periodSearch,
    client: z.string().optional(),
    status: z.string().optional(),
  }),
  beforeLoad: needs("treasury.view"),
  component: ReportPage,
});

const printFinanceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/print/finance/$projectId",
  validateSearch: lenient({ mode: z.enum(["client", "detailed"]).optional() }),
  beforeLoad: needs("finance.view"),
  component: function PrintFinance() {
    const { projectId } = printFinanceRoute.useParams();
    const { mode = "client" } = printFinanceRoute.useSearch();
    const navigate = printFinanceRoute.useNavigate();
    return (
      <ProjectFinanceReport
        projectId={projectId}
        mode={mode}
        onMode={(m) => navigate({ search: { mode: m }, replace: true })}
      />
    );
  },
});

const documentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/documents",
  validateSearch: lenient({
    q: z.string().optional(),
    kind: z.enum(["contract", "letter", "quote"]).optional(),
    status: z
      .enum(["draft", "review", "approved", "outgoing", "sent", "accepted", "rejected"])
      .optional(),
    client: z.string().max(200).optional(),
    period: z.enum(["30", "90", "year"]).optional(),
    view: z.enum(["outgoing"]).optional(),
  }),
  beforeLoad: authed,
  component: DocumentsPage,
});

const documentRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/projects/$id/documents/$docId",
  beforeLoad: authed,
  component: DocumentEditor,
});

// «الإعدادات»: a layout with its own sub-navigation; each option is a child page.
const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/settings",
  beforeLoad: authed,
  component: SettingsLayout,
});
const settingsIndexRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/",
  component: SettingsHome,
});
const orgRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/org",
  component: OrgSettingsPage,
});
const financeSettingsRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/finance",
  beforeLoad: needs("treasury.view"),
  component: FinanceSettingsPage,
});
const dataRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/data",
  beforeLoad: needs("org.edit"),
  component: DataPage,
});
const qualityRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/quality",
  beforeLoad: needs("org.edit"),
  component: QualityPage,
});
const importRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/import",
  beforeLoad: async () => {
    const me = await queryClient.ensureQueryData(meQuery);
    if (!me?.perms.includes("import.run")) throw redirect({ to: "/settings/org" });
  },
  component: ImportPage,
});
const teamRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/team",
  beforeLoad: needs("team.view"),
  component: TeamPage,
});
const activityRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/activity",
  validateSearch: lenient({
    entity: z.string().max(30).optional(),
    user: z.string().max(60).optional(),
    from: z.string().optional(),
    to: z.string().optional(),
  }),
  beforeLoad: needs("audit.view"),
  component: ActivityPage,
});
// «المظهر» now lives in «حسابي»; the old address still works.
const appearanceRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/appearance",
  beforeLoad: () => {
    throw redirect({ to: "/settings/account" });
  },
});
const accountRoute = createRoute({
  getParentRoute: () => settingsRoute,
  path: "/account",
  component: AccountPage,
});

const moreRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/more",
  beforeLoad: authed,
  component: MoreIndex,
});
const plansRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/plans",
  beforeLoad: needs("plans.view"),
  component: PlansPage,
});
const tasksRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/tasks",
  validateSearch: lenient({
    mine: z.string().optional(),
    scope: z.enum(["mine", "all"]).optional().catch(undefined),
    show: z.enum(["open", "late", "done"]).optional().catch(undefined),
    layout: z.enum(["list", "board", "table"]).optional().catch(undefined),
    q: z.string().max(100).optional().catch(undefined),
    project: z.string().max(60).optional().catch(undefined),
  }),
  beforeLoad: needs("tasks.view"),
  component: TasksPage,
});
const meetingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/meetings",
  validateSearch: lenient({ open: z.string().max(60).optional() }),
  beforeLoad: needs("meetings.view"),
  component: MeetingsPage,
});
const decisionsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/decisions",
  validateSearch: lenient({
    mine: z.enum(["1"]).optional(),
    show: z.enum(["open", "late", "done"]).optional(),
  }),
  beforeLoad: needs("meetings.view"),
  component: DecisionsPage,
});
const salesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sales",
  beforeLoad: needs("sales.view"),
  component: OpportunitiesPage,
});
const reportsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/reports",
  validateSearch: lenient({
    ...periodSearch,
    preset: z.enum(["all", "year", "last", "quarter", "custom"]).optional(),
    year: z.coerce.number().int().min(2000).max(2100).optional(),
    q: z.coerce.number().int().min(1).max(4).optional(),
  }),
  beforeLoad: authed,
  component: ReportsPage,
});
const portfolioRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/reports/portfolio",
  beforeLoad: needs("projects.view"),
  component: PortfolioReport,
});
const executionReportRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/reports/execution",
  validateSearch: lenient(periodSearch),
  beforeLoad: needs("tasks.view"),
  component: ExecutionReport,
});
const analyticsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sales/analytics",
  validateSearch: lenient(periodSearch),
  beforeLoad: needs("sales.view"),
  component: SalesDashboard,
});
const opportunityRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sales/$id",
  beforeLoad: needs("sales.view"),
  component: OpportunityPage,
});
const quotesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sales/quotes",
  beforeLoad: needs("sales.view"),
  component: QuotesPage,
});
const followupsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/sales/followups",
  beforeLoad: needs("clients.view"),
  component: FollowupsPage,
});
const printQuoteRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/print/quotes/$id",
  beforeLoad: needs("sales.view"),
  component: function PrintQuote() {
    const { id } = printQuoteRoute.useParams();
    return <QuotePrintPage id={id} />;
  },
});
const soonRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/soon",
  beforeLoad: authed,
  component: SoonPage,
});
const moreSoonRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/more/soon/$key",
  beforeLoad: authed,
  component: function MoreSoon() {
    const { key } = moreSoonRoute.useParams();
    return <ComingSoon tabKey={key} />;
  },
});
/** Old addresses (links in saved notifications, bookmarks) keep working. */
const moved = (from: string, to: string, search?: Record<string, string>) =>
  createRoute({
    getParentRoute: () => rootRoute,
    path: from,
    beforeLoad: () => {
      throw redirect({ to, search } as never);
    },
  });
const movedRoutes = [
  moved("/more/plans", "/plans"),
  moved("/more/tasks", "/tasks"),
  moved("/more/sales", "/sales"),
  moved("/sales/pipeline", "/sales"),
  moved("/more/team", "/settings/team"),
  moved("/more/activity", "/settings/activity"),
  moved("/more/receivables", "/finance", { tab: "receivables" }),
];

// Old addresses keep working.
const legacyImportRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/import",
  beforeLoad: () => {
    throw redirect({ to: "/settings/import" });
  },
});
const legacyAccountRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: "/account",
  beforeLoad: () => {
    throw redirect({ to: "/settings/account" });
  },
});

export const router = createRouter({
  routeTree: rootRoute.addChildren([
    indexRoute,
    moreRoute,
    moreSoonRoute,
    plansRoute,
    tasksRoute,
    meetingsRoute,
    decisionsRoute,
    salesRoute,
    analyticsRoute,
    reportsRoute,
    portfolioRoute,
    executionReportRoute,
    opportunityRoute,
    quotesRoute,
    followupsRoute,
    printQuoteRoute,
    soonRoute,
    ...movedRoutes,
    loginRoute,
    recoverRoute,
    setupRoute,
    clientsRoute,
    clientRoute,
    statementRoute,
    projectsRoute,
    projectRoute,
    documentsRoute,
    documentRoute,
    financeRoute,
    financeReportRoute,
    vatReportRoute,
    productsRoute,
    productRoute,
    websiteRoute,
    siteRoute,
    siteProductRoute,
    siteBrochureRoute,
    printProductRoute,
    shareRoute,
    printDocumentRoute,
    printFinanceRoute,
    settingsRoute.addChildren([
      settingsIndexRoute,
      orgRoute,
      financeSettingsRoute,
      dataRoute,
      qualityRoute,
      importRoute,
      teamRoute,
      activityRoute,
      appearanceRoute,
      accountRoute,
    ]),
    legacyImportRoute,
    legacyAccountRoute,
  ]),
  // A page that throws keeps the shell (header, menu) and offers to try again.
  defaultErrorComponent: RouteError,
  // A slow page shows its outline (title line and blocks) instead of a blank screen.
  defaultPendingComponent: PageSkeleton,
  defaultPendingMs: 150,
  // Hovering or focusing a link starts loading its page, so the click opens it at once.
  defaultPreload: "intent",
  defaultPreloadStaleTime: 0,
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

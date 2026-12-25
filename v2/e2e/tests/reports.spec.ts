import { expect, test, uid } from "./fixtures";

const year = new Date().getFullYear();

test("report pages print what is on screen, and the finance report keeps the page's filters", async ({
  page,
  api,
}) => {
  const make = async (status: string) => {
    const client = `جهة ${uid()}`;
    const c = await api<{ id: string }>("POST", "/api/clients", { name: client });
    const name = `مشروع التقرير ${uid()}`;
    const p = await api<{ id: string }>("POST", "/api/projects", {
      clientId: c.id,
      name,
      expectedValue: 10000,
      status,
    });
    await api("PATCH", `/api/projects/${p.id}/finance/ctrl`, {
      version: 0,
      contractValue: 10000,
      contractDate: `${year}-01-15`,
    });
    return { client, clientId: c.id, name };
  };
  const mine = await make("active");
  const other = await make("completed");

  // On paper: the report shows, the way around it does not.
  await page.goto("/reports/portfolio");
  await expect(page.getByText(mine.name)).toBeVisible();
  await page.emulateMedia({ media: "print" });
  await expect(page.getByRole("heading", { name: "محفظة المشاريع" })).toBeVisible();
  await expect(page.getByText(mine.name)).toBeVisible();
  await expect(page.getByRole("button", { name: "طباعة / PDF" })).toBeHidden();
  await page.goto("/reports/execution");
  await expect(page.getByRole("heading", { name: "التنفيذ والإنتاجية" })).toBeVisible();
  await expect(page.getByRole("table")).toBeVisible();
  await page.emulateMedia({ media: "screen" });

  // One client's report: that client only, named, with the project's real status.
  await page.goto(`/finance?client=${mine.clientId}`);
  await page.getByRole("link", { name: "التقرير المالي" }).first().click();
  await expect(page).toHaveURL(new RegExp(`client=${mine.clientId}`));
  // The pages themselves; the hidden copy they are measured from is not labelled.
  const sheet = page.getByLabel(/^صفحة \d+ من/);
  await expect(sheet.getByText(`العميل: ${mine.client}`)).toBeVisible();
  const row = sheet.locator("tr").filter({ hasText: mine.name }).first();
  await expect(row).toContainText("جاري التنفيذ");
  await expect(sheet.getByText(other.name)).toHaveCount(0);
  await expect(sheet.getByText("مالية الشركة", { exact: true })).toHaveCount(0);
});

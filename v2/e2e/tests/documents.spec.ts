import { clientWithProject, expect, test } from "./fixtures";

test("a document walks draft → review → approved → outgoing, and the list shows the wait", async ({
  page,
  api,
}) => {
  const { projectId } = await clientWithProject(api);
  const doc = await api<{ id: string }>("POST", `/api/projects/${projectId}/documents`, {
    kind: "contract",
    template: "blank",
  });
  await api("POST", `/api/documents/${doc.id}/status`, { to: "review", version: 1 });

  await page.goto("/documents");
  await expect(page.getByText("بانتظار الاعتماد منذ اليوم").first()).toBeVisible();

  await page.goto(`/projects/${projectId}/documents/${doc.id}`);
  const steps = page.getByRole("list", { name: "مراحل المستند" });
  await expect(steps.locator("[aria-current=step]")).toContainText("مراجعة");
  // Confirmations are the platform's own dialog (never the browser's), with the action named.
  // No spec fills «بيانات الجهة», so approving names what the contract would print as dots.
  await page.getByRole("button", { name: "اعتماد", exact: true }).click();
  const ask = page.getByRole("alertdialog");
  await expect(ask).toContainText("بيانات الجهة ناقصة");
  await expect(ask).toContainText("الرقم الضريبي");
  await ask.getByRole("button", { name: "اعتماد كما هو" }).click();
  await expect(steps.locator("[aria-current=step]")).toContainText("معتمد");
  await expect(page.getByRole("status").filter({ hasText: "اعتُمد المستند" })).toBeVisible();
  await page.getByRole("button", { name: "تسجيل صادر" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "تسجيل الصادر" }).click();
  await expect(steps.locator("[aria-current=step]")).toContainText("صادر");
});

test("«الإعدادات» opens on an overview that names what «بيانات الجهة» lacks", async ({ page }) => {
  await page.goto("/settings");
  await expect(page).toHaveURL(/\/settings$/);
  await expect(page.getByRole("heading", { name: "الإعدادات", level: 1 })).toBeVisible();
  await expect(page.getByText(/ما ينقص:.*الرقم الضريبي/)).toBeVisible();
  await page.getByRole("link", { name: "أكملوها" }).first().click();
  await expect(page).toHaveURL(/\/settings\/org$/);
  await page.goto("/settings/appearance");
  await expect(page).toHaveURL(/\/settings\/account$/);
  await expect(page.getByRole("radiogroup", { name: "المظهر" })).toBeVisible();
});

test("«بيانات الجهة» shows how each kind is numbered and the default texts", async ({ page }) => {
  await page.goto("/settings/org");
  const numbering = page.getByRole("region", { name: "الترقيم" });
  await expect(numbering.getByText(/^PRJ-\d{4}-\d{4}$/)).toBeVisible();
  await expect(numbering.getByText("الصادر")).toBeVisible();
  await expect(page.getByRole("region", { name: "النصوص الافتراضية" })).toBeVisible();
});

test("«البيانات» downloads a full copy of the organisation's records", async ({ page }) => {
  await page.goto("/settings/data");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "تنزيل نسخة كاملة (JSON)" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^buad-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const data = JSON.parse(
    await new Promise<string>((resolve, reject) => {
      file.createReadStream().then((s) => {
        let text = "";
        s.on("data", (c) => (text += c));
        s.on("end", () => resolve(text));
        s.on("error", reject);
      }, reject);
    }),
  );
  expect(data.format).toBe("buad-export");
  expect(data.counts.clients).toBeGreaterThan(0);
  await expect(page.getByText(/آخر تنزيل/)).toBeVisible();
});

test("project file keeps a signed PDF pending and read-only for its uploader", async ({
  page,
  api,
}) => {
  const { projectId } = await clientWithProject(api);
  const { id } = await api<{ id: string }>("POST", `/api/projects/${projectId}/documents`, {
    kind: "contract",
    template: "blank",
    title: "عقد البرنامج",
  });
  await api("POST", `/api/documents/${id}/status`, { to: "approved", version: 1 });
  await page.goto(`/projects/${projectId}?view=reports`);
  await expect(page.getByRole("heading", { name: "العقود والخطابات" })).toBeVisible();
  await page.getByRole("button", { name: "رفع ملف" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.locator("select").first().selectOption("signed");
  await dialog.locator("input[type=file]").setInputFiles({
    name: "contract.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.7\n%%EOF"),
  });
  await dialog.locator("input[type=date]").fill("2026-02-12");
  await dialog.locator("select").last().selectOption(id);
  await dialog.getByRole("button", { name: "رفع", exact: true }).click();
  await expect(page.getByText("قيد التحقق", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "تأكيد التحقق" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "حذف contract" })).toHaveCount(0);
  await page.getByLabel("تصفية الملفات").selectOption("final");
  await expect(page.getByText("قيد التحقق", { exact: true })).toHaveCount(0);
  await page.getByLabel("تصفية الملفات").selectOption("signed");
  await expect(page.getByRole("link", { name: "تنزيل contract" })).toBeVisible();
});

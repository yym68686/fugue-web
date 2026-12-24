import { test, expect, type Locator, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { signToken } from "../../lib/auth/token";

const widths = [320, 390, 768, 1024, 1440];
const url = process.env.FUGUE_VISUAL_URL || "http://127.0.0.1:3318";
const fixtureOrigin = new URL(url);
const hasFixture = Boolean(process.env.FUGUE_VISUAL_FIXTURE && ["127.0.0.1", "localhost"].includes(fixtureOrigin.hostname));

async function noPageOverflow(page: Page) {
  expect(await page.evaluate(() => {
    const view = [...document.querySelectorAll(".main")].find((node) => node.getClientRects().length) ?? document.documentElement;
    return view.scrollWidth - view.clientWidth;
  })).toBeLessThanOrEqual(1);
}

async function expectHorizontalInset(surface: Locator, child: Locator, minimum: number) {
  await expect(child).toBeVisible();
  const outer = (await surface.boundingBox())!;
  const inner = (await child.boundingBox())!;
  expect(inner.x - outer.x).toBeGreaterThanOrEqual(minimum);
  expect(outer.x + outer.width - inner.x - inner.width).toBeGreaterThanOrEqual(minimum);
}

async function signIn(page: Page, admin: boolean, locale: "en" | "zh-CN", theme: "light" | "dark") {
  const email = admin ? "operator-with-a-long-display-identifier@example.invalid" : "member@example.invalid";
  await page.context().addCookies([
    { url, name: "fugue_session", value: signToken({ type: "session", email, provider: "email", verified: true, sessionVersion: 1 }, 300) },
    { url, name: "fg_locale", value: locale },
    { url, name: "fg_theme", value: theme },
  ]);
}

test("a slow project response shows the real route's structure and respects motion preferences", async ({ page }, info) => {
  test.skip(!hasFixture || !(Number(process.env.FUGUE_TEST_SKELETON_DELAY_MS) >= 1800),
    "Requires a slow local project fixture");
  await signIn(page, true, "zh-CN", "dark");
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/projects/fixture-project", { waitUntil: "commit" });
  const skeleton = page.locator('[data-skeleton="project"]');
  await expect(skeleton).toBeVisible();
  await expect(skeleton.getByText("项目 · 加载中…", { exact: true })).toHaveCount(1);
  await expect(skeleton.locator(".pstat-item")).toHaveCount(5);
  await expect(skeleton.locator(".svc-card")).toHaveCount(3);
  const firstShape = skeleton.locator(".sk-title");
  await expect(firstShape).toBeVisible();
  expect(await firstShape.evaluate(node => getComputedStyle(node).animationName)).toBe("skeleton-sweep");
  await expect(skeleton.locator(".sk-content :is(a,button,input,[tabindex])")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("project-skeleton-dark.png") });
  await expect(skeleton).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("International production platform");

  await signIn(page, true, "en", "light");
  await page.setViewportSize({ width: 320, height: 580 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/projects/fixture-project?service=fixture-app&tab=Logs", { waitUntil: "commit" });
  await expect(skeleton.locator(".sk-code-line")).toHaveCount(8);
  await expect(skeleton.locator(".svc-card")).toHaveCount(0);
  expect(await firstShape.evaluate(node => getComputedStyle(node).animationName)).toBe("none");
  await noPageOverflow(page);
  await page.screenshot({ path: info.outputPath("logs-route-skeleton-light-320.png") });
  await expect(skeleton).toHaveCount(0);
  await expect(page.getByText(/^Synthetic runtime log:/)).toBeVisible();
});

test("opening a file tab keeps the service visible while its tree loads", async ({ page }) => {
  test.skip(!hasFixture, "Requires the local visual fixture");
  await signIn(page, true, "en", "light");
  await page.setViewportSize({ width: 320, height: 580 });
  await page.goto("/projects/fixture-project?service=fixture-app");
  const deferredTree = Promise.withResolvers<void>();
  await page.route("**/api/console/apps/fixture-app/filesystem/tree**", async route => {
    await deferredTree.promise;
    await route.continue();
  });
  const loading = page.locator('[data-skeleton="file-tree"]');
  try {
    await page.getByRole("tab", { name: "Files", exact: true }).click();
    await expect(loading.locator(".fs-side .fs-row:visible")).toHaveCount(4);
    await expect(loading.locator(".fs-main")).toBeHidden();
    await expect(page.getByRole("heading", { name: "Project overview" })).toBeVisible();
    await noPageOverflow(page);
  } finally {
    deferredTree.resolve();
  }
  await expect(loading).toHaveCount(0);
  await expect(page.getByRole("treeitem", { name: /config.toml/ })).toBeVisible();
});

test("filesystem reads recover from a transient outage without switching replicas", async ({ page }) => {
  test.skip(!hasFixture, "Requires the local visual fixture");
  await signIn(page, false, "zh-CN", "dark");
  await page.setViewportSize({ width: 320, height: 760 });
  const pod = "fixture-app-0123456789-abcde";
  let failedRoots = 0;
  let directoryReads = 0;
  let fileAllowed = false;
  let fileFailures = 0;
  page.on("response", response => {
    if (response.url().endsWith("/filesystem/tree") && response.status() === 500) failedRoots++;
    if (new URL(response.url()).pathname.endsWith("/filesystem/file") && response.status() === 502) fileFailures++;
  });
  await page.route("**/api/console/apps/fixture-app/filesystem/tree**", async route => {
    const { searchParams } = new URL(route.request().url());
    if (!searchParams.has("path")) {
      expect(searchParams.has("pod")).toBe(false);
      if (failedRoots === 0) return route.fulfill({ status: 500, json: { error: "synthetic internal failure" } });
    } else {
      expect(searchParams.get("path")).toBe("/data");
      expect(searchParams.get("pod")).toBe(pod);
      if (++directoryReads <= 2) return route.fulfill({ status: 503, contentType: "text/html", body: "<html>proxy failure</html>" });
    }
    await route.continue();
  });
  await page.route("**/api/console/apps/fixture-app/filesystem/file?**", async route => {
    const { searchParams } = new URL(route.request().url());
    expect(searchParams.get("path")).toBe("/data/notes.txt");
    expect(searchParams.get("pod")).toBe(pod);
    if (!fileAllowed) return route.fulfill({ status: 403, json: { error: "Access denied" } });
    if (fileFailures === 0) return route.fulfill({ status: 502, contentType: "text/html", body: "<html>proxy failure</html>" });
    await route.continue();
  });

  await page.goto("/projects/fixture-project?service=fixture-app&tab=Files");
  const panel = page.getByRole("tabpanel");
  const dir = panel.getByRole("treeitem", { name: "data", exact: true });
  await expect(dir).toBeVisible();
  expect(failedRoots).toBe(1);
  await dir.focus();
  await dir.press("Enter");
  await expect(panel.getByRole("alert").filter({ hasText: "暂时无法访问文件，请重试。" })).toBeVisible();
  expect(directoryReads).toBe(2);
  await noPageOverflow(page);
  await panel.getByRole("button", { name: "重试打开 data" }).click();
  await expect(dir).toBeFocused();
  await panel.getByRole("treeitem", { name: /notes.txt/ }).click();
  await expect(panel.getByRole("alert").filter({ hasText: "Access denied" })).toBeVisible();
  fileAllowed = true;
  await panel.getByRole("button", { name: "重试", exact: true }).click();
  await expect(panel.getByRole("textbox", { name: "/data/notes.txt" })).toHaveValue(/visual-fixture/);
  expect(fileFailures).toBe(1);
  expect(directoryReads).toBe(3);
  await noPageOverflow(page);
});

test("new storage omits the reservation until a user selects a guarantee", async ({ page }) => {
  test.skip(!hasFixture, "Requires the local visual fixture");
  await signIn(page, false, "en", "light");
  await page.goto("/projects/new");
  await page.getByRole("button", { name: /Container image/ }).click();
  await page.locator("#project-image-ref").fill("example.invalid/storage:1");
  const volume = page.getByLabel("Persistent storage", { exact: true });
  await expect(volume).not.toBeChecked();
  await volume.check();
  const select = page.getByLabel("Space reservation");
  await expect(select).toHaveValue("platform");
  await page.getByLabel("Volume limit").fill("50Gi");
  await page.setViewportSize({ width: 390, height: 844 });
  await noPageOverflow(page);
  await page.route("**/api/console/projects/import-image", (route) =>
    route.fulfill({ status: 400, json: { error: "Local preview" } }));
  for (const policy of ["platform", "full"]) {
    if (policy === "full") await select.selectOption("full");
    const request = page.waitForRequest("**/api/console/projects/import-image");
    await page.getByRole("button", { name: "Create project and deploy" }).click();
    expect((await request).postDataJSON().volume).toEqual({ path: "/data", size: "50Gi", policy });
  }
});

test("storage preview binds confirmation to an explicit stopped-volume plan", async ({ page }) => {
  test.skip(!hasFixture, "Requires the local visual fixture");
  await signIn(page, false, "zh-CN", "light");
  await page.goto("/projects/fixture-project?service=fixture-app");
  await page.getByRole("tab", { name: "设置", exact: true }).click();
  const panel = page.getByRole("region", { name: "持久存储" });
  await expect(panel).toContainText("5.0 GiB / 8.0 GiB");
  await expect(panel).toContainText("3.0 GiB");
  await expect(panel).toContainText("空间紧张");
  await expect(panel).toContainText("26.0 GiB");
  await expect(panel).not.toContainText("共享池当前可用");
  await expect(panel.getByLabel("保留方式")).toHaveValue("platform");
  await expect(panel).toContainText("108 / 20000");
  await expect(panel).toContainText("8.0 GiB");
  await panel.getByLabel("保留方式").selectOption("full");
  await panel.getByLabel("新上限").fill("24Gi");
  await panel.getByRole("button", { name: "预览容量变更" }).click();
  await expect(panel).toContainText("请暂停应用");
  await expect(panel.getByRole("button", { name: "核对换卷计划" })).toHaveCount(0);
  await panel.getByLabel("新上限").fill("20Gi");
  await panel.getByRole("button", { name: "预览容量变更" }).click();
  await expect(panel).toContainText("20Gi / 20Gi");
  await expect(panel).toContainText("14.0 GiB / 34.0 GiB / 26.0 GiB");
  await page.setViewportSize({ width: 390, height: 844 });
  await noPageOverflow(page);
  await panel.getByRole("button", { name: "核对换卷计划" }).click();
  await page.getByRole("button", { name: "同意停机并换卷" }).click();
  await expect(panel).toContainText("fixture-copy");
  await expect(panel).toContainText("执行中");
  await expect(panel.getByRole("button", { name: "预览容量变更" })).toHaveCount(0);
  await page.route("**/api/console/apps/fixture-app/storage/capacity?view=allocation", route => route.fulfill({
    json: { ok: true, result: {
      desired: { storage_size: "20Gi" }, effective: { state: "legacy_unverified", accounting_basis: "unknown" },
      capabilities: { reservation: [] },
    } },
  }));
  await panel.getByRole("button", { name: "刷新", exact: true }).click();
  await expect(panel).toContainText("— / —");
  await expect(panel).toContainText("沿用原分配");
  await expect(panel).not.toContainText("0 B");
});

test("refreshing the Files tab starts a fresh read after retry is exhausted", async ({ page }) => {
  test.skip(!hasFixture, "Requires the local visual fixture");
  await signIn(page, false, "en", "light");
  let roots = 0;
  let unavailable = true;
  await page.route("**/api/console/apps/fixture-app/filesystem/tree**", async route => {
    roots++;
    if (unavailable) return route.fulfill({ status: 500, json: { error: "synthetic internal detail" } });
    await route.continue();
  });
  await page.goto("/projects/fixture-project?service=fixture-app");
  await page.getByRole("tab", { name: "Files", exact: true }).click();
  const panel = page.getByRole("tabpanel");
  await expect(panel.getByRole("alert")).toHaveText("File access is temporarily unavailable. Try again.");
  expect(roots).toBeGreaterThanOrEqual(2);
  const failedReads = roots;
  unavailable = false;
  await panel.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(panel.getByRole("treeitem", { name: /config.toml/ })).toBeVisible();
  await expect(panel.getByRole("alert")).toHaveCount(0);
  expect(roots).toBe(failedReads + 1);
});

test("entry points, protected routes and invalid templates keep their HTTP status", async ({ page }) => {
  expect((await page.request.get("/", { maxRedirects: 0 })).status()).toBe(200);
  const legacy = await page.request.get("/app", { maxRedirects: 0 });
  expect(legacy.status()).toBe(307);
  expect(legacy.headers()["location"]).toBe("/projects");
  expect((await page.request.get("/templates/invalid-test-token")).status()).toBe(404);
  for (const path of ["/projects/new", "/storage", "/profile", "/admin/settings", "/admin/storage", "/admin/services", "/admin/cluster"]) {
    const anonymous = await page.request.get(path, { maxRedirects: 0 });
    expect(anonymous.status(), path).toBe(307);
    expect(anonymous.headers()["location"]).toMatch(/^\/auth\/sign-in\b/);
  }

  if (hasFixture) {
    await signIn(page, false, "en", "light");
    const home = await page.request.get("/", { maxRedirects: 0 });
    expect(home.status()).toBe(307);
    expect(home.headers()["location"]).toBe("/projects");
    for (const path of ["/admin/settings", "/admin/storage", "/admin/services", "/admin/cluster"]) {
      const member = await page.request.get(path, { maxRedirects: 0 });
      expect(member.status(), path).toBe(307);
      expect(member.headers()["location"]).toBe("/projects");
    }
  }
});

test("members can save a storage cap only for their own workspace", async ({ page, browser }) => {
  test.skip(!hasFixture || process.env.FUGUE_TEST_BILLING_WRITE !== "1", "Requires the local mutable billing fixture");
  const headers = { origin: fixtureOrigin.origin, "sec-fetch-site": "same-origin" };
  const cap = { cpuMillicores: 550, memoryMebibytes: 1600, storageGibibytes: 256 };
  const path = "/api/console/billing";
  expect((await page.request.patch(path, { data: cap, headers })).status()).toBe(401);
  await signIn(page, false, "en", "light");
  expect((await page.request.patch(path, {
    data: cap, headers: { origin: "https://other.invalid", "sec-fetch-site": "same-site" },
  })).status()).toBe(403);
  expect((await page.request.patch(path, { data: { ...cap, tenantId: "fixture-tenant-0" }, headers })).status()).toBe(400);
  expect((await page.request.patch(path, { data: { ...cap, storageGibibytes: 4 }, headers })).status()).toBe(409);

  await page.goto("/billing");
  await expect(page.getByLabel("CPU (cores)")).toHaveValue("0.55");
  await expect(page.getByLabel("Memory (GiB)")).toHaveValue("1.5625");
  const storage = page.getByLabel("Storage (GiB)");
  await expect(storage).toHaveValue("5");
  const save = page.getByRole("button", { name: "Save caps" });
  const capEvents = page.getByText("Cap change", { exact: true });
  const eventCount = await capEvents.count();
  await expect(save).toBeDisabled();
  await storage.fill("");
  await expect(page.getByRole("alert").filter({ hasText: "Resource caps must be non-negative" })).toBeVisible();
  await expect(save).toBeDisabled();
  await storage.fill("256");
  try {
    await save.click();
    await expect(save).toBeDisabled();
    await expect(storage).toHaveValue("256");
    await expect(page.getByText("Saved.", { exact: true })).toHaveCount(0);
    await expect(page.locator(".kpi-row").getByText("$2.66", { exact: true })).toBeVisible();
    await expect(capEvents).toHaveCount(eventCount + 1);
    expect((await page.request.patch(path, { data: cap, headers })).status()).toBe(200);
    await page.reload();
    await expect(storage).toHaveValue("256");
    await expect(capEvents).toHaveCount(eventCount + 1);
    const memberBilling = await (await page.request.get(path)).json();
    expect(memberBilling.result.managed_cap).toEqual({
      cpu_millicores: 550, memory_mebibytes: 1600, storage_gibibytes: 256,
    });

    const other = await browser.newPage({ baseURL: url });
    try {
      await signIn(other, true, "en", "light");
      const otherBilling = await (await other.request.get(path)).json();
      expect(otherBilling.result.managed_cap.storage_gibibytes).toBe(20);
    } finally {
      await other.close();
    }
  } finally {
    await page.request.patch(path, { data: { ...cap, storageGibibytes: 5 }, headers });
  }
});

for (const width of widths) {
  test(`public pages reflow at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width < 500 ? 568 : 900 });
    await page.emulateMedia({ colorScheme: width === 390 || width === 1024 ? "dark" : "light" });
    for (const route of ["/", "/auth/sign-in", "/auth/sign-up", "/auth/finalize", "/pricing", "/docs", "/privacy", "/terms#refunds", "/support"]) {
      expect((await page.goto(route))?.ok()).toBe(true);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      if (route.startsWith("/auth/")) await expect(page.locator(".auth-brand")).toBeVisible();
      if (route === "/auth/finalize") await expect(page.getByRole("main").getByRole("alert")).toContainText("No sign-in token found");
      if (route === "/") {
        await expect(page.locator(".lp-hero")).toBeVisible();
        expect(await page.evaluate(() => [...document.fonts].some((font) => (
          font.family === "Space Grotesk" && font.status === "loaded"
        )))).toBe(true);
      }
      await noPageOverflow(page);
      await page.screenshot({ path: info.outputPath(`public-${route.replace(/[^a-z]+/g, "-")}.png`) });
    }
    await page.goto("/docs");
    const code = page.locator(".doc-code").first();
    await expect(code).toBeVisible();
    await expect(page.getByRole("button", { name: "Copy", exact: true }).first()).toBeVisible();
    if (width <= 390) expect(await code.evaluate((node) => node.scrollWidth)).toBeGreaterThan(await code.evaluate((node) => node.clientWidth));
  });

  test(`console and admin reflow at ${width}px`, async ({ page }, info) => {
    test.skip(!hasFixture, "Requires the local visual fixture");
    await page.setViewportSize({ width, height: width < 500 ? 568 : 900 });
    const useChinese = [390, 768].includes(width);
    const locale = useChinese ? "zh-CN" : "en";
    const theme = [768, 1024].includes(width) ? "dark" : "light";
    await signIn(page, true, locale, theme);
    for (const route of ["/projects", "/projects/new", "/projects/fixture-project?service=fixture-app", "/keys", "/billing", "/profile", "/servers", "/storage", "/admin/cluster", "/admin/services", "/admin/users", "/admin/storage", "/admin/settings"]) {
      expect((await page.goto(route))?.ok()).toBe(true);
      await expect(page.locator(".app:visible")).toHaveCount(1);
      await expect(page.locator(".page-skeleton:visible")).toHaveCount(0);
      await expect(page.locator("details, summary")).toHaveCount(0);
      if (route === "/projects") {
        const project = page.locator(".proj-card").filter({ hasText: "International production platform" });
        await expect(project.locator(".chip.ok")).toHaveText(useChinese ? "运行中" : "Running");
        await expect(project.getByText("fixture-project", { exact: true })).toHaveCount(0);
        await expect(project.getByRole("link")).toHaveAttribute("href", "/projects/fixture-project");
      }
      if (route === "/storage") await expect(page.locator(".storage-list button").first()).toBeVisible();
      if (route === "/billing") {
        const header = page.locator(".page .phead");
        await expect(header.getByRole("heading", { name: useChinese ? "账单与额度" : "Billing & credits" })).toBeVisible();
        await expect(header).not.toContainText(/Payment provider|支付服务商|Creem/i);
        const topUp = header.getByRole("button", { name: useChinese ? "充值额度" : "Add credits" });
        await topUp.click();
        const checkout = page.getByRole("dialog", { name: useChinese ? "充值额度" : "Add credits" });
        await expect(checkout.locator(".payment-disclosure")).toContainText(/Creem/);
        await page.keyboard.press("Escape");
        await expect(checkout).toHaveCount(0);
        await expect(topUp).toBeFocused();
        const caps = page.locator(".panel").filter({ has: page.getByRole("heading", { name: useChinese ? "资源上限" : "Resource caps", exact: true }) });
        await expect(caps.getByRole("spinbutton")).toHaveCount(3);
        await expect(caps.getByRole("button", { name: useChinese ? "保存上限" : "Save caps" })).toBeDisabled();
        await expect(caps).not.toContainText(/At the current caps|This changes the workspace quota|Saved\.|按当前上限，预计|这里调整的是工作区资源上限|已保存。/);
        await expect(page.locator(".kpi-row")).toContainText(useChinese ? "预计每月" : "Monthly estimate");
        await expect(page.locator(".kpi-row")).toContainText(useChinese ? "小时/月" : "hr/month");
      }
      if (route === "/admin/storage" && width === 320) {
        await expect(page.locator(".admin-storage-mobile").getByText("fixture-bucket / /visual-fixture")).toBeVisible();
        await expect(page.getByRole("heading", { name: "Storage maintenance jobs" })).toBeVisible();
      }
      if (route === "/admin/cluster") {
        await expect(page.locator(".phead .meta")).toHaveCount(0);
        const table = page.locator(".tbl-cluster");
        await expect(table.locator("tbody .node-nm").first()).toBeVisible();
        await expect(table.getByRole("columnheader", { name: useChinese ? "国家／地区" : "Country / region" })).toBeVisible();
        await page.getByRole("button", { name: useChinese ? "全部列" : "All columns", exact: true }).click();
        await expect(table.getByRole("columnheader", { name: useChinese ? "服务数量" : "Service count" })).toBeVisible();
        const location = (node: string) => table.getByRole("row").filter({ has: page.getByRole("button", { name: node, exact: true }) }).locator(".cluster-region");
        const us = location("node-abcdefghij-0123456789-production-ipv6");
        const de = location("node-draining");
        await expect(us.locator(".country-label-text")).toHaveText(useChinese ? "美国" : "United States");
        await expect(us.locator(".country-label-flag")).toHaveText("🇺🇸");
        await expect(de.locator(".country-label-text")).toHaveText(useChinese ? "德国" : "Germany");
        await expect(de.locator(".country-label-flag")).toHaveText("🇩🇪");
        await expect(location("node-unavailable")).toHaveText(useChinese ? "亚太地区" : "Asia Pacific");
        await expect(location("node-unknown-region")).toHaveText(useChinese ? "未知区域" : "Unknown region");
        await expect(location("node-unavailable").locator(".country-label-flag")).toHaveCount(0);
        if (useChinese) {
          const node = table.locator("tbody .node-nm").first();
          await node.click();
          const dialog = page.getByRole("dialog");
          await expect(dialog.locator(".country-label-text")).toHaveText("美国");
          await expect(dialog.locator(".country-label-flag")).toHaveText("🇺🇸");
          await page.keyboard.press("Escape");
          await expect(node).toBeFocused();
        }
      }
      if (route === "/admin/services") {
        const table = page.locator(".tbl-services");
        const serviceName = table.locator(".service-trigger").first();
        await expect(serviceName).toBeVisible();
        await expect(table.getByRole("columnheader", { name: useChinese ? "用户" : "User", exact: true })).toBeVisible();
        await expect(serviceName).toHaveCSS("white-space", "nowrap");
        const services = page.locator(".services-panel");
        await expectHorizontalInset(services, services.locator(".services-controls button").first(), 16);
        if (width <= 390) expect(await services.locator(".table-scroll").evaluate(el => el.scrollWidth - el.clientWidth)).toBeGreaterThan(0);
      }
      if (route === "/admin/users") {
        const header = page.locator(".users-header");
        const heading = header.getByRole("heading", { level: 1 });
        const search = header.getByRole("searchbox");
        const filters = header.getByRole("button", { name: useChinese ? "筛选" : "Filters", exact: true });
        await expect(search).toBeInViewport({ ratio: 1 });
        await expect(filters).toBeInViewport({ ratio: 1 });
        await expect(page.getByRole("heading", { level: 2 })).toHaveCount(0);
        const titleBox = (await heading.boundingBox())!;
        const searchBox = (await search.boundingBox())!;
        const filterBox = (await filters.boundingBox())!;
        expect(Math.abs(searchBox.y + searchBox.height / 2 - filterBox.y - filterBox.height / 2)).toBeLessThanOrEqual(1);
        if (width <= 768) expect(searchBox.y).toBeGreaterThan(titleBox.y + titleBox.height);
        else expect(searchBox.x).toBeGreaterThan(titleBox.x + titleBox.width);
        const counts = header.locator(".users-counts > span");
        await expect(counts).toHaveText(useChinese ? ["2 个用户", "2 个正常", "1 名管理员"] : ["2 users", "2 active", "1 admins"]);
        expect(await counts.evaluateAll(nodes => new Set(nodes.map(el => el.getBoundingClientRect().top)).size)).toBe(1);
        const balance = page.getByRole("row", { name: /member@example\.invalid/ }).getByText("$0.00", { exact: true });
        await expect(balance).toHaveCSS("color", theme === "light" ? "rgb(170, 36, 58)" : "rgb(255, 93, 107)");
        const fundedBalance = page.getByRole("row", { name: /operator-with-a-long-display-identifier/ }).getByText("$23,141.00", { exact: true });
        await expect(fundedBalance).not.toHaveCSS("color", await balance.evaluate(el => getComputedStyle(el).color));
        if (width <= 390) {
          const region = page.getByRole("region", { name: useChinese ? "所有用户" : "All users", exact: true });
          expect(await region.evaluate(el => { el.scrollLeft = el.scrollWidth; return el.scrollLeft; })).toBeGreaterThan(0);
          expect((await search.boundingBox())!.x).toBe(searchBox.x);
          await region.evaluate(el => { el.scrollLeft = 0; });
        }
      }
      if (route === "/servers") {
        const key = page.locator(".server-key-row").filter({ hasText: "Visual fixture node key" });
        const panel = page.locator(".panel").filter({ has: key });
        await expectHorizontalInset(panel, key.locator(".main-col"), 15);
      }
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      await test.step(`Check overflow at ${route}`, () => noPageOverflow(page));
      await page.screenshot({ path: info.outputPath(`console-${route.replace(/[^a-z]+/g, "-")}.png`) });
    }
  });
}

test("server records expose workload measurements and keep filters and focus", async ({ page }) => {
  test.skip(!hasFixture, "Requires the local visual fixture");
  await signIn(page, false, "en", "light");
  await page.setViewportSize({ width: 320, height: 680 });
  await page.goto("/servers");
  const inventory = page.getByRole("region", { name: "Server inventory" });
  await expect(inventory.getByRole("columnheader", { name: "Country / region" })).toBeVisible();
  await expect(inventory.getByRole("button", { name: /Details|Explanation/ })).toHaveCount(0);
  await expect(inventory.getByText("Germany")).toBeVisible();
  await noPageOverflow(page);
  expect(await inventory.evaluate(el => el.scrollWidth - el.clientWidth)).toBeGreaterThan(0);
  const filter = page.getByRole("button", { name: "Filters", exact: true });
  await filter.click();
  await page.getByLabel("Server ownership", { exact: true }).selectOption("owned");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(inventory.getByText("Fixture shared server")).toHaveCount(0);
  const server = inventory.getByRole("button", { name: "Fixture owned server" });
  await server.click();
  const dialog = page.getByRole("dialog", { name: "Fixture owned server" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("tab", { name: "Overview" }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("tab", { name: "Workloads" })).toBeFocused();
  await dialog.getByRole("button", { name: "CPU requested" }).click();
  await expect(dialog.getByRole("row").nth(1)).toContainText("fixture-cluster-workload");
  await expect(dialog.getByRole("row", { name: /idle-app/ }).getByRole("cell", { name: "0", exact: true })).toHaveCount(2);
  await expect(dialog.getByRole("row", { name: /pending-app/ }).getByRole("cell", { name: "—", exact: true })).toHaveCount(2);
  await page.mouse.click(1, 1);
  await expect(dialog).toHaveCount(0);
  await expect(server).toBeFocused();
  await page.getByRole("searchbox", { name: "Search servers" }).fill("nothing-matches");
  await expect(page.getByText("No matching servers.")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(inventory.getByText("Fixture shared server")).toBeVisible();
});

test("admin users open details directly and retain billing controls and disk breakdowns", async ({ page }) => {
  test.skip(!hasFixture, "Requires the local visual fixture");
  await signIn(page, true, "en", "dark");
  await page.goto("/admin/users");
  const table = page.getByRole("table");
  await expect(table.getByRole("columnheader", { name: "Role", exact: true })).toBeVisible();
  await expect(table.getByRole("button", { name: /Details|Explanation/ })).toHaveCount(0);
  const adminEmail = "operator-with-a-long-display-identifier@example.invalid";
  const admin = table.getByRole("row").filter({ hasText: adminEmail });
  await expect(admin.getByText("250m", { exact: true })).toBeVisible();
  await admin.getByText("Admin", { exact: true }).click();
  const adminDialog = page.getByRole("dialog", { name: adminEmail });
  await expect(adminDialog.getByRole("button", { name: "Ban", exact: true })).toHaveCount(0);
  await adminDialog.getByRole("button", { name: "Limits" }).click();
  const limits = page.getByRole("dialog", { name: "Adjust resource limits" });
  await expect(limits).toBeVisible();
  await limits.getByRole("button", { name: "Cancel" }).click();
  await expect(adminDialog.getByRole("button", { name: "Limits" })).toBeFocused();
  const adminDisk = adminDialog.getByRole("button", { name: "Disk usage 8.0 MiB" });
  await adminDisk.hover();
  const details = adminDialog.locator(".disk-usage-popover");
  await expect(details.getByText("4.0 MiB / 1.0 GiB")).toBeVisible();
  await expect(details.getByText("1.0 MiB", { exact: true })).toBeVisible();
  await expect(details.getByText("3.0 MiB", { exact: true })).toBeVisible();
  await adminDialog.getByRole("heading").hover();
  await expect(details).toBeHidden();
  await page.mouse.click(4, 4);
  await expect(adminDialog).toHaveCount(0);
  await expect(admin.getByRole("button", { name: adminEmail })).toBeFocused();
  await table.getByRole("button", { name: "Disk usage", exact: true }).click();
  await expect(table.getByRole("columnheader", { name: "Disk usage" })).toHaveAttribute("aria-sort", "descending");

  await page.setViewportSize({ width: 320, height: 568 });
  await page.getByRole("searchbox", { name: "Search users" }).fill("visual test member");
  await expect(page.locator(".users-counts").getByRole("status")).toHaveText("Matches: 1 / 2");
  await expect(table.getByRole("rowheader")).toHaveText(["member@example.invalid"]);
  const member = table.getByRole("button", { name: "member@example.invalid" });
  await member.press("Enter");
  const memberDialog = page.getByRole("dialog", { name: "member@example.invalid" });
  await expect(memberDialog.locator(".user-balance-empty")).toHaveText("$0.00");
  const memberDisk = memberDialog.getByRole("button", { name: "Disk usage ≥ 3.0 MiB" });
  await memberDisk.scrollIntoViewIfNeeded();
  await memberDisk.focus();
  await memberDisk.press("Enter");
  const partial = memberDialog.locator(".disk-usage-popover");
  await expect(partial.getByText("2.0 MiB / 1.0 GiB")).toBeVisible();
  await expect(partial.getByText("≥ 1.0 MiB")).toBeVisible();
  await expect(partial.getByText("Application images")).toBeVisible();
  await expect(partial.getByText("—", { exact: true })).toBeVisible();
  await noPageOverflow(page);
  await page.keyboard.press("Escape");
  await expect(partial).toBeHidden();
  await memberDialog.getByRole("button", { name: "Ban", exact: true }).click();
  const ban = page.getByRole("dialog", { name: "Ban user" });
  await expect(ban.getByText(/credentials and managed app deployments/)).toBeVisible();
  await ban.getByRole("button", { name: "Cancel" }).click();
  await page.keyboard.press("Escape");
  await expect(member).toBeFocused();
});

test("admin users can filter localized roles without changing account state", async ({ page }) => {
  test.skip(!hasFixture, "Requires the local visual fixture");
  await page.setViewportSize({ width: 320, height: 568 });
  await signIn(page, true, "zh-CN", "light");
  await page.goto("/admin/users");
  const counts = page.locator(".users-counts > span");
  const results = page.locator(".users-counts").getByRole("status");
  await expect(results).toHaveText("2 个用户");
  await page.getByRole("button", { name: "筛选", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "筛选" });
  await dialog.getByRole("combobox", { name: "角色" }).selectOption("member");
  await dialog.getByRole("button", { name: "关闭" }).click();
  await expect(page.getByRole("button", { name: "筛选（1）" })).toBeFocused();
  await expect(page.getByRole("rowheader")).toHaveText(["member@example.invalid"]);
  await expect(page.getByRole("cell", { name: "成员", exact: true })).toBeVisible();
  await expect(results).toHaveText("匹配 1 / 2");
  const search = page.getByRole("searchbox", { name: "搜索用户" });
  await search.fill("no-result@example.invalid");
  await expect(results).toHaveText("匹配 0 / 2");
  await expect(page.getByText("没有符合条件的用户。")).toBeVisible();
  await expect(counts).toHaveText(["匹配 0 / 2", "2 个正常", "1 名管理员"]);
  expect(await counts.evaluateAll(nodes => new Set(nodes.map(el => el.getBoundingClientRect().top)).size)).toBe(1);
  const clear = page.getByRole("button", { name: "清除筛选", exact: true });
  await expect(clear).toBeInViewport({ ratio: 1 });
  await noPageOverflow(page);
  await clear.click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");
  await expect(results).toHaveText("2 个用户");
  await expect(page.getByRole("rowheader")).toHaveCount(2);
});

test("admin users loading reserves the header toolbar and one count line", async ({ page }) => {
  test.skip(!hasFixture || Number(process.env.FUGUE_TEST_SKELETON_DELAY_MS ?? 0) < 1800, "Requires delayed inventory");
  await signIn(page, true, "en", "light");
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/admin/users", { waitUntil: "commit" });
  const skeleton = page.locator('[data-skeleton="users"]');
  await expect(skeleton.locator(".users-header .users-controls .sk")).toHaveCount(2);
  await expect(skeleton.locator(".users-header .sk-page-heading > .sk-line")).toHaveCount(1);
  await expect(skeleton.locator(".admin-users-table th")).toHaveCount(8);
  await expect(skeleton.locator(".sk-content :is(button,input,[tabindex])")).toHaveCount(0);
  await noPageOverflow(page);
  await expect(skeleton).toHaveCount(0);
  await expect(page.locator(".users-header").getByRole("searchbox")).toBeVisible();
});

test("a service card opens the last failure separately from Manage and Logs", async ({ page }) => {
  test.skip(!hasFixture, "Requires the local visual fixture");
  await page.setViewportSize({ width: 320, height: 568 });
  await signIn(page, false, "zh-CN", "dark");
  await page.goto("/projects/fixture-project");

  const cards = page.locator(".svc-card");
  const app = cards.filter({ hasText: "release-verification-console-worker" });
  const actions = app.locator(".svc-card-foot");
  const failure = actions.getByRole("button", { name: "最近一次失败" });
  const summary = "Database resize could not lower the effective memory request.";
  await expect(actions.getByRole("button")).toHaveText(["管理", "日志", "最近一次失败"]);
  await expect(cards.filter({ hasText: "Fixture database" }).getByRole("button", { name: "最近一次失败" })).toHaveCount(0);
  await expect(app).not.toContainText(summary);
  await noPageOverflow(page);

  await failure.focus();
  await failure.press("Enter");
  const dialog = page.getByRole("dialog", { name: "最近一次失败" });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(summary);
  await expect(dialog).toContainText("long-diagnostic-token-".repeat(32));
  await expect(dialog).toContainText("fixture-failed-resize");
  expect(await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(failure).toBeFocused();

  await failure.click();
  await dialog.getByRole("button", { name: "关闭", exact: true }).click();
  await expect(failure).toBeFocused();
  await actions.getByRole("button", { name: "日志", exact: true }).click();
  await expect(page.getByRole("tab", { name: "日志", exact: true })).toHaveAttribute("aria-selected", "true");
});

test("service actions are always visible and require confirmation for restart, pause, and deletion", async ({ page }) => {
  test.skip(!hasFixture, "Requires the local visual fixture");
  await signIn(page, false, "en", "light");
  await page.goto("/projects/fixture-project?service=fixture-app&tab=Settings");

  const card = page.getByRole("region", { name: "Service actions" });
  await expect(card.getByRole("heading", { name: "Service actions" })).toBeVisible();
  await expect(card.locator("details, summary")).toHaveCount(0);
  await expect(card.getByRole("button")).toHaveText(["Restart", "Pause", "Delete"]);

  await page.setViewportSize({ width: 320, height: 568 });
  await expect(card).toContainText("Scale to 0, stopping external traffic but keeping the configuration.");
  await expect(card).toContainText("Permanently delete this service and its resources.");
  await card.scrollIntoViewIfNeeded();
  await noPageOverflow(page);

  const mutations: string[] = [];
  await page.route("**/api/console/apps/fixture-app**", async (route) => {
    if (["GET", "HEAD"].includes(route.request().method())) return route.continue();
    mutations.push(route.request().method());
    await route.abort();
  });

  for (const action of ["Restart", "Pause"] as const) {
    const button = card.getByRole("button", { name: action, exact: true });
    await button.focus();
    await button.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Confirm", exact: true });
    await expect(dialog).toContainText(`${action} this service?`);
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(button).toBeFocused();
  }

  const deleteButton = card.getByRole("button", { name: "Delete", exact: true });
  await deleteButton.click();
  const deleteDialog = page.getByRole("dialog", { name: "Delete service", exact: true });
  await expect(deleteDialog).toContainText("This action cannot be undone");
  await expect(deleteDialog.getByRole("button", { name: "Permanently delete" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(deleteDialog).toBeHidden();
  await expect(deleteButton).toBeFocused();
  expect(mutations).toEqual([]);
});

test("a recovered database resize appears only as history in the app details", async ({ page }) => {
  test.skip(!hasFixture, "Requires the local visual fixture");
  await signIn(page, false, "en", "light");
  await page.goto("/projects/fixture-recovered-project");

  const card = page.locator(".svc-card").filter({ hasText: "Recovered resize service" });
  await expect(card.locator(".svc-card-foot").getByRole("button")).toHaveText(["Manage", "Logs"]);
  await card.getByRole("button", { name: "Manage", exact: true }).click();
  const history = page.locator(".wb-failure.past");
  await expect(history).toContainText("A later database resize completed successfully.");
  await expect(page.locator(".wb-failure.live")).toHaveCount(0);
  const details = history.getByRole("button", { name: "Show details" });
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 900 });
    const dot = history.locator(".wb-failure-dot");
    const lead = history.locator(".wb-failure-lead > span:last-child");
    await expectHorizontalInset(history, dot, 12);
    await expectHorizontalInset(history, details, 12);
    const marker = (await dot.boundingBox())!;
    const message = (await lead.boundingBox())!;
    expect(marker.y).toBeGreaterThanOrEqual(message.y);
    expect(marker.y + marker.height).toBeLessThanOrEqual(message.y + message.height);
    await noPageOverflow(page);
  }
  await details.click();
  await expect(page.getByRole("dialog", { name: "Last failure" })).toContainText("fixture-recovered-failure");
});

test("project settings and long API errors keep their content inset", async ({ page }) => {
  test.skip(!hasFixture, "Requires the local visual fixture");
  await page.setViewportSize({ width: 320, height: 740 });
  await signIn(page, false, "en", "light");
  await page.goto("/projects/fixture-project?service=__project__");
  const sharing = page.locator(".panel").filter({ has: page.getByRole("heading", { name: "Share template" }) });
  await expectHorizontalInset(sharing, sharing.locator(".form-hint"), 16);

  const diagnostic = "unbroken-registry-reference-".repeat(16);
  await page.route("**/api/console/apps/fixture-app/domains", (route) =>
    route.fulfill({ status: 500, json: { error: diagnostic } }),
  );
  await page.goto("/projects/fixture-project?service=fixture-app");
  const error = page.locator(".wb-alert.err").filter({ hasText: diagnostic });
  await expect(error).toBeVisible();
  expect(await error.evaluate((box) => box.scrollWidth - box.clientWidth)).toBeLessThanOrEqual(1);
  await noPageOverflow(page);
});

test("disk usage is consistent across the project gallery, overview and service cards", async ({ page, browser }) => {
  test.skip(!hasFixture, "Requires the local visual fixture");
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, false, "en", "light");
  await page.goto("/projects");
  const project = page.locator(".proj-card").filter({ hasText: "Disk usage fixture" });
  const galleryMetric = project.getByRole("button", { name: /Disk usage/ });
  await expect(galleryMetric).toContainText("8.0 MiB");
  await galleryMetric.hover();
  const galleryPanel = project.locator(".disk-usage-popover");
  await expect(galleryPanel).toBeVisible();
  await expect(galleryPanel).toContainText("4.0 MiB / 1.0 GiB");
  await expect(galleryPanel).toContainText("1.0 MiB");
  await expect(galleryPanel.getByText("Image size", { exact: true })).toBeVisible();
  await expect(galleryPanel).toContainText("3.0 MiB");
  const unavailable = page.locator(".proj-card").filter({ hasText: "International production platform" });
  await expect(unavailable.getByRole("button", { name: /Disk usage/ })).toContainText("≥ 10.8 GiB");
  await page.keyboard.press("Escape");
  await expect(galleryPanel).toBeHidden();
  await project.getByRole("link", { name: "Disk usage fixture" }).click();

  const overviewMetric = page.locator(".pstat").getByRole("button", { name: /Disk usage/ });
  await expect(overviewMetric).toContainText("8.0 MiB");
  await expect(page.locator(".pstat-k").filter({ hasText: /Persistent disk|Ephemeral disk|Image size/ })).toHaveCount(0);
  const db = page.locator(".svc-card").filter({ hasText: "Disk database" });
  const metric = db.getByRole("button", { name: /Disk usage/ });
  await expect(metric).toContainText("≥ 4.2 MiB");
  for (const [name, total] of [["Disk workload", "2.5 MiB"], ["Disk worker", "2.3 MiB"]]) {
    const card = page.locator(".svc-card").filter({ hasText: name });
    const appMetric = card.getByRole("button", { name: /Disk usage/ });
    await expect(appMetric).toContainText(total);
    await appMetric.hover();
    const panel = card.locator(".disk-usage-popover");
    await expect(panel).toBeVisible();
    await expect(panel.locator("dl > div").filter({ has: page.getByText("Image size", { exact: true }) }).locator("dd")).toHaveText("2.0 MiB");
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
  }
  await metric.focus();
  await metric.press("Enter");
  const dbPanel = db.locator(".disk-usage-popover");
  await expect(dbPanel).toBeVisible();
  await expect(dbPanel).toContainText("4.0 MiB / 1.0 GiB");
  await expect(dbPanel).toContainText("256 KiB");
  await expect(dbPanel.getByText("Image size", { exact: true })).toBeVisible();
  await expect(dbPanel.getByText("Not measured", { exact: true })).toBeVisible();
  await expect(dbPanel.getByText("Configured image", { exact: true })).toBeVisible();
  await expect(dbPanel.locator("code")).toContainText("ghcr.io/example/managed-postgres:18-test@sha256:");
  await expect(dbPanel).toContainText("Database images are not included in project image usage.");
  await expect(page.locator(".svc-card")).toHaveCount(3);
  await metric.press("Escape");
  await expect(dbPanel).toBeHidden();
  await expect(metric).toBeFocused();
  await db.getByRole("button", { name: "Manage", exact: true }).click();
  await expect(page.getByRole("tab", { name: "Overview", exact: true })).toBeVisible();

  const touch = await browser.newPage({ baseURL: url, viewport: { width: 320, height: 720 }, hasTouch: true, isMobile: true });
  try {
    await signIn(touch, false, "zh-CN", "dark");
    await touch.goto("/projects/fixture-partial-disk-project");
    const total = touch.locator(".pstat").getByRole("button", { name: /磁盘用量/ });
    await expect(total).toContainText("≥ 6.2 MiB");
    const appCard = touch.locator(".svc-card").filter({ hasText: "Partial disk workload" });
    const appMetric = appCard.getByRole("button", { name: /磁盘用量/ });
    await expect(appMetric).toContainText("≥ 2.0 MiB");
    await appMetric.tap();
    await expect(appCard.locator(".disk-usage-popover")).toBeVisible();
    await expect(appCard.locator(".disk-usage-popover")).toContainText("镜像占用");
    await appMetric.tap();
    await expect(appCard.locator(".disk-usage-popover")).toBeHidden();
    await total.tap();
    const popover = touch.locator(".pstat .disk-usage-popover");
    await expect(popover).toBeVisible();
    await expect(popover).toContainText("持久盘");
    await expect(popover).toContainText("临时盘");
    await expect(popover).toContainText("镜像占用");
    await expect(popover).toContainText("≥ 2.0 MiB");
    await expect(popover).toContainText("部分磁盘用量未采集到。");
    const box = (await popover.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(320);
    await noPageOverflow(touch);
    await total.tap();
    await expect(popover).toBeHidden();
    const database = touch.locator(".svc-card").filter({ hasText: "Disk database" });
    await database.getByRole("button", { name: /磁盘用量/ }).tap();
    const databasePanel = database.locator(".disk-usage-popover");
    await expect(databasePanel).toBeVisible();
    await expect(databasePanel).toContainText("尚未测量");
    await expect(databasePanel).toContainText("配置镜像");
    expect(await databasePanel.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await noPageOverflow(touch);
  } finally {
    await touch.close();
  }
});

test("app status refreshes from project-scoped evidence and animates only while running", async ({ page }) => {
  test.skip(!hasFixture, "Requires the local visual fixture");
  const statusPath = "/api/console/projects/fixture-disk-project/live-status";
  expect((await page.request.get(statusPath)).status()).toBe(401);
  await signIn(page, false, "en", "dark");
  const status = await page.request.get(statusPath);
  expect(status.ok()).toBe(true);
  expect(status.headers()["cache-control"]).toBe("private, no-store");
  const { result } = await status.json();
  expect(result.map((app: { id: string }) => app.id)).toEqual(["fixture-disk-app", "fixture-disk-worker"]);

  await page.clock.install();
  await page.goto("/projects/fixture-disk-project");
  const workload = page.locator(".svc-card").filter({ hasText: "Disk workload" });
  const worker = page.locator(".svc-card").filter({ hasText: "Disk worker" });
  const indicator = workload.locator(".svc-card-phase");
  const dot = indicator.locator(".dot");
  await expect(indicator).toContainText("running");
  await expect(dot).toHaveClass("dot ok live");
  await expect(worker.locator(".svc-card-phase")).toContainText("unknown");
  await expect(worker.locator(".dot.live")).toHaveCount(0);
  expect(await dot.evaluate((el) => getComputedStyle(el, "::after").animationName)).toBe("service-running-pulse");
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await dot.evaluate((el) => getComputedStyle(el, "::after").animationName)).toBe("none");

  await page.route(statusPath, (route) => route.fulfill({ json: { ok: true, result: [{
    ...result[0], observed_status: { ...result[0].observed_status, fresh: false },
  }] } }));
  await page.clock.runFor(20_000);
  await expect(indicator).toContainText("unknown");
  await expect(dot).toHaveClass("dot warn");
  await workload.getByRole("button", { name: "Manage", exact: true }).click();
  await expect(page.locator(".svc-detail-head .chip")).toHaveText("unknown");
  await expect(page.getByRole("heading", { name: "Route unavailable" })).toBeVisible();

  await page.unroute(statusPath);
  await page.clock.runFor(20_000);
  await expect(page.locator(".svc-detail-head .chip")).toHaveText("running");
  await expect(page.getByRole("heading", { name: "Route unavailable" })).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Route", exact: true })).toHaveAttribute("aria-selected", "true");

  await signIn(page, false, "zh-CN", "dark");
  await page.goto("/projects/fixture-disk-project");
  await expect(workload.locator(".svc-card-phase")).toContainText("运行中");
  await expect(worker.locator(".svc-card-phase")).toContainText("未知");
  await workload.getByRole("button", { name: "管理", exact: true }).click();
  await expect(page.locator(".svc-detail-head .chip")).toHaveText("运行中");
});

test("the console footer reaches the viewport bottom and follows overflowing content", async ({ page }) => {
  test.skip(!hasFixture, "Requires the local visual fixture");
  await page.setViewportSize({ width: 1440, height: 1000 });
  await signIn(page, false, "zh-CN", "dark");
  await page.goto("/projects/fixture-project");

  const scroller = page.locator(".main:visible");
  const footer = scroller.locator(".console-footer");
  const footerBottom = () => footer.evaluate((element) => element.getBoundingClientRect().bottom);
  await expect(footer.getByRole("link")).toHaveCount(6);
  await expect.poll(footerBottom).toBe(1000);

  await page.setViewportSize({ width: 320, height: 1500 });
  await expect.poll(footerBottom).toBe(1500);
  await noPageOverflow(page);

  await page.setViewportSize({ width: 320, height: 400 });
  await expect(footer).not.toBeInViewport();
  await scroller.evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await expect.poll(async () => Math.abs(await footerBottom() - 400)).toBeLessThanOrEqual(1);
  await expect(footer.getByRole("link", { name: "support@fugue.pro" })).toBeInViewport();
});

test("the console grid keeps its shading when the cluster page scrolls", async ({ page }) => {
  test.skip(!hasFixture, "Requires the local visual fixture");
  await page.setViewportSize({ width: 1440, height: 400 });
  await signIn(page, true, "en", "dark");
  await page.goto("/admin/cluster");
  await expect(page.getByRole("button", { name: /^node-abcdefghij/ })).toBeVisible();

  const main = page.locator(".main:visible");
  const box = (await main.boundingBox())!;
  // Sample the unobstructed gutter where scrolling used to expose the raw grid.
  const clip = { x: box.x + 4, y: box.y + box.height - 160, width: 20, height: 60 };
  await main.evaluate((element) => { element.scrollTop = 0; });
  const before = await page.screenshot({ clip });
  await main.evaluate((element) => { element.scrollTop = 180; });
  await expect.poll(() => main.evaluate((element) => element.scrollTop)).toBe(180);
  const after = await page.screenshot({ clip });
  expect(after.equals(before)).toBe(true);
});

test("mobile disclosure, focus-safe modal and member roles", async ({ page, browser }, info) => {
  test.skip(!hasFixture, "Requires the local visual fixture");
  await page.setViewportSize({ width: 320, height: 568 });
  await signIn(page, false, "en", "light");
  await page.goto("/keys");
  const menu = page.getByRole("button", { name: "Main navigation" });
  await menu.focus();
  await page.keyboard.press("Enter");
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await expect(nav.getByRole("link", { name: "Access keys" })).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("link", { name: "Cluster" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(menu).toBeFocused();
  const more = page.getByLabel("More actions");
  await more.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Edit API key" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeInViewport();
  await page.screenshot({ path: info.outputPath("320-key-modal.png") });
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeFocused();
  const touch = await browser.newPage({ baseURL: url, viewport: { width: 390, height: 740 }, hasTouch: true, isMobile: true });
  try {
    await signIn(touch, true, "en", "light");
    await touch.goto("/projects");
    await touch.getByRole("button", { name: "Account menu" }).tap();
    await touch.getByRole("button", { name: /^Theme/ }).tap();
    await expect(touch.getByRole("group", { name: "Theme" })).toBeVisible();
    await touch.getByRole("button", { name: "Dark", exact: true }).tap();
    await expect(touch.locator("html")).toHaveAttribute("data-theme", "dark");
  } finally {
    await touch.close();
  }
});

test("account submenus retain pointer intent and keyboard escape", async ({ page }, info) => {
  test.skip(!hasFixture, "Requires the local visual fixture");
  await page.setViewportSize({ width: 1440, height: 900 });
  await signIn(page, true, "en", "light");
  await page.goto("/projects");
  const trigger = page.getByRole("button", { name: "Account menu" });
  await trigger.click();
  const theme = page.getByRole("button", { name: /^Theme/ });
  await theme.hover();
  const items = page.getByRole("group", { name: "Theme" });
  await expect(items).toBeVisible();
  const a = (await theme.boundingBox())!;
  const b = (await items.boundingBox())!;
  await page.mouse.move(a.x + 36, a.y + a.height / 2);
  await page.mouse.move(b.x + b.width - 16, b.y + b.height - 20, { steps: 14 });
  await expect(items).toBeVisible();
  await page.screenshot({ path: info.outputPath("1440-account-desktop.png") });
  await items.getByRole("button", { name: "Dark", exact: true }).focus();
  await page.keyboard.press("Escape");
  await expect(theme).toBeFocused();
  await expect(items).not.toBeVisible();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
});

test("mobile service routes, secrets and files reflow with real content", async ({ page }, info) => {
  test.skip(!hasFixture, "Requires the local visual fixture");
  await page.setViewportSize({ width: 390, height: 740 });
  await signIn(page, true, "en", "light");
  await page.goto("/projects/fixture-project?service=fixture-app");
  const overview = page.getByRole("region", { name: "Project overview" });
  await expect(overview.getByText("CPU usage", { exact: true })).toBeVisible();
  await expect(page.locator("details, summary")).toHaveCount(0);
  const panel = page.getByRole("tabpanel");
  await expect(panel.getByText("verify-this-long-domain-for-visual-regression.example.invalid", { exact: true })).toBeVisible();
  const dnsTarget = "d-0123456789abcdef0123.dns.fugue.pro";
  await expect(panel.getByText(dnsTarget, { exact: true })).toBeVisible();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await panel.getByRole("button", { name: "Copy: DNS target", exact: true }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(dnsTarget);
  const dns = panel.getByRole("button", { name: "DNS TXT", exact: true });
  await expectHorizontalInset(panel.locator(".domains-table"), dns, 16);
  await dns.click();
  await expect(page.getByRole("dialog", { name: /^DNS TXT/ }).getByText("synthetic-txt-value", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dns).toBeFocused();
  await expect(panel.getByLabel("More actions")).toBeInViewport();
  await panel.getByLabel("More actions").click();
  await expect(panel.getByRole("button", { name: "Verify", exact: true })).toBeInViewport();
  await noPageOverflow(page);
  await page.screenshot({ path: info.outputPath("390-service-route.png") });

  await page.getByRole("tab", { name: "Environment variables" }).click();
  await expect(overview.getByRole("heading", { name: "Project overview" })).toBeVisible();
  const env = panel.locator('input[type="password"]').first();
  await expect(env).toBeVisible();
  await expect(panel.locator('input[value="DEMO_CREDENTIAL"]')).toBeVisible();
  await noPageOverflow(page);
  await page.screenshot({ path: info.outputPath("390-service-env.png") });

  await page.getByRole("tab", { name: "Logs", exact: true }).click();
  await expect(panel.getByText(/Synthetic runtime log/)).toBeVisible();
  await noPageOverflow(page);

  await page.getByRole("tab", { name: "Files", exact: true }).click();
  await panel.getByRole("treeitem", { name: /config.toml/ }).click();
  await expect(panel.getByRole("button", { name: "Back to files" })).toBeVisible();
  await expect(panel.locator("textarea")).toHaveValue(/visual-fixture/);
  await noPageOverflow(page);
  await page.screenshot({ path: info.outputPath("390-service-files.png") });
  await panel.locator("textarea").fill("name = \"not-saved\"");
  await panel.getByRole("button", { name: "Back to files" }).click();
  const warning = page.getByRole("dialog", { name: "Discard unsaved edits?" });
  await expect(warning).toBeVisible();
  await warning.getByRole("button", { name: "Cancel" }).click();
  await expect(panel.locator("textarea")).toHaveValue(/not-saved/);
  await panel.getByRole("button", { name: "Back to files" }).click();
  await warning.getByRole("button", { name: "Discard edits" }).click();
  await expect(panel.getByRole("treeitem", { name: /config.toml/ })).toBeVisible();

  await page.getByRole("tab", { name: "Images", exact: true }).click();
  await expect(panel.getByText("Current", { exact: true }).first()).toBeVisible();
  await noPageOverflow(page);

  await page.getByRole("tab", { name: "Observability", exact: true }).click();
  await expect(panel.getByRole("button", { name: "24 hours" })).toBeVisible();
  await expect(panel.getByText("/long-audit-route/isolated-browser-fixture", { exact: true })).toBeVisible();
  await panel.locator(".request-table").getByRole("button", { name: "Details", exact: true }).click();
  const request = page.getByRole("dialog", { name: "Request", exact: true });
  await expect(request).toContainText("fixture-trace-01");
  await request.getByRole("button", { name: "Close" }).click();
  await noPageOverflow(page);
  await page.screenshot({ path: info.outputPath("390-service-observability.png") });
});

test("cluster network observations, protocol evidence, filters and recovery", async ({ page }, info) => {
  test.skip(!hasFixture, "Requires the local visual fixture");
  const endpoint = "/api/admin/cluster/network";
  expect((await page.request.get(endpoint)).status()).toBe(401);
  await signIn(page, false, "en", "light");
  expect((await page.request.get(endpoint)).status()).toBe(403);
  await signIn(page, true, "en", "light");
  expect((await page.request.get(endpoint+"?window=1y")).status()).toBe(400);
  expect((await page.request.get(endpoint+"?node=bad%2Fnode")).status()).toBe(400);
  const response = await page.request.get(endpoint);
  expect(response.headers()["cache-control"]).toContain("no-store");
  await page.setViewportSize({ width: 1440, height: 960 });
  await page.goto("/admin/cluster");
  await expect(page.locator(".tbl-cluster tbody tr").first()).toContainText("3.5%");
  const first = page.locator(".tbl-cluster tbody tr").first().getByRole("cell");
  await expect(first).toHaveCount(10);
  await expect(first.nth(3)).toHaveText("72%");
  await expect(first.last()).toBeInViewport({ratio:1});
  await page.getByRole("button", {name:"Network view"}).click();
  await expect(page.locator(".tbl-cluster tbody tr").first().getByRole("cell")).toHaveCount(7);
  await expect(page.locator(".tbl-cluster tbody tr").first().getByRole("cell").last()).toBeInViewport({ratio:1});
  await page.screenshot({ path: info.outputPath("network-list.png") });
  await page.getByRole("button", {name:"All columns"}).click();
  await page.getByRole("button", { name: "Compare peer networks" }).click();
  await expect(page.getByRole("dialog").getByText("AS64500")).toHaveCount(2);
  await page.keyboard.press("Escape");
  await page.locator(".cluster-node-trigger").first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Network quality" }).click();
  await expect(dialog.getByRole("slider")).toHaveCount(6);
  await expect(dialog.getByText("72159 ms")).toBeVisible();
  await dialog.getByRole("button", { name: /Disk writes/ }).click();
  await expect(dialog.getByText("7600 ms")).toBeVisible();
  await dialog.getByRole("button", { name: "7d" }).click();
  await dialog.getByRole("combobox").selectOption("10000");
  await expect(dialog.getByText("1%", {exact:true}).first()).toBeVisible();
  await page.screenshot({ path: info.outputPath("network-detail.png") });
  await dialog.getByRole("button", { name: "Protocol status" }).click();
  await expect(dialog.getByRole("row").filter({hasText:"Probe host"}).getByText("service.example.test")).toHaveCount(2);
  await expect(dialog.getByRole("row").filter({hasText:"Public address handshake"})).toContainText("YesNo");
  await expect(dialog.getByRole("row").filter({hasText:"Responses since listener start"})).toContainText("126");
  await expect(dialog.getByRole("row").filter({hasText:"Ready listener pod"})).toContainText("YesYes");
  await dialog.getByRole("button", { name: "Origin quality" }).click();
  await expect(dialog.getByText("8.5 s", { exact:true })).toBeVisible();
  await page.route("**/api/admin/cluster/network?**", route => route.fulfill({status:503,json:{}}), {times:1});
  await dialog.getByRole("button", {name:"Refresh network"}).click();
  await expect(dialog.getByText(/Previous network readings/)).toBeVisible();
  await expect(dialog.getByText("8.5 s", { exact:true })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 320, height: 840 });
  await signIn(page, true, "zh-CN", "dark");
  await page.reload();
  await noPageOverflow(page);
  await page.screenshot({ path: info.outputPath("network-mobile.png") });
  await page.locator(".cluster-node-trigger").first().click();
  await dialog.getByRole("button", {name:"网络质量"}).click();
  await expect(dialog.getByRole("slider")).toHaveCount(6);
  expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath("network-detail-mobile.png") });
});

test("node workload resource columns sort descending without treating missing metrics as zero", async ({ page }) => {
  test.skip(!hasFixture, "Requires the local visual fixture");
  await page.setViewportSize({ width: 320, height: 840 });
  await signIn(page, true, "zh-CN", "dark");
  await page.goto("/admin/cluster");
  await page.locator(".cluster-node-trigger").first().click();
  const dialog = page.getByRole("dialog");
  const region = dialog.getByRole("region", { name: "该节点上的工作负载（5）" });
  await expect(region).toBeVisible();
  const table = region.getByRole("table");
  expect(await region.evaluate(el => el.scrollWidth - el.clientWidth)).toBeGreaterThan(0);
  const rowNames = table.getByRole("rowheader");
  const app = "fixture-cluster-workload";
  const db = "postgres-db";
  const system = "fixture-storage-controllerfixture-system";
  await expect(table.getByRole("columnheader", { name: "用户", exact: true })).toBeVisible();
  await expect(table.getByRole("row").filter({ hasText: app })).toContainText("operator-with-a-long-display-identifier@example.invalid");
  await expect(table.getByRole("row").filter({ hasText: db })).toContainText("member@example.invalid");
  await expect(table.getByRole("row").filter({ hasText: "pending-app" }).getByRole("cell").nth(1)).toHaveText("—");
  await expect(table).not.toContainText("fixture-tenant");
  for (const [label, expected] of [
    ["请求 CPU", [app, db, system, "pending-app", "idle-app"]],
    ["实际 CPU", [db, system, app, "idle-app", "pending-app"]],
    ["请求内存", [db, app, system, "pending-app", "idle-app"]],
    ["实际内存", [db, system, app, "idle-app", "pending-app"]],
  ] as const) {
    const button = table.getByRole("button", { name: label, exact: true });
    await button.press("Enter");
    await expect(rowNames).toHaveText(expected.map(name => name === system ? /fixture-storage-controller\s*fixture-system/ : name));
    await expect(table.getByRole("columnheader", { name: label, exact: true })).toHaveAttribute("aria-sort", "descending");
    await expect(table.locator("[aria-sort]")).toHaveCount(1);
  }
  await expect(table.getByRole("row").filter({ hasText: db }).getByRole("cell").last()).toHaveText("512 MB");
  await expect(table.getByRole("row").filter({ hasText: "idle-app" }).getByRole("cell").last()).toHaveText("0");
  await expect(table.getByRole("row").filter({ hasText: "pending-app" }).getByRole("cell").last()).toHaveText("—");
  expect(await dialog.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.mouse.click(3, 430);
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".cluster-node-trigger").first()).toBeFocused();
  await noPageOverflow(page);
});

test("node refresh updates resource samples in place and keeps the last report on failure", async ({ page }) => {
  test.skip(!hasFixture, "Requires the local visual fixture");
  const endpoint = "**/api/admin/cluster/node-resources?**";
  const query = "/api/admin/cluster/node-resources?node=node-inventory";
  expect((await page.request.get(query)).status()).toBe(401);
  await signIn(page, false, "en", "light");
  expect((await page.request.get(query)).status()).toBe(403);
  await signIn(page, true, "en", "light");
  expect((await page.request.get("/api/admin/cluster/node-resources?node=%2F")).status()).toBe(400);
  await page.goto("/admin/cluster");
  await page.locator(".cluster-node-trigger").first().click();
  const dialog = page.getByRole("dialog");
  const system = dialog.getByRole("row").filter({ hasText: "fixture-storage-controller" });
  await expect(system).toContainText("System · StorageController");
  await expect(system).toContainText("≥ 451.29m");
  await expect(system.getByText("256 MB", { exact: true })).toBeVisible();
  await expect(system.getByRole("cell").nth(1)).toHaveText("—");
  const button = dialog.getByRole("button", { name: "Refresh", exact: true });
  await dialog.getByRole("button", { name: "Memory used", exact: true }).click();

  await page.route(endpoint, route => route.fulfill({ status: 503, json: {} }), { times: 1 });
  await button.click();
  await expect(dialog.getByRole("status")).toContainText("Showing the previous report.");
  await expect(system).toContainText("≥ 451.29m");

  await page.route(endpoint, async route => {
    expect(new URL(route.request().url()).searchParams.get("refresh_summary")).toBe("1");
    const response = await route.fetch();
    expect(response.ok()).toBe(true);
    expect(response.headers()["cache-control"]).toContain("no-store");
    const json = await response.json();
    json.summary.cpu.usage_percent = 62;
    json.report.services.find((row: { kind: string }) => row.kind === "StorageController").cpu_usage_millicores = 712.5;
    json.report.observed_at = "2026-11-26T09:01:02Z";
    await route.fulfill({ response, json });
  }, { times: 1 });
  await button.click();
  await expect(system).toContainText("≥ 712.5m");
  await expect(dialog.getByRole("status").locator("time")).toHaveAttribute("datetime", "2026-11-26T09:01:02Z");
  await expect(dialog.getByRole("status")).not.toContainText("Showing the previous report.");
  await expect(dialog.getByRole("columnheader", { name: "Memory used", exact: true })).toHaveAttribute("aria-sort", "descending");
  await expect(dialog.locator(".bar-val").first()).toHaveText("62%");
});

for (const theme of ["light", "dark"] as const) {
  test(`status colors remain distinct and readable in ${theme} mode`, async ({ page }, info) => {
    test.skip(!hasFixture, "Requires the local visual fixture");
    await page.setViewportSize({ width: theme === "light" ? 390 : 1440, height: 900 });
    // Use the opposite OS preference to verify that the explicit theme wins.
    await page.emulateMedia({ colorScheme: theme === "light" ? "dark" : "light" });
    await signIn(page, true, "en", theme);
    await page.goto("/admin/cluster");
    const table = page.locator(".tbl-cluster");
    const nodeName = "node-abcdefghij-0123456789-production-ipv6";
    const details = table.getByRole("button", { name: nodeName, exact: true });
    const row = table.getByRole("row").filter({ has: page.getByRole("button", { name: nodeName, exact: true }) });
    await page.getByRole("button", {name:"All columns"}).click();
    await expect(row.getByRole("cell")).toHaveCount(12);
    await expect(row.getByRole("cell").nth(1).locator(".country-label-text")).toHaveText("United States");
    await expect(row.getByRole("cell").nth(2)).toHaveText("4");
    await expect(table.getByRole("row").filter({ hasText: "node-draining" }).getByRole("cell").nth(2)).toHaveText("0");
    await expect(row.locator(".cluster-role-chip")).toHaveText(["Control plane", "App runtime"]);
    await expect(table.getByRole("button", { name: /Details/ })).toHaveCount(0);
    const metrics = await table.locator("tbody tr").evaluateAll(rows => rows.map(row => ({
      tracks: Array.from(row.querySelectorAll(".bar-wide"), item => {
        const { top, height } = item.getBoundingClientRect();
        return { top, height };
      }),
      singleLine: Array.from(row.querySelectorAll("td"), item => getComputedStyle(item).whiteSpace).every(value => value === "nowrap"),
    })));
    for (const { tracks, singleLine } of metrics) {
      expect(tracks).toHaveLength(3);
      expect(tracks.every(track => track.top === tracks[0].top && track.height === 6)).toBe(true);
      expect(singleLine).toBe(true);
    }
    const colors: Record<string, string> = {};
    for (const [name, label, tone] of [
      [nodeName, "Ready", "ok"],
      ["node-draining", "Draining", "warn"],
      ["node-unavailable", "NotReady", "err"],
    ]) {
      const chip = table.getByRole("row").filter({ has: page.getByRole("button", { name, exact: true }) })
        .getByText(label, { exact: true });
      await expect(chip).toBeVisible();
      await expect(chip).toHaveClass(new RegExp(`\\b${tone}\\b`));
      const result = await chip.evaluate((element) => {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = getComputedStyle(document.body).backgroundColor;
        ctx.fillRect(0, 0, 1, 1);
        const style = getComputedStyle(element);
        ctx.fillStyle = style.backgroundColor;
        ctx.fillRect(0, 0, 1, 1);
        const background = ctx.getImageData(0, 0, 1, 1).data;
        ctx.fillStyle = style.color;
        ctx.fillRect(0, 0, 1, 1);
        const foreground = ctx.getImageData(0, 0, 1, 1).data;
        const luminance = (rgba: Uint8ClampedArray) => Array.from(rgba.slice(0, 3))
          .map(v => v / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
          .reduce((sum, v, index) => sum + v * [0.2126, 0.7152, 0.0722][index], 0);
        const levels = [luminance(background), luminance(foreground)].sort((a, b) => a - b);
        return { color: style.color, contrast: (levels[1] + 0.05) / (levels[0] + 0.05) };
      });
      expect(result.contrast).toBeGreaterThanOrEqual(4.5);
      colors[tone] = result.color;
    }
    expect(new Set(Object.values(colors)).size).toBe(3);
    const scroll = page.getByRole("region", { name: "Cluster nodes" });
    if (theme === "light") {
      expect(await scroll.evaluate(element => element.scrollWidth - element.clientWidth)).toBeGreaterThan(0);
      await scroll.evaluate(element => { element.scrollLeft = element.scrollWidth; });
      await expect(row.getByRole("cell").last()).toBeInViewport();
      await scroll.evaluate(element => { element.scrollLeft = 0; });
      await page.screenshot({ path: info.outputPath("status-light-node-list.png") });
      await details.focus();
      await page.keyboard.press("Enter");
    } else {
      await row.getByRole("cell").nth(1).click();
    }
    const dialog = page.getByRole("dialog", { name: nodeName, exact: true });
    await expect(dialog.locator(".country-label-text")).toHaveText("United States");
    await expect(dialog.locator(".country-label-flag")).toHaveText("🇺🇸");
    await expect(dialog.getByText("fixture-cluster-workload")).toBeVisible();
    await expect(dialog.getByRole("columnheader", { name: "Type" })).toHaveCSS("white-space", "nowrap");
    await expect(dialog.locator(".usage-detail")).toHaveCount(3);
    await expect(dialog.locator(".bar-wide > i.hot")).toHaveCSS("background-color", colors.warn);
    await expect(dialog.locator(".bar-wide > i.crit")).toHaveCSS("background-color", colors.err);
    await noPageOverflow(page);
    await page.screenshot({ path: info.outputPath(`status-${theme}.png`) });
    if (theme === "light") {
      await dialog.getByRole("button", { name: "Close" }).click();
    } else {
      await page.keyboard.press("Escape");
      await page.screenshot({ path: info.outputPath("status-dark-node-list.png") });
    }
    await expect(details).toBeFocused();

    await page.goto("/projects/fixture-project?service=fixture-app&tab=Images");
    const error = page.getByRole("tabpanel").locator(".wb-alert.err").first();
    await expect(error).toBeVisible();
    await expect(error).toHaveCSS("color", colors.err);

  });
}

test("admin service inventory compares resources, filters by email, and opens details directly", async ({ page }, info) => {
  test.skip(!hasFixture, "Requires the local visual fixture");
  await page.setViewportSize({ width: 1440, height: 840 });
  await signIn(page, true, "zh-CN", "dark");
  await page.goto("/admin/services");
  const table = page.getByRole("region", { name: "服务列表" }).getByRole("table");
  const appName = "release-verification-console-worker-with-a-very-long-service-name";
  const app = table.getByRole("row").filter({ hasText: appName });
  const dbName = "postgres-db";
  const db = table.getByRole("row").filter({ hasText: dbName });
  await expect(table.getByRole("button", { name: /说明|详情|Details/ })).toHaveCount(0);
  await expect(app).toContainText("operator-with-a-long-display-identifier@example.invalid");
  await expect(db).toContainText("member@example.invalid");
  await expect(table.getByRole("row").filter({ hasText: "Unmeasured worker" }).getByRole("cell").nth(2)).toHaveText("—");
  await expect(app.locator(".country-label-flag")).toHaveText("🇺🇸");
  await expect(app.locator(".country-label-text")).toHaveText("美国");
  await expect(app.getByRole("cell").nth(5)).toContainText("1 vCPU");
  await expect(app.getByRole("cell").nth(5).locator("[title]")).toHaveAttribute("title", "配置请求值");
  await expect(app.getByRole("cell").nth(6)).toHaveText("0");
  await expect(app.getByRole("cell").nth(8)).toHaveText("64.0 MB");
  await expect(db.getByRole("cell").nth(5)).toContainText("250m");
  await expect(db.getByRole("cell").nth(6)).toHaveText("900m");
  await expect(db.getByRole("cell").nth(7)).toContainText("1.0 GB");
  await expect(db.getByRole("cell").nth(8)).toHaveText("512 MB");
  expect(await page.getByRole("region", { name: "服务列表" }).evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  for (const [label, order] of [
    ["请求 CPU", [appName, dbName]], ["实际 CPU", [dbName, appName]],
    ["请求内存", [dbName, appName]], ["实际内存", [dbName, appName]],
  ] as const) {
    await table.getByRole("button", { name: label, exact: true }).click();
    await expect(table.getByRole("rowheader")).toHaveText([...order, "Unmeasured worker"]);
    await expect(table.getByRole("columnheader", { name: label, exact: true })).toHaveAttribute("aria-sort", "descending");
  }
  await noPageOverflow(page);
  await page.screenshot({ path: info.outputPath("admin-services-dark.png") });
  await page.getByRole("searchbox", { name: "搜索服务" }).fill("member@example.invalid");
  await expect(table.getByRole("rowheader")).toHaveText([dbName]);
  const details = db.getByRole("button", { name: dbName });
  await db.getByText("数据库", { exact: true }).click();
  const dialog = page.getByRole("dialog", { name: dbName, exact: true });
  await expect(dialog.getByText("postgres", { exact: true })).toBeVisible();
  await dialog.getByRole("heading", { name: dbName }).click();
  await expect(dialog).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(dialog).toHaveCount(0);
  await expect(details).toBeFocused();
  await expect(table.getByRole("rowheader")).toHaveText([dbName]);
  await page.getByRole("button", { name: "清除筛选", exact: true }).click();
  await page.setViewportSize({ width: 320, height: 840 });
  await page.getByRole("button", { name: "筛选", exact: true }).click();
  const filters = page.getByRole("dialog", { name: "筛选" });
  await filters.getByRole("combobox", { name: "用户" }).selectOption("member@example.invalid");
  await filters.getByRole("button", { name: "关闭" }).click();
  await expect(page.getByRole("button", { name: "筛选（1）", exact: true })).toBeFocused();
  await expect(table.getByRole("rowheader")).toHaveText([dbName]);
  await details.press("Enter");
  await expect(dialog).toBeVisible();
  await noPageOverflow(page);
  await page.keyboard.press("Escape");
  await expect(details).toBeFocused();
});

test("admin services loading mirrors the inventory without interactive controls", async ({ page }) => {
  test.skip(!hasFixture || Number(process.env.FUGUE_TEST_SKELETON_DELAY_MS ?? 0) < 1800, "Requires delayed inventory");
  await signIn(page, true, "en", "light");
  await page.setViewportSize({ width: 320, height: 760 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/admin/services", { waitUntil: "commit" });
  const skeleton = page.locator('[data-skeleton="services"]');
  await expect(skeleton.locator(".tbl-services th")).toHaveCount(10);
  await expect(skeleton.locator(".sk-content :is(button,input,[tabindex])")).toHaveCount(0);
  await expect(skeleton.locator(".sk-title")).toHaveCSS("animation-name", "none");
  await noPageOverflow(page);
  await expect(skeleton).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "All services" })).toBeVisible();
});

test("passkeys bind on profile, sign in without an email, reject replay and can be revoked", async ({ page }) => {
  const databaseUrl = "postgresql://127.0.0.1:55461/fugue_visual";
  test.skip(!hasFixture || fixtureOrigin.hostname !== "localhost" || process.env.DATABASE_URL !== databaseUrl,
    "Requires the localhost WebAuthn origin and dedicated local visual database");
  const email = `passkey-${randomUUID()}@example.invalid`;
  const password = "A long synthetic browser-test password";
  const db = new Pool({ connectionString: databaseUrl });
  const headers = { origin: fixtureOrigin.origin, "sec-fetch-site": "same-origin" };
  const path = "/api/auth/passkeys";
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", { options: {
    protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true,
    isUserVerified: true, automaticPresenceSimulation: true,
  } });

  try {
    await db.query("INSERT INTO app_users(email, provider, verified) VALUES($1, 'email', TRUE)", [email]);
    const workspace = await db.query(`INSERT INTO app_workspaces
      (user_email, tenant_id, tenant_name, admin_key_id, admin_key_label, admin_key_secret_sealed, admin_key_scopes)
      SELECT $1, $2, tenant_name, $2, admin_key_label, admin_key_secret_sealed, admin_key_scopes
      FROM app_workspaces WHERE tenant_id = 'fixture-tenant-1'`, [email, `fixture-${randomUUID()}`]);
    expect(workspace.rowCount).toBe(1);

    expect((await page.request.post(path, { headers, data: { action: "register-options" } })).status()).toBe(401);
    expect((await page.request.post(path, {
      headers: { ...headers, origin: "https://other.invalid" }, data: { action: "login-options" },
    })).status()).toBe(403);
    await page.context().addCookies([
      { url, name: "fugue_session", value: signToken({ type: "session", email, provider: "email", verified: true, sessionVersion: 1 }, 300) },
      { url, name: "fg_locale", value: "zh-CN" },
      { url, name: "fg_theme", value: "dark" },
    ]);
    expect((await page.request.post("/api/auth/methods/password", {
      headers, data: { newPassword: password },
    })).status()).toBe(200);
    await page.setViewportSize({ width: 320, height: 650 });
    await page.goto("/profile");
    const panel = page.getByRole("region", { name: "通行密钥" });
    const add = panel.getByRole("button", { name: "绑定通行密钥" });
    await expect(panel.getByText("尚未绑定通行密钥")).toBeVisible();
    await add.click();
    const dialog = page.getByRole("dialog", { name: "绑定通行密钥" });
    await dialog.getByRole("textbox", { name: "通行密钥名称（可选）" }).fill("Virtual browser key");
    await noPageOverflow(page);
    await dialog.getByRole("button", { name: "绑定通行密钥" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(add).toBeFocused();
    await expect(panel.getByText("Virtual browser key")).toBeVisible();
    const saved = await cdp.send("WebAuthn.getCredentials", { authenticatorId });
    expect(saved.credentials).toHaveLength(1);
    expect(saved.credentials[0].isResidentCredential).toBe(true);

    await page.context().clearCookies({ name: "fugue_session" });
    await page.goto("/auth/sign-in?returnTo=%2Fprofile");
    const login = page.getByRole("button", { name: "使用通行密钥登录" });
    await expect(page.getByRole("textbox", { name: "邮箱" })).toHaveValue("");
    const loginOptions = page.waitForResponse(r => r.url().endsWith(path) && r.request().postDataJSON().action === "login-options");
    const assertion = page.waitForRequest(r => r.url().endsWith(path) && r.postDataJSON().action === "login-verify");
    await login.click();
    const proofCookie = (await (await loginOptions).headerValue("set-cookie"))?.split(";")[0];
    const submitted = (await assertion).postDataJSON();
    await expect(page).toHaveURL(/\/profile$/);
    const session = await (await page.request.get("/api/auth/session")).json();
    expect(session.user).toMatchObject({ email, authMethod: "passkey" });
    await expect(panel.getByText(/上次使用：/)).toBeVisible();

    const replay = await page.request.post(path, { headers: { ...headers, cookie: proofCookie! }, data: submitted });
    expect(replay.status()).toBe(400);
    expect(replay.headers()["set-cookie"]).not.toContain("fugue_session");

    const priorSession = (await page.context().cookies()).find(cookie => cookie.name === "fugue_session");
    expect(priorSession).toBeDefined();
    await panel.getByRole("button", { name: "移除通行密钥：Virtual browser key" }).click();
    await page.getByRole("dialog", { name: "移除通行密钥" }).getByRole("button", { name: "移除", exact: true }).click();
    await expect(panel.getByText("尚未绑定通行密钥")).toBeVisible();
    await expect(add).toBeFocused();
    expect((await (await page.request.get("/api/auth/session")).json()).authenticated).toBe(true);
    const revokedSession = await page.request.get("/api/auth/session", {
      headers: { cookie: `fugue_session=${priorSession!.value}` },
    });
    expect((await revokedSession.json()).authenticated).toBe(false);
    await page.context().clearCookies({ name: "fugue_session" });
    await page.goto("/auth/sign-in?returnTo=%2Fprofile");
    await login.click();
    await expect(page.getByRole("alert").filter({ hasText: "无法验证通行密钥。" })).toBeVisible();
    expect((await (await page.request.get("/api/auth/session")).json()).authenticated).toBe(false);
    await expect(login).toBeEnabled();
    const fallback = await page.request.post("/api/auth/password/sign-in", { headers, data: { email, password } });
    expect(fallback.status()).toBe(200);
    expect((await (await page.request.get("/api/auth/session")).json()).user.authMethod).toBe("password");
  } finally {
    await cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId }).catch(() => {});
    await db.query("DELETE FROM app_workspaces WHERE user_email = $1", [email]);
    await db.query("DELETE FROM app_users WHERE email = $1", [email]);
    await db.end();
  }
});

test("service backups require confirmation and keep the isolated drill separate from live data", async ({ page }, info) => {
  test.skip(!hasFixture || process.env.FUGUE_TEST_BACKUP_WRITES !== "1", "Requires synthetic backup responses");
  await signIn(page, false, "zh-CN", "light");
  await page.setViewportSize({ width: 390, height: 844 });
  const endpoint = "/api/console/apps/fixture-app/backups";
  const requests: { action: string; key: string }[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && request.url().endsWith(endpoint)) {
      requests.push({ action: request.postDataJSON().action, key: request.headers()["idempotency-key"] });
    }
  });
  await page.goto("/projects/fixture-project?service=fixture-app");
  await page.getByRole("tab", { name: "设置", exact: true }).click();
  const panel = page.getByRole("region", { name: "备份与恢复" });
  await expect(panel).toContainText("远端恢复点已核验");
  await expect(panel).toContainText("7 天");
  await expect(panel).toContainText("2 GiB / 0 GiB");
  await expect(panel).toContainText("此恢复点尚未演练");
  await expect(panel).toContainText("最近一次备份失败");
  await expect(panel).toContainText("文件与 PostgreSQL 分别备份");
  await expect(panel).not.toContainText("替换当前数据");
  await noPageOverflow(page);
  const publicStatus = await (await page.request.get(endpoint)).text();
  expect(publicStatus).not.toContain("private-backup-");
  await panel.screenshot({ path: info.outputPath("service-backups-mobile.png") });
  const modal = page.getByRole("dialog");
  await panel.getByRole("button", { name: "立即备份" }).click();
  await modal.getByRole("button", { name: "取消" }).click();
  expect(requests).toHaveLength(0);
  await panel.getByRole("button", { name: "编辑每日备份" }).click();
  await modal.getByLabel("保留天数").fill("10");
  await modal.getByRole("button", { name: "保存每日备份" }).click();
  await expect(panel).toContainText("备份计划已保存");
  await panel.getByRole("button", { name: "立即备份" }).click();
  await modal.getByRole("button", { name: "开始备份" }).click();
  await expect(panel).toContainText("备份请求已受理");
  await page.setViewportSize({ width: 1200, height: 840 });
  await panel.getByRole("button", { name: "恢复到隔离副本" }).click();
  await expect(modal).toContainText("2026-12-10 02:00:00 UTC");
  await expect(modal).toContainText("2 GiB");
  await expect(modal).toContainText("服务不停机");
  await expect(modal).toContainText("其他服务和数据库保持不变");
  await modal.screenshot({ path: info.outputPath("isolated-recovery.png") });
  expect(requests.map(r => r.action)).toEqual(["configure", "backup", "preview"]);
  await modal.getByRole("button", { name: "开始恢复演练" }).evaluate(button => {
    (button as HTMLButtonElement).click();
    (button as HTMLButtonElement).click();
  });
  await expect(panel).toContainText("隔离副本已核验并移除", { timeout: 12000 });
  expect(requests.map(r => r.action)).toEqual(["configure", "backup", "preview", "execute"]);
  expect(new Set(requests.map(r => r.key)).size).toBe(4);
  const rejected = await page.request.post(endpoint, { data: { action: "execute", plan: "plan_files",
    digest: "a".repeat(64), mode: "replace" }, headers: { "Idempotency-Key": randomUUID(), Origin: url } });
  expect(rejected.status()).toBe(400);
});

test("read-only backup status does not offer backup writes or restore execution", async ({ page }) => {
  test.skip(!hasFixture, "Requires the local fixture");
  await signIn(page, true, "en", "dark");
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/projects/fixture-project?service=fixture-app");
  await page.getByRole("tab", { name: "Settings", exact: true }).click();
  const panel = page.getByRole("region", { name: "Backups and recovery" });
  await expect(panel).toContainText("Remote point verified");
  await expect(panel).toContainText("Not tested for this point");
  await expect(panel.getByRole("button")).toHaveCount(1);
  await expect(panel.getByRole("button", { name: "Refresh" })).toBeVisible();
  await noPageOverflow(page);
});

test("shortening retention reviews the affected points before confirmation", async ({ page }, info) => {
  test.skip(!hasFixture || process.env.FUGUE_TEST_BACKUP_WRITES !== "1", "Requires synthetic backup responses");
  await signIn(page, false, "zh-CN", "light");
  await page.setViewportSize({ width: 390, height: 844 });
  const digests: (string | undefined)[] = [];
  page.on("request", request => {
    if (request.method() === "POST" && request.url().endsWith("/api/console/apps/fixture-app/backups")) {
      digests.push(request.postDataJSON().digest);
    }
  });
  await page.goto("/projects/fixture-project?service=fixture-app");
  await page.getByRole("tab", { name: "设置", exact: true }).click();
  const panel = page.getByRole("region", { name: "备份与恢复" });
  const modal = page.getByRole("dialog");
  for (const confirm of [false, true]) {
    await panel.getByRole("button", { name: "编辑每日备份" }).click();
    await modal.getByLabel("保留天数").fill("4");
    await modal.getByRole("button", { name: "保存每日备份" }).click();
    await expect(modal).toContainText("另外 2 个恢复点");
    await expect(modal).toContainText("older_file_2");
    await expect(modal).toContainText("费用在确认清理完成后才会变化");
    await expect(panel).not.toContainText("备份计划已保存");
    await noPageOverflow(page);
    if (!confirm) {
      await modal.screenshot({ path: info.outputPath("retention-review.png") });
      await modal.getByRole("button", { name: "取消" }).click();
      expect(digests).toEqual([undefined]);
      continue;
    }
    await modal.getByRole("button", { name: "确认缩短保留期" }).click();
    await expect(panel).toContainText("备份计划已保存");
    expect(digests).toEqual([undefined, undefined, "b".repeat(64)]);
  }
});

test("site verification uses the assigned hostname and distinguishes saved, published and withdrawing", async ({ page }) => {
  test.skip(!hasFixture || !process.env.FUGUE_TEST_SITE_WRITE, "Requires local site verification fixture");
  await signIn(page, false, "en", "light");
  await page.goto("/projects/fixture-project?service=fixture-app");
  const unavailable = await page.request.get("/api/console/apps/fixture-unavailable/site-verifications");
  expect(unavailable.ok()).toBeTruthy();
  expect(await unavailable.json()).toMatchObject({ result: { available: false } });
  const panel = page.locator(".site-verification");
  await expect(panel).toContainText("example.invalid");
  const value = "google-site-verification=" + "0123456789abcdef".repeat(5);
  await panel.getByLabel("Google Search Console").fill(value);
  await panel.getByRole("button", { name: "Add verification" }).click();
  await expect(panel).toContainText("DNS pending");
  await panel.getByRole("button", { name: "Check DNS" }).click();
  await expect(panel).toContainText("Published on all authorities");
  await page.setViewportSize({ width: 320, height: 780 });
  await noPageOverflow(page);
  await expect(panel).toContainText(value);
  await panel.getByRole("button", { name: "Withdraw" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Confirm" }).click();
  await expect(panel).toContainText("Withdrawing");
  await expect(panel.getByRole("button", { name: "Withdraw" })).toHaveCount(0);
});

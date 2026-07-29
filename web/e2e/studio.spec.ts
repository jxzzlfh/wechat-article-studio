import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/auth/session")
      return route.fulfill({
        json: {
          setup_required: false,
          authenticated: true,
          user: {
            id: "admin-1",
            email: "admin@example.test",
            role: "admin",
            displayName: "测试管理员"
          }
        }
      });
    if (url.pathname === "/api/admin/users")
      return route.fulfill({
        json: [
          {
            id: "admin-1",
            email: "admin@example.test",
            role: "admin",
            displayName: "测试管理员",
            is_disabled: 0,
            project_limit: 10,
            job_concurrency_limit: 2,
            created_at: new Date().toISOString(),
            last_login_at: null,
            project_count: 0,
            active_job_count: 0
          }
        ]
      });
    if (url.pathname === "/api/admin/invites") return route.fulfill({ json: [] });
    if (url.pathname === "/api/projects") return route.fulfill({ json: [] });
    if (url.pathname === "/api/projects/p1")
      return route.fulfill({
        json: {
          id: "p1",
          title: "M1 验收文章",
          mode: "step",
          current_step: "writing",
          overall_status: "draft",
          article_version: 1,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          steps: Object.fromEntries(
            ["materials", "writing", "images", "formatting", "publishing"].map((step) => [
              step,
              {
                status: step === "materials" ? "succeeded" : "not_started",
                updated_at: new Date().toISOString()
              }
            ])
          ),
          materials: [{ id: "m1", original_name: "素材.md", size: 128, status: "ready" }],
          illustrations: [],
          artifacts: [],
          article: { markdown: "", titles: null }
        }
      });
    if (url.pathname === "/api/projects/p1/prompts")
      return route.fulfill({ json: { prompts: [] } });
    if (url.pathname === "/api/image-presets")
      return route.fulfill({ json: { cover: [], illustrations: [] } });
    if (url.pathname === "/api/projects/p1/format/themes")
      return route.fulfill({ json: { themes: [] } });
    return route.fulfill({ json: { ok: true } });
  });
});

test("project home is usable on desktop", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "今天想写点什么？" })).toBeVisible();
  await expect(page.getByRole("button", { name: "新建项目" })).toBeVisible();
  await expect(page.getByText("还没有项目")).toBeVisible();
});

test("core project home does not overflow at 375px", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 760 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "今天想写点什么？" })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth
  );
  expect(overflow).toBe(false);
});

test("five-step workbench exposes the complete M1 workflow", async ({ page }) => {
  await page.goto("/projects/p1");
  await expect(page.locator("input.title-input")).toHaveValue("M1 验收文章");
  const workflow = page.getByRole("navigation", { name: "创作流程" });
  for (const label of ["素材", "创作", "配图", "排版", "推送"])
    await expect(workflow.getByRole("button", { name: new RegExp(label) })).toBeVisible();
  await expect(page.getByRole("button", { name: /一键全自动/ })).toBeVisible();
  await expect(page.getByText("已添加素材")).toBeVisible();
});

test("five-step workbench does not overflow at 375px", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 760 });
  await page.goto("/projects/p1");
  await expect(page.locator("input.title-input")).toHaveValue("M1 验收文章");
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth
  );
  expect(overflow).toBe(false);
});

test("administrator can open account and invitation management", async ({ page }) => {
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "用户与邀请码" })).toBeVisible();
  await expect(page.getByText("admin@example.test")).toBeVisible();
  await expect(page.getByRole("button", { name: "生成邀请码" })).toBeVisible();
});

import { expect, test } from "@playwright/test";

/**
 * Testes de caracterização da casca (`AppShell`) e da paleta de comandos (`CommandPalette`).
 * Cobrem colapso da sidebar, `Ctrl+B`, `⌘K`/`Ctrl+K`, breadcrumbs, acompanhados na rail recolhida,
 * recentes, guia `?` e reprodução do bug de `<Activity>` ao navegar pelo histórico.
 */
test.skip(!process.env.E2E_EMAIL, "Sem usuário de testes (E2E_EMAIL/E2E_PASSWORD).");

test.describe("casca e paleta de comandos", () => {
  test("colapsa e expande a sidebar por botão e Ctrl+B mantendo preferência após reload", async ({ page }) => {
    await page.goto("/dashboard");
    const sidebar = page.getByLabel("Navegação lateral");
    await expect(sidebar).toHaveAttribute("data-collapsed", "false");

    await page.getByRole("button", { name: "Recolher barra lateral" }).click();
    await expect(sidebar).toHaveAttribute("data-collapsed", "true");
    expect(await page.evaluate(() => window.localStorage.getItem("leilao.sidebar-collapsed"))).toBe("1");

    await page.reload();
    await expect(sidebar).toHaveAttribute("data-collapsed", "true");

    await page.keyboard.press("Control+b");
    await expect(sidebar).toHaveAttribute("data-collapsed", "false");
    expect(await page.evaluate(() => window.localStorage.getItem("leilao.sidebar-collapsed"))).toBe("0");
  });

  test("atualiza breadcrumbs no header e mostra menu de acompanhados quando há itens na rail recolhida", async ({
    page,
  }) => {
    await page.goto("/dashboard");
    const breadcrumb = page.getByLabel("Localização atual");
    await expect(breadcrumb).toContainText("Início");

    await page.getByRole("link", { name: "Leilões" }).first().click();
    await page.waitForURL((url) => url.pathname === "/leiloes");
    await expect(page.getByRole("heading", { level: 1, name: "Leilões" })).toBeVisible();
    await expect(breadcrumb).toContainText("Leilões");

    await page.getByRole("link", { name: "Mercado" }).first().click();
    await page.waitForURL((url) => url.pathname === "/mercado");
    await page.getByRole("link", { name: "Calibração" }).click();
    await page.waitForURL((url) => url.pathname === "/mercado/calibracao");
    await expect(breadcrumb).toContainText("Mercado");
    await expect(breadcrumb).toContainText("Calibração");

    await page.keyboard.press("Control+b");
    const sidebar = page.getByLabel("Navegação lateral");
    await expect(sidebar).toHaveAttribute("data-collapsed", "true");

    const followedButton = sidebar.getByRole("button", { name: /Acompanhando/ });
    if ((await followedButton.count()) > 0) {
      await followedButton.click();
      await expect(page.getByRole("menuitem", { name: /Ver todos os acompanhados/ })).toBeVisible();
    }

    await page.keyboard.press("Control+b");
  });

  test("abre CommandPalette com Ctrl+K, filtra sem acento, navega e registra recentes", async ({ page }) => {
    await page.goto("/dashboard");
    await page.keyboard.press("Control+k");

    const dialog = page.getByRole("dialog", { name: "Navegação rápida" });
    await expect(dialog).toBeVisible();

    const combobox = dialog.getByRole("combobox");
    await combobox.fill("calibracao");
    await expect(dialog.getByRole("option", { name: /Calibração/ })).toBeVisible();

    await combobox.press("Enter");
    await page.waitForURL((url) => url.pathname === "/mercado/calibracao");
    await expect(dialog).not.toBeVisible();

    const recentsRaw = await page.evaluate(() => window.localStorage.getItem("leilao.command-recents"));
    expect(recentsRaw).toContain("/mercado/calibracao");

    await page.keyboard.press("Control+k");
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("group", { name: "Recentes" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
  });

  test("atalho ? abre guia rápido e é suprimido quando foco está em input", async ({ page }) => {
    await page.goto("/leiloes");
    const searchInput = page.getByRole("searchbox").first();
    if ((await searchInput.count()) > 0) {
      await searchInput.focus();
      await page.keyboard.press("?");
      await expect(page.getByRole("dialog", { name: "Guia rápido e atalhos" })).not.toBeVisible();
      await searchInput.blur();
    }

    await page.getByRole("heading", { level: 1 }).click();
    await page.keyboard.press("?");
    const guide = page.getByRole("dialog", { name: "Guia rápido e atalhos" });
    await expect(guide).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(guide).not.toBeVisible();
  });

  test("fecha a paleta e limpa a busca ao voltar pelo histórico (Activity)", async ({ page }) => {
    await page.goto("/dashboard");
    await page.getByRole("link", { name: "Leilões" }).first().click();
    await page.waitForURL((url) => url.pathname === "/leiloes");
    await expect(page.getByRole("heading", { level: 1, name: "Leilões" })).toBeVisible();

    await page.keyboard.press("Control+k");
    const dialog = page.getByRole("dialog", { name: "Navegação rápida" });
    await expect(dialog).toBeVisible();
    const combobox = dialog.getByRole("combobox");
    await combobox.fill("calibracao");

    await page.goBack();
    await page.waitForURL((url) => url.pathname === "/dashboard");

    await expect(dialog).not.toBeVisible();

    await page.keyboard.press("Control+k");
    await expect(dialog).toBeVisible();
    await expect(combobox).toHaveValue("");
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
  });
});

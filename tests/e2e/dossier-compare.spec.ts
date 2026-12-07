import { expect, type Page, test } from "@playwright/test";

/**
 * Testes de caracterização do dossiê de lote (`/lotes/[id]/dossie`) e da matriz comparativa
 * (`/minhas-analises/comparar`) em modo somente leitura contra os lotes do usuário autenticado.
 */
test.skip(!process.env.E2E_EMAIL, "Sem usuário de testes (E2E_EMAIL/E2E_PASSWORD).");

const LOT_HREF_RE = /^\/lotes\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

async function discoverExistingLotIds(page: Page): Promise<string[]> {
  await page.goto("/minhas-analises");
  await expect(page.getByRole("heading", { level: 1, name: "Minhas análises" })).toBeVisible();

  const hrefs = await page
    .locator('a[href^="/lotes/"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute("href") ?? ""));
  const unique = new Set<string>();
  for (const href of hrefs) {
    const match = LOT_HREF_RE.exec(href);
    if (match?.[1]) unique.add(match[1]);
    if (unique.size >= 3) break;
  }
  return [...unique];
}

test.describe("dossiê do lote e comparador de lotes", () => {
  test("dossiê não exibe ficha para ID inválido e renderiza seções principais quando há lote disponível", async ({
    page,
  }) => {
    await page.goto("/lotes/id-invalido/dossie");
    await expect(page.getByText(/Dossiê de Análise · Lote/)).not.toBeVisible();

    const lotIds = await discoverExistingLotIds(page);
    test.skip(lotIds.length === 0, "Usuário de E2E sem lotes cadastrados para abrir dossiê.");

    await page.goto(`/lotes/${lotIds[0]}/dossie`);
    await expect(page.getByText(/Dossiê de Análise · Lote/)).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: "Voltar ao lote" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Análise financeira e lance máximo" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Concorrência de mercado" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Auditoria do edital" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: "Checklist de diligência pré-lance" })).toBeVisible();
  });

  test("comparador exibe estado vazio sem seleção e renderiza matriz interativa quando há 2+ lotes", async ({
    page,
  }) => {
    await page.goto("/minhas-analises/comparar");
    await expect(page.getByRole("heading", { level: 1, name: "Comparar lotes" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Selecione entre 2 e 4 lotes para comparar" })).toBeVisible();

    const lotIds = await discoverExistingLotIds(page);
    test.skip(lotIds.length < 2, "Usuário de E2E possui menos de 2 lotes para comparar.");

    await page.goto(`/minhas-analises/comparar?lotes=${lotIds.slice(0, 2).join(",")}`);
    const table = page.getByRole("region", { name: "Comparação lado a lado de lotes candidatos" }).getByRole("table");
    await expect(table).toBeVisible();

    for (const rowLabel of [
      "Veículo / km / condição",
      "Encerramento",
      "Lance atual",
      "Limite fixado",
      "Folga até o limite",
      "Preço provável",
      "Capital total exigido",
      "ROI mensalizado est.",
      "Diligência pré-lance",
      "Ações",
    ]) {
      await expect(table.getByRole("rowheader", { name: rowLabel })).toBeVisible();
    }

    const budgetInput = page.getByLabel("Capital disponível (opcional)");
    await budgetInput.fill("50000");
    await expect(page.getByRole("button", { name: "Limpar capital disponível" })).toBeVisible();
    await page.getByRole("button", { name: "Limpar capital disponível" }).click();
    await expect(budgetInput).toHaveValue("");
  });
});

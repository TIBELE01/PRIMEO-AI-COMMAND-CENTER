import { expect, test } from "@playwright/test";

test.describe("gestion des erreurs", () => {
  test("une exception non gérée dans le navigateur est remontée au serveur sans casser la page", async ({
    page,
  }) => {
    await page.goto("/login");
    // Les écouteurs sont installés à l'hydratation : on attend qu'elle soit terminée.
    await page.waitForLoadState("networkidle");
    const request = page.waitForRequest("**/api/client-errors");
    const response = page.waitForResponse("**/api/client-errors");
    await page.evaluate(() => {
      setTimeout(() => {
        throw new Error("erreur-e2e-non-geree");
      }, 0);
    });
    const body = (await request).postDataJSON() as Record<string, string>;
    expect(body).toMatchObject({
      name: "Error",
      message: "erreur-e2e-non-geree",
      kind: "window-error",
      route: "/login",
    });
    // Transmise jusqu'à l'API, qui l'accepte.
    expect((await response).status()).toBe(202);
    // La page reste utilisable.
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Connexion");
  });

  test("une promesse rejetée sans catch est remontée", async ({ page }) => {
    await page.goto("/login");
    // Les écouteurs sont installés à l'hydratation : on attend qu'elle soit terminée.
    await page.waitForLoadState("networkidle");
    const request = page.waitForRequest("**/api/client-errors");
    await page.evaluate(() => {
      void Promise.reject(new Error("rejet-e2e"));
    });
    expect(((await request).postDataJSON() as { kind: string }).kind).toBe("unhandled-rejection");
  });

  test("le point de réception est public mais refuse les rapports invalides", async ({
    request,
  }) => {
    const invalid = await request.post("/api/client-errors", { data: { n: 1 } });
    expect(invalid.status()).toBe(400);
    const notJson = await request.post("/api/client-errors", {
      headers: { "content-type": "text/plain" },
      data: "pas du json",
    });
    expect(notJson.status()).toBe(400);
  });

  test("l'API renvoie des erreurs structurées avec identifiant de requête", async ({ request }) => {
    const response = await request.get("http://127.0.0.1:4000/inconnue", {
      headers: { "x-request-id": "e2e-request-0001" },
    });
    expect(response.status()).toBe(404);
    expect(response.headers()["x-request-id"]).toBe("e2e-request-0001");
    expect(await response.json()).toMatchObject({
      error: "not_found",
      requestId: "e2e-request-0001",
    });
  });
});

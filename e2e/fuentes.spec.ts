// "Fuentes y aviso": Google Play rechazó la app por no enlazar las fuentes oficiales ni decir
// que no representa al gobierno. Su revisor puede no ejecutar JavaScript, así que se revisa
// el HTML tal como llega y una visita con JavaScript apagado. Funciona también con BASE_URL.

import { expect, test } from "@playwright/test";
import { FUENTES_Y_AVISO as F, PRIVACIDAD } from "../src/config/reglas.ts";

test("el texto y los enlaces vienen en el HTML del servidor", async ({ request }) => {
  const html = await (await request.get("/")).text();
  expect(html).toContain(`id="${F.id}"`);
  expect(html).toContain(F.titulo);
  expect(html).toContain(F.independiente);
  for (const fuente of F.fuentes) {
    // En el HTML, el & de una URL se escribe &amp; (aquí no hay ninguno, pero por si acaso).
    expect(html).toContain(`href="${fuente.url.replaceAll("&", "&amp;")}"`);
  }
});

test.describe("sin JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("la sección se ve, con sus tres enlaces", async ({ page }) => {
    await page.goto("/");
    const seccion = page.locator(`#${F.id}`);
    await expect(seccion.getByRole("heading", { name: F.titulo })).toBeVisible();
    await expect(seccion.getByText(F.independiente)).toBeVisible();
    for (const fuente of F.fuentes) {
      await expect(seccion.getByRole("link", { name: fuente.nombre })).toHaveAttribute("href", fuente.url);
    }
  });

  test("el pie de /privacidad lleva a la sección", async ({ page }) => {
    await page.goto("/privacidad");
    await page.locator("footer").getByRole("link", { name: F.titulo }).click();
    await expect(page).toHaveURL(new RegExp(`/#${F.id}$`));
    await expect(page.locator(`#${F.id}`)).toBeInViewport();
    // El regreso a la página sigue ahí.
    await page.goBack();
    await expect(page.getByRole("link", { name: PRIVACIDAD.volver })).toHaveAttribute("href", "/");
  });
});

test("en el celular, la sección se lee sin desplazarse de lado", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`/#${F.id}`);
  const [anchoContenido, anchoPantalla] = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    window.innerWidth,
  ]);
  expect(anchoContenido).toBeLessThanOrEqual(anchoPantalla);
});

// Página /privacidad y el ícono monocromo, lo que Google Play y la app de Android (TWA)
// necesitan del sitio. Funciona en local y contra el sitio desplegado (BASE_URL).

import { expect, test } from "@playwright/test";
import { PRIVACIDAD } from "../src/config/reglas.ts";
import { CORREO_CONTACTO } from "../src/config/sitio.ts";
import { leerPng } from "../src/lib/png.ts";

// La misma prueba que en la rama alertas-push.
test("/privacidad explica qué se guarda, cómo borrarlo y a quién escribir", async ({ page }) => {
  await page.goto("/");
  await page.locator("footer").getByRole("link", { name: PRIVACIDAD.titulo }).click();
  await expect(page).toHaveURL(/\/privacidad$/);

  await expect(page.getByRole("heading", { level: 1 })).toHaveText(PRIVACIDAD.titulo);
  for (const titulo of [PRIVACIDAD.conAlertasTitulo, PRIVACIDAD.bajaTitulo, PRIVACIDAD.contactoTitulo]) {
    await expect(page.getByRole("heading", { name: titulo })).toBeVisible();
  }
  await expect(page.getByRole("link", { name: CORREO_CONTACTO })).toHaveAttribute("href", `mailto:${CORREO_CONTACTO}`);
  await expect(page.getByRole("link", { name: PRIVACIDAD.volver })).toHaveAttribute("href", "/");
});

// Google Play revisa la política con su propio rastreador: tiene que responder 200 y traer el
// texto en el HTML, sin depender de JavaScript.
test("/privacidad responde 200 con el texto en el HTML", async ({ request }) => {
  const respuesta = await request.get("/privacidad");
  expect(respuesta.status()).toBe(200);
  const html = await respuesta.text();
  expect(html).toContain(PRIVACIDAD.intro);
  expect(html).toContain(CORREO_CONTACTO);
});

test("en el celular, /privacidad se lee sin desplazarse de lado", async ({ page }) => {
  await page.goto("/privacidad");
  const [anchoContenido, anchoPantalla] = await page.evaluate(() => [
    document.documentElement.scrollWidth,
    window.innerWidth,
  ]);
  expect(anchoContenido).toBeLessThanOrEqual(anchoPantalla);
});

// Bubblewrap lee el manifest publicado y descarga de ahí el ícono monocromo.
test("el manifest publicado trae el ícono monocromo y se puede descargar", async ({ request }) => {
  const manifest = await (await request.get("/manifest.webmanifest")).json();
  const monocromo = manifest.icons.find((icono: { purpose?: string }) => icono.purpose === "monochrome");
  expect(monocromo).toMatchObject({ src: "/iconos/icono-monocromo.png", type: "image/png", sizes: "512x512" });

  const respuesta = await request.get(monocromo.src);
  expect(respuesta.status()).toBe(200);
  expect(respuesta.headers()["content-type"]).toBe("image/png");
  const imagen = leerPng(await respuesta.body());
  expect(`${imagen.ancho}x${imagen.alto}`).toBe(monocromo.sizes);
});

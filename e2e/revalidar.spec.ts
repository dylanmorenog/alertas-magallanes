// POST /api/revalidar en la app construida: cerrado sin el secreto y, con él, la página
// sigue respondiendo.

import { expect, test } from "@playwright/test";

test("sin el secreto correcto no se puede pedir la actualización", async ({ request }) => {
  // 401 si el sitio ya tiene el secreto; 503 si todavía no (un sitio desplegado con BASE_URL).
  const esperado = process.env.BASE_URL ? [401, 503] : [401];
  expect(esperado).toContain((await request.post("/api/revalidar")).status());
  const malo = await request.post("/api/revalidar", { headers: { authorization: "Bearer incorrecto" } });
  expect(esperado).toContain(malo.status());
  expect((await request.get("/api/revalidar")).status()).toBe(405);
});

test("con el secreto, la página se marca como vieja, sigue disponible y se actualiza", async ({ request }) => {
  test.skip(!!process.env.BASE_URL, "el secreto de producción no está en las pruebas");
  const actualizar = await request.post("/api/revalidar", {
    headers: { authorization: `Bearer ${process.env.SECRETO_REVALIDAR_E2E}` },
  });
  expect(actualizar.status()).toBe(200);

  // Nunca se queda sin página: la primera visita recibe la copia anterior.
  const primera = await request.get("/");
  expect(primera.status()).toBe(200);
  expect(primera.headers()["x-nextjs-cache"]).toBe("STALE");
  await expect.poll(async () => (await request.get("/")).headers()["x-nextjs-cache"]).toBe("HIT");
});

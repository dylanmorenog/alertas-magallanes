// Actualizar la página antes de un aviso: quién puede pedirlo y cómo espera el cron.

import { test } from "node:test";
import assert from "node:assert/strict";
import { actualizarPagina, atenderRevalidacion } from "./revalidar.ts";

const SECRETO = "s".repeat(64);
const TITULO = "Sí, viene mal tiempo";

const peticion = (autorizacion?: string) =>
  new Request("https://sitio.example/api/revalidar", {
    method: "POST",
    headers: autorizacion === undefined ? {} : { authorization: autorizacion },
  });

test("solo revalida con el secreto correcto", () => {
  let veces = 0;
  const atender = (autorizacion?: string, secreto: string | undefined = SECRETO) =>
    atenderRevalidacion(peticion(autorizacion), secreto, () => veces++).status;

  for (const mala of [undefined, "", "Bearer ", `Bearer ${SECRETO}x`, SECRETO, `Basic ${SECRETO}`]) {
    assert.equal(atender(mala), 401, String(mala));
  }
  assert.equal(veces, 0);
  assert.equal(atender(`Bearer ${SECRETO}`), 200);
  assert.equal(veces, 1);
});

test("sin secreto en el servidor, o con uno corto, la ruta queda cerrada para todos", () => {
  const nunca = () => assert.fail("no debía revalidar");
  assert.equal(atenderRevalidacion(peticion("Bearer undefined"), undefined, nunca).status, 503);
  assert.equal(atenderRevalidacion(peticion("Bearer "), "", nunca).status, 503);
  assert.equal(atenderRevalidacion(peticion("Bearer corto"), "corto", nunca).status, 503);
});

// Sitio falso: responde `paginas` en orden (y repite la última). Anota las peticiones.
function sitioFalso(estado: number, paginas: (string | Error)[]) {
  const pedidos: string[] = [];
  let autorizacion: string | null = null;
  const pedir = (async (url: URL, opciones: RequestInit = {}) => {
    pedidos.push(`${opciones.method ?? "GET"} ${url.pathname}`);
    if (opciones.method === "POST") {
      autorizacion = new Headers(opciones.headers).get("authorization");
      return new Response(null, { status: estado });
    }
    const pagina = paginas.length > 1 ? paginas.shift()! : paginas[0]!;
    if (pagina instanceof Error) throw pagina;
    return new Response(pagina);
  }) as typeof fetch;
  return { pedir, pedidos, autorizacion: () => autorizacion };
}
const base = { sitio: "https://sitio.example", secreto: SECRETO, titulo: TITULO, esperaMs: 0 };

test("el cron pide la actualización y visita hasta ver la respuesta nueva", async () => {
  const sitio = sitioFalso(200, ["Sin alertas", new Error("Socket timeout"), `<p>${TITULO}</p>`]);
  await actualizarPagina({ ...base, pedir: sitio.pedir });
  assert.deepEqual(sitio.pedidos, ["POST /api/revalidar", "GET /", "GET /", "GET /"]);
  assert.equal(sitio.autorizacion(), `Bearer ${SECRETO}`);
});

test("si no lo logra, falla diciendo por qué, sin mostrar el secreto", async () => {
  const casos = [
    [{ secreto: undefined }, sitioFalso(200, [TITULO]), /falta SECRETO_REVALIDAR/],
    [{}, sitioFalso(401, [TITULO]), /respondió 401/],
    [{}, sitioFalso(200, ["Sin alertas"]), /no mostró «Sí, viene mal tiempo» después de 6 visitas/],
  ] as const;
  for (const [cambio, sitio, motivo] of casos) {
    await assert.rejects(actualizarPagina({ ...base, ...cambio, pedir: sitio.pedir }), (error: Error) => {
      assert.match(error.message, motivo);
      assert.ok(!error.message.includes(SECRETO));
      return true;
    });
  }
});

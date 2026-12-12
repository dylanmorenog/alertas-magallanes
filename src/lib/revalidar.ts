// Actualizar la página principal antes de mandar un aviso.
//
// La página se sirve desde una copia de hasta ~30 minutos, pero el cron lee el pronóstico
// directo: sin esto, alguien podría recibir "Alerta roja", tocarla y ver la página todavía
// sin alerta. Aquí están los dos lados: el servidor que atiende la petición (POST
// /api/revalidar) y el cron que la hace y espera a ver el cambio.

import { createHash, timingSafeEqual } from "node:crypto";

// --- Servidor ---

// Un secreto corto se podría adivinar probando: con menos de 32 caracteres es como no tenerlo.
const LARGO_MINIMO = 32;

// timingSafeEqual tarda lo mismo acierte o no, así que el tiempo de respuesta no da pistas
// del secreto. Exige textos del mismo largo; por eso se comparan sus huellas SHA-256.
function iguales(a: string, b: string): boolean {
  const huella = (texto: string) => createHash("sha256").update(texto).digest();
  return timingSafeEqual(huella(a), huella(b));
}

const responder = (status: number, cuerpo: { ok: boolean; error?: string }) => Response.json(cuerpo, { status });

// Sin el secreto, cualquiera podría pedir actualizaciones sin parar y agotar las consultas a
// Open-Meteo. Va en un encabezado y no en la URL porque las URLs quedan en los registros.
export function atenderRevalidacion(request: Request, secreto: string | undefined, revalidar: () => void): Response {
  if (!secreto || secreto.length < LARGO_MINIMO) return responder(503, { ok: false, error: "no configurado" });
  if (!iguales(request.headers.get("authorization") ?? "", `Bearer ${secreto}`)) {
    return responder(401, { ok: false, error: "no autorizado" });
  }
  revalidar();
  return responder(200, { ok: true });
}

// --- Cron ---

const TIEMPO_MAXIMO_MS = 10_000;
const VISITAS = 6;
const ESPERA_MS = 2_000;

export type Actualizacion = {
  sitio: string;
  secreto: string | undefined;
  titulo: string; // la respuesta que debe mostrar la página ("Sí, viene mal tiempo")
  pedir?: typeof fetch;
  esperaMs?: number;
};

// Pide la actualización y visita la página hasta ver `titulo`. La primera visita todavía
// recibe la copia vieja: es la que pone a Next a regenerarla por detrás. Falla si no lo
// logra; quien llama decide qué hacer.
export async function actualizarPagina({
  sitio,
  secreto,
  titulo,
  pedir = fetch,
  esperaMs = ESPERA_MS,
}: Actualizacion): Promise<void> {
  if (!secreto) throw new Error("falta SECRETO_REVALIDAR");
  const respuesta = await pedir(new URL("/api/revalidar", sitio), {
    method: "POST",
    headers: { authorization: `Bearer ${secreto}` },
    redirect: "error", // el secreto es solo para este sitio
    signal: AbortSignal.timeout(TIEMPO_MAXIMO_MS),
  });
  if (!respuesta.ok) throw new Error(`/api/revalidar respondió ${respuesta.status}`);

  for (let visita = 1; visita <= VISITAS; visita++) {
    if (visita > 1) await new Promise((listo) => setTimeout(listo, esperaMs));
    const html = await pedir(new URL("/", sitio), { signal: AbortSignal.timeout(TIEMPO_MAXIMO_MS) })
      .then((pagina) => (pagina.ok ? pagina.text() : ""))
      .catch(() => ""); // una visita fallida no es el final: quedan las demás
    if (html.includes(titulo)) return;
  }
  throw new Error(`la página no mostró «${titulo}» después de ${VISITAS} visitas`);
}

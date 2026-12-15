// Altas y bajas de las notificaciones push: validación de lo que manda el navegador y
// respuesta de las rutas. app/api/suscripciones/route.ts solo conecta esto con Next y la
// base, así que todo se puede probar con Request y Response normales.
//
// Lo que manda el navegador es PushSubscription.toJSON():
//   { endpoint: "https://fcm.googleapis.com/fcm/send/…", expirationTime: null,
//     keys: { p256dh: "BNcR…", auth: "tBHI…" } }

import type { Suscripcion } from "./db.ts";

// Más que suficiente para una suscripción (~500 bytes); evita leer cuerpos enormes.
const BYTES_MAXIMOS = 4096;

// Solo se aceptan direcciones de los servicios de notificaciones de los navegadores. El
// cron manda una petición a cada endpoint guardado: si se aceptara cualquier dirección,
// alguien podría registrar una interna (por ejemplo, la de la base de datos en la red de
// Railway) y usar nuestro servidor para llegar a ella (SSRF).
// Si se agrega uno, /privacidad debe nombrar a su empresa (una prueba lo revisa).
export const SERVICIOS_PUSH = [
  "fcm.googleapis.com", // Chrome y Android (también la app de Google Play)
  "push.apple.com", // Safari en iPhone y Mac (web.push.apple.com)
  "push.services.mozilla.com", // Firefox (updates.push.services.mozilla.com)
  "notify.windows.com", // Edge en Windows (*.notify.windows.com)
];

const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/;

export type Validacion<T> = { ok: true; valor: T } | { ok: false; error: string };

export function validarEndpoint(endpoint: unknown): Validacion<string> {
  if (typeof endpoint !== "string" || endpoint.length > 2048) return { ok: false, error: "endpoint inválido" };
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return { ok: false, error: "endpoint inválido" };
  }
  if (url.protocol !== "https:" || url.port !== "" || url.username !== "" || url.password !== "") {
    return { ok: false, error: "endpoint inválido" };
  }
  // El servicio exacto o un subdominio suyo; "fcm.googleapis.com.malo.com" no pasa.
  const permitido = SERVICIOS_PUSH.some((s) => url.hostname === s || url.hostname.endsWith(`.${s}`));
  return permitido ? { ok: true, valor: endpoint } : { ok: false, error: "servicio de notificaciones desconocido" };
}

// Llave en base64url que, decodificada, mide exactamente `bytes`.
function llaveValida(valor: unknown, bytes: number): valor is string {
  return typeof valor === "string" && BASE64URL.test(valor) && Buffer.from(valor, "base64url").length === bytes;
}

// p256dh: punto público P-256 sin comprimir (65 bytes, empieza con 0x04). auth: 16 bytes.
export function validarSuscripcion(datos: unknown): Validacion<Suscripcion> {
  if (typeof datos !== "object" || datos === null) return { ok: false, error: "se esperaba un objeto" };
  const { endpoint, keys } = datos as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const validado = validarEndpoint(endpoint);
  if (!validado.ok) return validado;
  const p256dh = keys?.p256dh;
  const auth = keys?.auth;
  if (!llaveValida(p256dh, 65) || Buffer.from(p256dh, "base64url")[0] !== 0x04) {
    return { ok: false, error: "llave p256dh inválida" };
  }
  if (!llaveValida(auth, 16)) return { ok: false, error: "llave auth inválida" };
  return { ok: true, valor: { endpoint: validado.valor, p256dh, auth } };
}

// --- Rutas ---

const responder = (status: number, cuerpo: { ok: boolean; error?: string }) => Response.json(cuerpo, { status });

// Lee el JSON del cuerpo con límite de tamaño. Rechaza las peticiones que el navegador
// marca como de otro sitio (Sec-Fetch-Site: cross-site): solo esta página puede suscribir
// o dar de baja. Se usa ese encabezado y no el dominio porque detrás del proxy de Railway
// el dominio que ve el servidor puede no ser el público.
async function leerCuerpo(request: Request): Promise<Validacion<unknown> & { status?: number }> {
  if (request.headers.get("sec-fetch-site") === "cross-site") {
    return { ok: false, error: "petición de otro sitio", status: 403 };
  }
  if (Number(request.headers.get("content-length") ?? 0) > BYTES_MAXIMOS) {
    return { ok: false, error: "cuerpo demasiado grande", status: 413 };
  }
  const texto = await request.text();
  if (texto.length > BYTES_MAXIMOS) return { ok: false, error: "cuerpo demasiado grande", status: 413 };
  try {
    return { ok: true, valor: JSON.parse(texto) };
  } catch {
    return { ok: false, error: "JSON inválido", status: 400 };
  }
}

// Si la base falla, se responde 503 sin detalles (el detalle va al registro del servidor).
async function conBase(accion: () => Promise<Response>): Promise<Response> {
  try {
    return await accion();
  } catch (error) {
    console.error(`Suscripciones: falló la base de datos: ${error instanceof Error ? error.message : error}`);
    return responder(503, { ok: false, error: "no disponible por ahora" });
  }
}

// POST /api/suscripciones
export async function atenderAlta(request: Request, guardar: (s: Suscripcion) => Promise<void>): Promise<Response> {
  const cuerpo = await leerCuerpo(request);
  if (!cuerpo.ok) return responder(cuerpo.status ?? 400, { ok: false, error: cuerpo.error });
  const suscripcion = validarSuscripcion(cuerpo.valor);
  if (!suscripcion.ok) return responder(400, { ok: false, error: suscripcion.error });
  return conBase(async () => {
    await guardar(suscripcion.valor);
    return responder(201, { ok: true });
  });
}

// DELETE /api/suscripciones con { endpoint }. Dar de baja algo que no existe también
// responde ok: el resultado que quiere quien llama (no recibir avisos) ya se cumple.
export async function atenderBaja(request: Request, borrar: (endpoint: string) => Promise<unknown>): Promise<Response> {
  const cuerpo = await leerCuerpo(request);
  if (!cuerpo.ok) return responder(cuerpo.status ?? 400, { ok: false, error: cuerpo.error });
  const endpoint = validarEndpoint((cuerpo.valor as { endpoint?: unknown } | null)?.endpoint);
  if (!endpoint.ok) return responder(400, { ok: false, error: endpoint.error });
  return conBase(async () => {
    await borrar(endpoint.valor);
    return responder(200, { ok: true });
  });
}

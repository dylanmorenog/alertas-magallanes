// Una corrida del cron de avisos: leer el pronóstico, decidir y mandar las notificaciones.
// scripts/notificar.ts solo conecta esto con la base, Open-Meteo y web-push; aquí todo
// llega por parámetro, así que se prueba sin mandar nada de verdad.

import { createECDH } from "node:crypto";
import { contenidoAviso, decidirAviso, situacionDe, type ContenidoAviso } from "./avisos.ts";
import { llavePublicaValida } from "./alertas-cliente.ts";
import {
  borrarSuscripciones,
  buscarSuscripcion,
  conEstadoAviso,
  contarSuscripciones,
  describirError,
  leerEstadoAviso,
  listarSuscripciones,
  ultimasSuscripciones,
  type Apartador,
  type Consultor,
  type Suscripcion,
} from "./db.ts";
import type { RespuestaGeneral } from "./resumen.ts";
import { ZONA_HORARIA } from "./open-meteo.ts";
import { AVISO_PUSH_PRUEBA } from "../config/reglas.ts";

// --- Configuración (variables de entorno) ---

// MODO_AVISOS decide a quién se le manda:
// - sin valor o "pausa": a nadie. Escribe en el registro qué haría y las últimas
//   suscripciones, para saber el número de la propia.
// - "prueba:12": un aviso de prueba SOLO a la suscripción 12.
// - "todos": el funcionamiento normal.
// Lo más delicado (avisar a todo el pueblo) es lo único que hay que pedir con todas sus
// letras. Un valor mal escrito es un error y no manda nada.
export type Modo = { tipo: "pausa" } | { tipo: "prueba"; id: string } | { tipo: "todos" };

export function leerModo(valor: string | undefined): Modo {
  const modo = (valor ?? "").trim();
  if (modo === "" || modo === "pausa") return { tipo: "pausa" };
  if (modo === "todos") return { tipo: "todos" };
  // Hasta 18 dígitos: siempre cabe en el bigint de la base.
  const id = /^prueba:([1-9]\d{0,17})$/.exec(modo)?.[1];
  if (id) return { tipo: "prueba", id };
  throw new Error(`MODO_AVISOS inválido: "${modo}". Debe ser pausa, prueba:NÚMERO o todos. No se mandó nada.`);
}

// El modo como se escribe en MODO_AVISOS, para el registro: pausa, prueba:N o todos.
export function describirModo(modo: Modo): string {
  return modo.tipo === "prueba" ? `prueba:${modo.id}` : modo.tipo;
}

// Las variables sin las que no se puede mandar nada. Se revisan todas juntas antes de empezar:
// si faltan varias (por ejemplo, se pegaron en otro servicio), el registro las nombra todas
// de una vez. SECRETO_REVALIDAR y MODO_AVISOS no están aquí a propósito: sin secreto el aviso
// sale igual (solo no se actualiza la página) y sin modo es pausa.
export const VARIABLES_NECESARIAS = ["DATABASE_URL", "VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY"] as const;

export function revisarVariables(env: Record<string, string | undefined>): void {
  const faltan = VARIABLES_NECESARIAS.filter((nombre) => !env[nombre]?.trim());
  if (faltan.length === 0) return;
  // RAILWAY_SERVICE_NAME lo pone Railway: dice en qué servicio hay que agregarlas.
  const servicio = env.RAILWAY_SERVICE_NAME ? ` del servicio «${env.RAILWAY_SERVICE_NAME}»` : "";
  throw new Error(`Faltan variables${servicio}: ${faltan.join(", ")}. No se mandó nada.`);
}

export type LlavesVapid = { publicKey: string; privateKey: string };

// Revisa las llaves antes de usarlas. Si no fueran pareja, el servicio de notificaciones
// rechazaría todos los avisos (403), y eso se descubriría el día de la alerta. La pública se
// puede calcular a partir de la privada: si no coincide con la configurada, están revueltas.
export function leerLlavesVapid(env: Record<string, string | undefined>): LlavesVapid {
  const publicKey = env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = env.VAPID_PRIVATE_KEY?.trim();
  if (!publicKey) throw new Error("Falta VAPID_PUBLIC_KEY.");
  if (!privateKey) throw new Error("Falta VAPID_PRIVATE_KEY.");
  if (!llavePublicaValida(publicKey)) throw new Error("VAPID_PUBLIC_KEY está mal copiada (no es una llave pública VAPID).");
  if (!/^[A-Za-z0-9_-]{43}$/.test(privateKey)) {
    throw new Error("VAPID_PRIVATE_KEY está mal copiada (no es una llave privada VAPID).");
  }
  const curva = createECDH("prime256v1");
  curva.setPrivateKey(Buffer.from(privateKey, "base64url"));
  if (curva.getPublicKey().toString("base64url") !== publicKey) {
    throw new Error("VAPID_PUBLIC_KEY y VAPID_PRIVATE_KEY no son del mismo par.");
  }
  return { publicKey, privateKey };
}

// --- Envío ---

// Manda un aviso a una suscripción; falla (rechaza) si el servicio no lo aceptó.
export type Enviar = (suscripcion: Suscripcion, contenido: ContenidoAviso) => Promise<unknown>;

export type ResultadoEnvio = {
  entregados: number; // aceptados por el servicio de notificaciones
  vencidas: string[]; // endpoints que ya no existen: hay que borrarlos
  fallidos: string[]; // por qué falló cada uno de los demás (sin el endpoint)
};

// Cuánto esperar antes de cada intento. Un fallo pasajero no debe dejar a alguien sin aviso:
// esta alerta no se repite en la siguiente corrida.
const ESPERAS_MS = [0, 5_000, 20_000];
const ENVIOS_A_LA_VEZ = 50;

const codigoDe = (error: unknown) => (error as { statusCode?: unknown } | null)?.statusCode;

// El dominio basta para saber de qué servicio es; el endpoint completo no va al registro.
function describirFallo(s: Suscripcion, error: unknown): string {
  const codigo = codigoDe(error);
  const detalle = typeof codigo === "number" ? `respondió ${codigo}` : (error as Error)?.message;
  return `${new URL(s.endpoint).hostname}: ${detalle}`;
}

export async function enviarAvisos(
  suscripciones: Suscripcion[],
  contenido: ContenidoAviso,
  enviar: Enviar,
  esperas = ESPERAS_MS,
): Promise<ResultadoEnvio> {
  const resultado: ResultadoEnvio = { entregados: 0, vencidas: [], fallidos: [] };
  let pendientes = suscripciones;

  // Por rondas: primero todos una vez y luego solo los que fallaron. Así los celulares que
  // funcionan reciben el aviso enseguida, sin esperar a los que dan problemas.
  for (const [ronda, espera] of esperas.entries()) {
    if (pendientes.length === 0) break;
    if (espera > 0) await new Promise((listo) => setTimeout(listo, espera));
    const esUltima = ronda === esperas.length - 1;
    const reintentar: Suscripcion[] = [];

    for (let i = 0; i < pendientes.length; i += ENVIOS_A_LA_VEZ) {
      await Promise.all(
        pendientes.slice(i, i + ENVIOS_A_LA_VEZ).map(async (s) => {
          try {
            await enviar(s, contenido);
            resultado.entregados += 1;
          } catch (error) {
            const codigo = codigoDe(error);
            // 404 y 410: la suscripción ya no existe (quitó el permiso o desinstaló la app).
            if (codigo === 404 || codigo === 410) resultado.vencidas.push(s.endpoint);
            // Pasajero: sin respuesta (red o tiempo agotado), demasiadas peticiones (429) o
            // falla del servicio (5xx). Lo demás (400, 403) daría lo mismo al repetirlo.
            else if (!esUltima && (typeof codigo !== "number" || codigo === 429 || codigo >= 500)) reintentar.push(s);
            else resultado.fallidos.push(describirFallo(s, error));
          }
        }),
      );
    }
    pendientes = reintentar;
  }
  return resultado;
}

// --- La corrida ---

export type Corrida = {
  modo: Modo;
  pool: Apartador & Consultor;
  obtenerRespuesta: () => Promise<RespuestaGeneral>; // la misma respuesta que la página
  enviar: Enviar;
  // Que la página muestre ya esta respuesta (src/lib/revalidar.ts). Falla si no se logró.
  actualizarPagina: (titulo: string) => Promise<void>;
  ahora: Date;
  registrar: (linea: string) => void;
  esperas?: number[];
};

const resumir = (r: ResultadoEnvio) =>
  `${r.entregados} entregados, ${r.vencidas.length} vencidas, ${r.fallidos.length} fallidos`;

const fechaLocal = new Intl.DateTimeFormat("es-MX", {
  timeZone: ZONA_HORARIA,
  dateStyle: "medium",
  timeStyle: "medium",
});

// Primero la página y después el aviso: quien lo toque debe encontrar la misma respuesta. Si
// la página no se pudo actualizar, el aviso se manda igual: una página atrasada confunde,
// pero una alerta que no llega es peor.
async function intentarActualizar(c: Corrida, titulo: string): Promise<void> {
  try {
    await c.actualizarPagina(titulo);
    c.registrar(`Página actualizada: muestra «${titulo}».`);
  } catch (error) {
    c.registrar(`ATENCIÓN: no se pudo actualizar la página: ${describirError(error)}`);
  }
}

export async function correr(c: Corrida): Promise<void> {
  // La primera línea de cada corrida, haya o no alerta: con qué modo arrancó y a cuántos les
  // llegaría un aviso. Solo un número: ni endpoints ni llaves. Si el conteo falla, "?" y se
  // sigue: esta línea es para leer el registro, no puede ser la razón de que falle la corrida.
  const total = await contarSuscripciones(c.pool).then(String, () => "?");
  c.registrar(`Modo: ${describirModo(c.modo)} · Suscripciones: ${total}`);

  if (c.modo.tipo === "prueba") return probar(c, c.modo.id);

  // Antes de tocar la base: si Open-Meteo falla, la corrida termina con error, el estado no
  // cambia y la siguiente lo vuelve a intentar.
  const respuesta = await c.obtenerRespuesta();
  const situacion = situacionDe(respuesta);
  c.registrar(`Pronóstico: ${respuesta.titulo} ${respuesta.detalle}`);

  if (c.modo.tipo === "pausa") {
    const { avisar, motivo } = decidirAviso(await leerEstadoAviso(c.pool), situacion, c.ahora);
    const { total, ultimas } = await ultimasSuscripciones(c.pool, 10);
    c.registrar(`EN PAUSA (MODO_AVISOS no es "todos"): no se manda nada. ${avisar ? "Avisaría" : "No avisaría"}: ${motivo}`);
    c.registrar(`Suscripciones: ${total}. Las últimas:`);
    for (const s of ultimas) c.registrar(`  número ${s.id} · ${fechaLocal.format(s.creadaEn)} · ${s.servicio}`);
    // También en pausa, para descubrir aquí un secreto mal puesto y no el día de la alerta.
    await intentarActualizar(c, respuesta.titulo);
    return;
  }

  // Todo dentro de la transacción de conEstadoAviso: si algo falla, no queda como avisado.
  const mensaje = await conEstadoAviso(c.pool, async (estado, db) => {
    const decision = decidirAviso(estado, situacion, c.ahora);
    if (!decision.avisar) return { estado: decision.estado, resultado: `No se avisa: ${decision.motivo}` };

    await intentarActualizar(c, respuesta.titulo);
    const resultado = await enviarAvisos(await listarSuscripciones(db), contenidoAviso(respuesta), c.enviar, c.esperas);
    for (const fallo of resultado.fallidos) c.registrar(`Falló un envío: ${fallo}`);
    // Si no le llegó a nadie por un problema nuestro o del servicio, no cuenta como avisado:
    // la próxima corrida lo intenta otra vez. Con uno solo entregado sí cuenta, porque
    // repetirlo le mandaría la misma alerta dos veces a quien ya la recibió.
    if (resultado.entregados === 0 && resultado.fallidos.length > 0) {
      throw new Error(`No se pudo entregar ningún aviso (${resumir(resultado)}). Se reintenta en la próxima corrida.`);
    }
    await borrarSuscripciones(db, resultado.vencidas);
    return { estado: decision.estado, resultado: `AVISO ENVIADO (${decision.motivo}): ${resumir(resultado)}` };
  });
  c.registrar(mensaje);
}

// Un aviso de prueba a una sola suscripción. No lee el pronóstico ni toca el estado de los
// avisos: una prueba no puede gastar ni adelantar una alerta de verdad.
async function probar(c: Corrida, id: string): Promise<void> {
  const suscripcion = await buscarSuscripcion(c.pool, id);
  if (suscripcion === null) throw new Error(`No existe la suscripción número ${id}. No se mandó nada.`);

  const resultado = await enviarAvisos([suscripcion], { ...AVISO_PUSH_PRUEBA, url: "/" }, c.enviar, c.esperas);
  await borrarSuscripciones(c.pool, resultado.vencidas);
  if (resultado.vencidas.length > 0) {
    throw new Error(`La suscripción ${id} ya no existe en ese celular y se borró. Vuelve a activar las alertas.`);
  }
  if (resultado.entregados === 0) throw new Error(`No se pudo mandar la prueba: ${resultado.fallidos.join("; ")}`);
  c.registrar(`PRUEBA enviada solo a la suscripción ${id}. Nadie más recibió nada.`);
}

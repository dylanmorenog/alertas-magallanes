// La corrida del cron de avisos, contra PostgreSQL de verdad (PGlite) y con un servicio de
// notificaciones falso que anota a quién se le mandó. Nunca sale un aviso real.

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createECDH } from "node:crypto";
import type { ContenidoAviso } from "./avisos.ts";
import { estadoDesdeFila, guardarSuscripcion, listarSuscripciones, type Consultor, type Suscripcion } from "./db.ts";
import { pronosticoDeEjemplo, type Escenario } from "./ejemplos.ts";
import { correr, describirModo, enviarAvisos, leerLlavesVapid, leerModo, revisarVariables, type Modo } from "./notificar.ts";
import { postgresMigrado, type PostgresDePrueba } from "./postgres-de-prueba.ts";
import { evaluarPronostico, respuestaGeneral } from "./resumen.ts";
import { textoVigiladoEn } from "./vigilados.ts";
import { AVISO_PUSH, AVISO_PUSH_PRUEBA, RESPUESTA_GENERAL } from "../config/reglas.ts";

let pg: PostgresDePrueba;
let db: Consultor;

before(async () => {
  pg = await postgresMigrado();
  db = pg.conexion;
});
after(() => pg.cerrar());
beforeEach(async () => {
  await db.query("TRUNCATE suscripciones RESTART IDENTITY");
  await db.query("UPDATE estado_aviso SET en_rojo = false, salio_de_rojo_en = NULL, ultimo_aviso_en = NULL");
});

const suscripcion = (nombre: string): Suscripcion => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/${nombre}`,
  p256dh: "llave",
  auth: "auth",
});
const contenido: ContenidoAviso = { titulo: "t", cuerpo: "c", url: "/" };
const conCodigo = (statusCode: number) => Object.assign(new Error("Received unexpected response code"), { statusCode });

// Servicio falso: `fallas` dice, por celular, con qué error responde en cada intento; cuando
// se acaban (o si no tiene), acepta el aviso.
function servicioFalso(fallas: Record<string, Error[]> = {}) {
  const recibidos: { nombre: string; contenido: ContenidoAviso }[] = [];
  let intentos = 0;
  const enviar = async (s: Suscripcion, contenido: ContenidoAviso) => {
    intentos += 1;
    const nombre = s.endpoint.split("/").at(-1)!;
    const falla = fallas[nombre]?.shift();
    if (falla) throw falla;
    recibidos.push({ nombre, contenido });
  };
  return { enviar, recibidos, nombres: () => recibidos.map((r) => r.nombre), intentos: () => intentos };
}

const hoy = "2026-12-12";
const respuestaDe = (e: Escenario) => respuestaGeneral(evaluarPronostico(pronosticoDeEjemplo(e, hoy), hoy), hoy);

async function corrida(
  modo: Modo,
  escenario: Escenario,
  servicio = servicioFalso(),
  hora = "12:00",
  actualizarPagina: (titulo: string) => Promise<void> = async () => {},
) {
  const registro: string[] = [];
  const promesa = correr({
    modo,
    pool: { ...pg.pool, query: db.query },
    obtenerRespuesta: async () => respuestaDe(escenario),
    enviar: servicio.enviar,
    actualizarPagina,
    ahora: new Date(`${hoy}T${hora}:00Z`),
    registrar: (linea) => registro.push(linea),
    esperas: [0, 0, 0],
  });
  await promesa;
  return registro.join("\n");
}
const leerEstado = async () => estadoDesdeFila((await db.query("SELECT * FROM estado_aviso")).rows[0]);
const guardar = async (...nombres: string[]) => {
  for (const nombre of nombres) await guardarSuscripcion(db, suscripcion(nombre));
};
const guardadas = async () => (await listarSuscripciones(db)).map((s) => s.endpoint.split("/").at(-1));

// --- Modos ---

test("MODO_AVISOS: sin valor es pausa; avisar a todos hay que pedirlo exacto", () => {
  assert.deepEqual(leerModo(undefined), { tipo: "pausa" });
  assert.deepEqual(leerModo(" "), { tipo: "pausa" });
  assert.deepEqual(leerModo("pausa"), { tipo: "pausa" });
  assert.deepEqual(leerModo("todos"), { tipo: "todos" });
  assert.deepEqual(leerModo("prueba:12"), { tipo: "prueba", id: "12" });
  for (const malo of ["Todos", "si", "prueba", "prueba:", "prueba:0", "prueba:1,2", "prueba:todos", `prueba:${"9".repeat(19)}`]) {
    assert.throws(() => leerModo(malo), /MODO_AVISOS inválido/, malo);
  }
});

test("llaves VAPID: acepta un par correcto; rechaza las que faltan, están cortadas o son de pares distintos", () => {
  const par = () => {
    const curva = createECDH("prime256v1");
    curva.generateKeys();
    const privada = Buffer.concat([Buffer.alloc(32), curva.getPrivateKey()]).subarray(-32);
    return { VAPID_PUBLIC_KEY: curva.getPublicKey().toString("base64url"), VAPID_PRIVATE_KEY: privada.toString("base64url") };
  };
  const a = par();
  const b = par();
  assert.deepEqual(leerLlavesVapid(a), { publicKey: a.VAPID_PUBLIC_KEY, privateKey: a.VAPID_PRIVATE_KEY });
  assert.throws(() => leerLlavesVapid({}), /Falta VAPID_PUBLIC_KEY/);
  assert.throws(() => leerLlavesVapid({ ...a, VAPID_PRIVATE_KEY: undefined }), /Falta VAPID_PRIVATE_KEY/);
  assert.throws(() => leerLlavesVapid({ ...a, VAPID_PUBLIC_KEY: "abc" }), /VAPID_PUBLIC_KEY está mal copiada/);
  assert.throws(() => leerLlavesVapid({ ...a, VAPID_PRIVATE_KEY: a.VAPID_PRIVATE_KEY.slice(1) }), /VAPID_PRIVATE_KEY está mal copiada/);
  assert.throws(() => leerLlavesVapid({ ...a, VAPID_PRIVATE_KEY: b.VAPID_PRIVATE_KEY }), /no son del mismo par/);
});

test("si faltan variables, las nombra todas de una vez y dice en qué servicio", () => {
  // Así se veía el servicio notificar en Railway: solo las variables que pone Railway.
  assert.throws(
    () => revisarVariables({ RAILWAY_SERVICE_NAME: "notificar" }),
    /^Error: Faltan variables del servicio «notificar»: DATABASE_URL, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY\. No se mandó nada\.$/,
  );
  assert.throws(() => revisarVariables({ DATABASE_URL: "x", VAPID_PUBLIC_KEY: " ", VAPID_PRIVATE_KEY: "y" }), /: VAPID_PUBLIC_KEY\./);
  revisarVariables({ DATABASE_URL: "x", VAPID_PUBLIC_KEY: "y", VAPID_PRIVATE_KEY: "z" }); // sin MODO ni secreto: no es error
});

// --- Envío ---

test("404 y 410 son vencidas y no se reintentan", async () => {
  const servicio = servicioFalso({ a: [conCodigo(404)], b: [conCodigo(410)] });
  const r = await enviarAvisos(["a", "b", "c"].map(suscripcion), contenido, servicio.enviar, [0, 0, 0]);
  assert.deepEqual(r, { entregados: 1, vencidas: [suscripcion("a").endpoint, suscripcion("b").endpoint], fallidos: [] });
  assert.equal(servicio.intentos(), 3);
});

test("lo pasajero (sin red, 429, 5xx) se reintenta, solo con los que fallaron", async () => {
  const servicio = servicioFalso({ a: [new Error("Socket timeout")], b: [conCodigo(429), conCodigo(503)] });
  const r = await enviarAvisos(["a", "b", "c"].map(suscripcion), contenido, servicio.enviar, [0, 0, 0]);
  assert.deepEqual(r, { entregados: 3, vencidas: [], fallidos: [] });
  assert.deepEqual(servicio.nombres(), ["c", "a", "b"]);
});

test("tras tres intentos se rinde; un 403 no se reintenta. El registro no lleva el endpoint", async () => {
  const servicio = servicioFalso({ a: [503, 503, 503].map(conCodigo), b: [conCodigo(403)] });
  const r = await enviarAvisos(["a", "b"].map(suscripcion), contenido, servicio.enviar, [0, 0, 0]);
  assert.deepEqual(r.fallidos.sort(), ["fcm.googleapis.com: respondió 403", "fcm.googleapis.com: respondió 503"]);
  assert.equal(servicio.intentos(), 4);
});

test("más suscripciones que un lote: les llega a todas una sola vez", async () => {
  const nombres = Array.from({ length: 120 }, (_, i) => `c${i}`);
  const servicio = servicioFalso();
  const r = await enviarAvisos(nombres.map(suscripcion), contenido, servicio.enviar, [0]);
  assert.equal(r.entregados, 120);
  assert.deepEqual(servicio.nombres(), nombres);
});

// --- Modo todos ---

test("todos: al pasar a rojo avisa a cada una, una vez, y borra las vencidas", async () => {
  await guardar("a", "vieja", "b");
  const servicio = servicioFalso({ vieja: [conCodigo(410)] });
  const registro = await corrida({ tipo: "todos" }, "rojo", servicio);
  assert.match(registro, /AVISO ENVIADO .*2 entregados, 1 vencidas, 0 fallidos/);
  assert.deepEqual(servicio.nombres(), ["a", "b"]);
  assert.equal(servicio.recibidos[0]!.contenido.titulo, AVISO_PUSH.titulo);
  assert.deepEqual(await guardadas(), ["a", "b"]);
  assert.equal((await leerEstado()).enRojo, true);

  // 15 minutos después, todavía en rojo: nada.
  assert.match(await corrida({ tipo: "todos" }, "rojo", servicio, "12:15"), /No se avisa: sigue en rojo/);
  assert.equal(servicio.recibidos.length, 2);
});

test("todos: sin rojo, o con «Posible mal tiempo», no manda nada", async () => {
  await guardar("a");
  const servicio = servicioFalso();
  for (const escenario of ["verde", "amarillo", "posible", "sindatos"] as const) {
    await corrida({ tipo: "todos" }, escenario, servicio);
  }
  assert.equal(servicio.intentos(), 0);
});

test("todos: si no le llegó a nadie, no cuenta como avisado y la próxima corrida lo logra", async () => {
  await guardar("a", "b");
  const caido = servicioFalso({ a: [503, 503, 503].map(conCodigo), b: [conCodigo(403)] });
  await assert.rejects(corrida({ tipo: "todos" }, "rojo", caido), /No se pudo entregar ningún aviso/);
  assert.equal((await leerEstado()).enRojo, false);

  const servicio = servicioFalso();
  await corrida({ tipo: "todos" }, "rojo", servicio, "12:15");
  assert.deepEqual(servicio.nombres(), ["a", "b"]);
});

test("todos: con que uno lo reciba ya cuenta, para no mandárselo dos veces", async () => {
  await guardar("a", "b");
  const servicio = servicioFalso({ b: [conCodigo(400)] });
  const registro = await corrida({ tipo: "todos" }, "rojo", servicio);
  assert.match(registro, /Falló un envío: fcm.googleapis.com: respondió 400/);
  await corrida({ tipo: "todos" }, "rojo", servicio, "12:15");
  assert.deepEqual(servicio.nombres(), ["a"]);
  assert.deepEqual(await guardadas(), ["a", "b"]); // un 400 no es una suscripción vencida
});

test("si Open-Meteo falla, la corrida termina con error y no cambia nada", async () => {
  await guardar("a");
  const servicio = servicioFalso();
  const antes = await leerEstado();
  await assert.rejects(
    correr({
      modo: { tipo: "todos" },
      pool: { ...pg.pool, query: db.query },
      obtenerRespuesta: () => Promise.reject(new Error("Open-Meteo respondió 502")),
      enviar: servicio.enviar,
      actualizarPagina: async () => {},
      ahora: new Date(),
      registrar: () => {},
    }),
    /Open-Meteo respondió 502/,
  );
  assert.deepEqual(await leerEstado(), antes);
  assert.equal(servicio.intentos(), 0);
});

// --- La página antes del aviso ---

test("primero se actualiza la página y después salen los avisos; sin aviso no se toca", async () => {
  await guardar("a");
  const servicio = servicioFalso();
  const pasos: string[] = [];
  const actualizar = async (titulo: string) => void pasos.push(`${titulo}, con ${servicio.intentos()} envíos`);
  await corrida({ tipo: "todos" }, "rojo", servicio, "12:00", actualizar);
  assert.deepEqual(pasos, [`${RESPUESTA_GENERAL.rojo}, con 0 envíos`]);
  assert.equal(servicio.intentos(), 1);

  await corrida({ tipo: "todos" }, "rojo", servicio, "12:15", actualizar); // sigue en rojo
  await corrida({ tipo: "prueba", id: "1" }, "rojo", servicio, "12:30", actualizar);
  assert.equal(pasos.length, 1);
});

test("si la página no se pudo actualizar, el aviso se manda igual y queda en el registro", async () => {
  await guardar("a");
  const servicio = servicioFalso();
  const fallar = () => Promise.reject(new Error("/api/revalidar respondió 401"));
  const registro = await corrida({ tipo: "todos" }, "rojo", servicio, "12:00", fallar);
  assert.match(registro, /ATENCIÓN: no se pudo actualizar la página: \/api\/revalidar respondió 401/);
  assert.deepEqual(servicio.nombres(), ["a"]);

  // En pausa también se revisa, para descubrir un secreto mal puesto antes de la alerta.
  assert.match(await corrida({ tipo: "pausa" }, "verde", servicio, "12:15", fallar), /ATENCIÓN/);
});

// --- La primera línea del registro ---

test("cada corrida empieza con el modo y cuántas suscripciones hay, aunque no haya rojo", async () => {
  await guardar("a", "b", "c");
  const primera = async (modo: Modo, escenario: Escenario) => (await corrida(modo, escenario)).split("\n")[0];
  assert.equal(await primera({ tipo: "todos" }, "verde"), "Modo: todos · Suscripciones: 3");
  assert.equal(await primera({ tipo: "pausa" }, "amarillo"), "Modo: pausa · Suscripciones: 3");
  assert.equal(await primera({ tipo: "prueba", id: "2" }, "verde"), "Modo: prueba:2 · Suscripciones: 3");

  await db.query("TRUNCATE suscripciones");
  assert.equal(await primera({ tipo: "pausa" }, "verde"), "Modo: pausa · Suscripciones: 0");
});

test("el modo se escribe igual que en MODO_AVISOS", () => {
  for (const valor of ["pausa", "todos", "prueba:12"]) assert.equal(describirModo(leerModo(valor)), valor);
  assert.equal(describirModo(leerModo(undefined)), "pausa");
});

test("si el conteo falla, pone «?» y la corrida sigue normal", async () => {
  await guardar("a");
  const registro: string[] = [];
  await correr({
    modo: { tipo: "todos" },
    // El conteo usa pool.query; el estado de los avisos, una conexión apartada (connect).
    pool: { ...pg.pool, query: () => Promise.reject(new Error("connection terminated")) },
    obtenerRespuesta: async () => respuestaDe("verde"),
    enviar: servicioFalso().enviar,
    actualizarPagina: async () => {},
    ahora: new Date(`${hoy}T12:00:00Z`),
    registrar: (linea) => registro.push(linea),
  });
  assert.equal(registro[0], "Modo: todos · Suscripciones: ?");
  assert.match(registro.at(-1)!, /No se avisa: sin rojo/);
});

test("el registro nunca lleva endpoints, llaves ni la conexión a la base", async () => {
  // Valores que no pueden aparecer por casualidad en un texto.
  const secreta = { endpoint: "https://fcm.googleapis.com/fcm/send/ENDPOINT-SECRETO-9f3a", p256dh: "P256DH-SECRETA-7c1e", auth: "AUTH-SECRETA-4b2d" };
  await guardarSuscripcion(db, secreta);
  const registro = [
    await corrida({ tipo: "pausa" }, "rojo"),
    await corrida({ tipo: "todos" }, "rojo"),
    await corrida({ tipo: "prueba", id: "1" }, "rojo"),
  ].join("\n");
  assert.match(registro, /PRUEBA enviada solo a la suscripción 1/); // sí se intentó mandar
  for (const prohibido of ["ENDPOINT-SECRETO", "/fcm/send/", secreta.p256dh, secreta.auth, "postgres://"]) {
    assert.ok(!registro.includes(prohibido), prohibido);
  }
});

// --- Pausa y prueba ---

test("pausa: no manda ni guarda nada, aunque haya rojo; dice qué haría y lista las suscripciones", async () => {
  await guardar("a", "b");
  const servicio = servicioFalso();
  const antes = await leerEstado();
  const registro = await corrida({ tipo: "pausa" }, "rojo", servicio);
  assert.match(registro, /EN PAUSA.*no se manda nada\. Avisaría: pasó a rojo/);
  assert.match(registro, /Suscripciones: 2/);
  assert.match(registro, /número 2 · .+ · fcm\.googleapis\.com/);
  assert.ok(!registro.includes("/fcm/send/"), "el registro no lleva el endpoint");
  assert.equal(servicio.intentos(), 0);
  assert.deepEqual(await leerEstado(), antes);
});

test("prueba: le llega SOLO a esa suscripción y no gasta la alerta de verdad", async () => {
  await guardar("a", "b", "c");
  const servicio = servicioFalso();
  const antes = await leerEstado();
  assert.match(await corrida({ tipo: "prueba", id: "2" }, "rojo", servicio), /PRUEBA enviada solo a la suscripción 2/);
  assert.deepEqual(servicio.recibidos, [{ nombre: "b", contenido: { ...AVISO_PUSH_PRUEBA, url: "/" } }]);
  assert.deepEqual(await leerEstado(), antes);
});

test("prueba: con un número que no existe no manda nada; si está vencida, borra solo esa", async () => {
  await guardar("a", "b");
  const servicio = servicioFalso({ b: [conCodigo(410)] });
  await assert.rejects(corrida({ tipo: "prueba", id: "99" }, "rojo", servicio), /No existe la suscripción número 99/);
  assert.equal(servicio.intentos(), 0);
  await assert.rejects(corrida({ tipo: "prueba", id: "2" }, "rojo", servicio), /ya no existe en ese celular/);
  assert.deepEqual(await guardadas(), ["a"]);
});

test("los textos de la prueba no contienen los que vigila UptimeRobot", () => {
  for (const texto of Object.values(AVISO_PUSH_PRUEBA)) assert.equal(textoVigiladoEn(texto), null);
});

// Altas y bajas: validación y rutas, guardando en PostgreSQL real (PGlite).

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createECDH, randomBytes } from "node:crypto";
import { atenderAlta, atenderBaja, validarEndpoint, validarSuscripcion } from "./suscripciones.ts";
import { borrarSuscripcion, guardarSuscripcion, listarSuscripciones } from "./db.ts";
import { postgresMigrado, type PostgresDePrueba } from "./postgres-de-prueba.ts";

// Llaves como las genera un navegador: punto P-256 sin comprimir (65 bytes) y 16 bytes.
function llavesDeNavegador() {
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  return { p256dh: ecdh.getPublicKey().toString("base64url"), auth: randomBytes(16).toString("base64url") };
}

const ENDPOINT = "https://fcm.googleapis.com/fcm/send/dV9yZ3k:APA91bH";
const suscripcionDeNavegador = (endpoint = ENDPOINT) => ({ endpoint, expirationTime: null, keys: llavesDeNavegador() });

const peticion = (metodo: string, cuerpo: unknown, encabezados: Record<string, string> = {}) =>
  new Request("https://alertas.test/api/suscripciones", {
    method: metodo,
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", ...encabezados },
    body: typeof cuerpo === "string" ? cuerpo : JSON.stringify(cuerpo),
  });

// --- Endpoint ---

test("endpoints de los servicios de notificaciones conocidos: sí", () => {
  for (const endpoint of [
    "https://fcm.googleapis.com/fcm/send/abc",
    "https://web.push.apple.com/QGuQyavXutnMH",
    "https://updates.push.services.mozilla.com/wpush/v2/gAAAAA",
    "https://wns2-par02p.notify.windows.com/w/?token=BQYAAA",
  ]) {
    assert.equal(validarEndpoint(endpoint).ok, true, endpoint);
  }
});

test("cualquier otra dirección: no (el cron no debe poder mandar peticiones a donde sea)", () => {
  for (const endpoint of [
    "http://fcm.googleapis.com/fcm/send/abc", // sin https
    "https://fcm.googleapis.com.malo.com/x", // se parece, pero es otro dominio
    "https://malofcm.googleapis.com.ejemplo/x",
    "https://postgres.railway.internal:5432/", // la base de datos, por la red interna
    "https://fcm.googleapis.com:8443/x", // otro puerto
    "https://usuario:clave@fcm.googleapis.com/x",
    "https://169.254.169.254/latest/meta-data",
    "javascript:alert(1)",
    "no es una url",
    `https://fcm.googleapis.com/${"a".repeat(2048)}`,
    42,
    null,
  ]) {
    assert.equal(validarEndpoint(endpoint).ok, false, String(endpoint).slice(0, 60));
  }
});

// --- Llaves ---

test("una suscripción real de navegador es válida y se queda solo con lo necesario", () => {
  const datos = suscripcionDeNavegador();
  assert.deepEqual(validarSuscripcion(datos), {
    ok: true,
    valor: { endpoint: datos.endpoint, p256dh: datos.keys.p256dh, auth: datos.keys.auth },
  });
});

test("llaves con tamaño, formato o forma incorrectos: no", () => {
  const buena = suscripcionDeNavegador();
  const casos: [unknown, RegExp][] = [
    [{ ...buena, keys: { ...buena.keys, p256dh: randomBytes(64).toString("base64url") } }, /p256dh/], // 64 bytes
    [{ ...buena, keys: { ...buena.keys, p256dh: Buffer.concat([Buffer.from([2]), randomBytes(64)]).toString("base64url") } }, /p256dh/], // no empieza con 0x04
    [{ ...buena, keys: { ...buena.keys, auth: randomBytes(15).toString("base64url") } }, /auth/],
    [{ ...buena, keys: { ...buena.keys, auth: "no válida!" } }, /auth/],
    [{ ...buena, keys: undefined }, /p256dh/],
    [{ endpoint: buena.endpoint }, /p256dh/],
    ["texto", /objeto/],
    [null, /objeto/],
  ];
  for (const [datos, error] of casos) {
    const resultado = validarSuscripcion(datos);
    assert.equal(resultado.ok, false);
    if (!resultado.ok) assert.match(resultado.error, error);
  }
});

// --- Rutas, con la base ---

let pg: PostgresDePrueba;
before(async () => {
  pg = await postgresMigrado();
});
after(() => pg.cerrar());
beforeEach(() => pg.conexion.query("TRUNCATE suscripciones"));

const alta = (request: Request) => atenderAlta(request, (s) => guardarSuscripcion(pg.conexion, s));
const baja = (request: Request) => atenderBaja(request, (e) => borrarSuscripcion(pg.conexion, e));

test("alta: 201 y queda guardada; repetirla no la duplica", async () => {
  const datos = suscripcionDeNavegador();
  const respuesta = await alta(peticion("POST", datos));
  assert.equal(respuesta.status, 201);
  assert.deepEqual(await respuesta.json(), { ok: true });
  assert.equal((await alta(peticion("POST", datos))).status, 201);
  assert.deepEqual(await listarSuscripciones(pg.conexion), [
    { endpoint: datos.endpoint, p256dh: datos.keys.p256dh, auth: datos.keys.auth },
  ]);
});

test("baja: 200 y se borra; dar de baja otra vez también responde ok", async () => {
  const datos = suscripcionDeNavegador();
  await alta(peticion("POST", datos));
  assert.equal((await baja(peticion("DELETE", { endpoint: datos.endpoint }))).status, 200);
  assert.deepEqual(await listarSuscripciones(pg.conexion), []);
  assert.equal((await baja(peticion("DELETE", { endpoint: datos.endpoint }))).status, 200);
});

test("datos inválidos: 400 y no se guarda nada", async () => {
  const mala = { ...suscripcionDeNavegador(), endpoint: "https://postgres.railway.internal/" };
  for (const request of [peticion("POST", mala), peticion("POST", "{no es json"), peticion("DELETE", { endpoint: 5 })]) {
    const respuesta = await (request.method === "POST" ? alta(request) : baja(request));
    assert.equal(respuesta.status, 400);
    assert.equal((await respuesta.json()).ok, false);
  }
  assert.deepEqual(await listarSuscripciones(pg.conexion), []);
});

test("desde otro sitio: 403, aunque los datos sean válidos", async () => {
  const respuesta = await alta(peticion("POST", suscripcionDeNavegador(), { "sec-fetch-site": "cross-site" }));
  assert.equal(respuesta.status, 403);
  assert.deepEqual(await listarSuscripciones(pg.conexion), []);
});

test("cuerpo demasiado grande: 413 sin leerlo", async () => {
  const enorme = { ...suscripcionDeNavegador(), relleno: "x".repeat(5000) };
  assert.equal((await alta(peticion("POST", enorme))).status, 413);
});

test("si la base falla: 503 sin detalles internos", async () => {
  const respuesta = await atenderAlta(peticion("POST", suscripcionDeNavegador()), async () => {
    throw new Error("connect ECONNREFUSED 10.0.0.5:5432");
  });
  assert.equal(respuesta.status, 503);
  const cuerpo = await respuesta.json();
  assert.deepEqual(cuerpo, { ok: false, error: "no disponible por ahora" });
});

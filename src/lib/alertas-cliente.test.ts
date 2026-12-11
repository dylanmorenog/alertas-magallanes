import { test } from "node:test";
import assert from "node:assert/strict";
import { createECDH } from "node:crypto";
import { base64urlABytes, esIOS, estadoAlertas, llavePublicaValida, type Entorno } from "./alertas-cliente.ts";
import { textoVigiladoEn } from "./vigilados.ts";
import { ALERTAS_CELULAR, AVISO_PUSH, PRIVACIDAD } from "../config/reglas.ts";
import { CORREO_CONTACTO } from "../config/sitio.ts";

// --- estadoAlertas ---------------------------------------------------------------------

// Un Android con Chrome, recién llegado: punto de partida de cada caso.
const ANDROID: Entorno = { soportaPush: true, permiso: "default", esIOS: false, instalada: false, tieneSuscripcion: false };

test("Android sin decidir todavía: botón Activar", () => {
  assert.equal(estadoAlertas(ANDROID), "listo");
});

test("permiso dado y suscrito: activadas", () => {
  assert.equal(estadoAlertas({ ...ANDROID, permiso: "granted", tieneSuscripcion: true }), "activado");
});

test("permiso dado pero sin suscripción (se borró): se ofrece activar otra vez", () => {
  assert.equal(estadoAlertas({ ...ANDROID, permiso: "granted" }), "listo");
});

test("permiso negado: bloqueadas, aunque quedara una suscripción vieja", () => {
  assert.equal(estadoAlertas({ ...ANDROID, permiso: "denied" }), "bloqueado");
  assert.equal(estadoAlertas({ ...ANDROID, permiso: "denied", tieneSuscripcion: true }), "bloqueado");
});

test("navegador sin push: no soportado, y eso pesa más que el permiso", () => {
  assert.equal(estadoAlertas({ ...ANDROID, soportaPush: false, permiso: null }), "noSoportado");
  assert.equal(estadoAlertas({ ...ANDROID, soportaPush: false, permiso: "denied" }), "noSoportado");
});

test("iPhone en una pestaña de Safari: pasos para instalar, no 'no soportado'", () => {
  // En la pestaña, Safari ni siquiera tiene PushManager.
  assert.equal(estadoAlertas({ ...ANDROID, esIOS: true, soportaPush: false, permiso: null }), "iosSinInstalar");
});

test("iPhone con la página instalada: se comporta como Android", () => {
  const iphone = { ...ANDROID, esIOS: true, instalada: true };
  assert.equal(estadoAlertas(iphone), "listo");
  assert.equal(estadoAlertas({ ...iphone, permiso: "granted", tieneSuscripcion: true }), "activado");
  // iOS anterior a 16.4: instalada pero sin push.
  assert.equal(estadoAlertas({ ...iphone, soportaPush: false, permiso: null }), "noSoportado");
});

// --- esIOS -----------------------------------------------------------------------------

const UA = {
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  ipadComoMac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  android: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
};

test("esIOS reconoce iPhone y el iPad que se hace pasar por Mac", () => {
  assert.equal(esIOS(UA.iphone, 5), true);
  assert.equal(esIOS(UA.ipadComoMac, 5), true);
});

test("esIOS: una Mac de verdad (sin pantalla táctil) y Android no son iOS", () => {
  assert.equal(esIOS(UA.ipadComoMac, 0), false);
  assert.equal(esIOS(UA.android, 5), false);
});

// --- llaves ----------------------------------------------------------------------------

test("base64urlABytes decodifica base64url sin relleno, con - y _", () => {
  assert.deepEqual([...base64urlABytes("-_8")], [0xfb, 0xff]);
  assert.deepEqual([...base64urlABytes("AQID")], [1, 2, 3]);
  assert.deepEqual([...base64urlABytes("AQ")], [1]);
});

test("llavePublicaValida acepta una llave P-256 real", () => {
  const llave = createECDH("prime256v1").generateKeys().toString("base64url");
  assert.equal(llavePublicaValida(llave), true);
});

test("llavePublicaValida rechaza llaves ausentes, cortadas o mal copiadas", () => {
  const llave = createECDH("prime256v1").generateKeys().toString("base64url");
  assert.equal(llavePublicaValida(undefined), false);
  assert.equal(llavePublicaValida(""), false);
  assert.equal(llavePublicaValida(llave.slice(0, -4)), false); // cortada al copiar
  assert.equal(llavePublicaValida(` ${llave}`), false); // con espacio
  assert.equal(llavePublicaValida(`"${llave}"`), false); // con comillas
  assert.equal(llavePublicaValida(Buffer.from(llave, "base64url").toString("base64")), false); // base64 normal
  // 65 bytes pero sin el 0x04 inicial: no es un punto sin comprimir.
  assert.equal(llavePublicaValida(Buffer.alloc(65, 1).toString("base64url")), false);
});

// --- textos ----------------------------------------------------------------------------

// Todos los textos (incluidos los de listas) de un objeto de reglas.ts.
function textosDe(objeto: Record<string, unknown>): string[] {
  return Object.values(objeto).flatMap((valor) =>
    typeof valor === "string" ? [valor] : Array.isArray(valor) ? valor.filter((v) => typeof v === "string") : [],
  );
}

for (const [nombre, objeto] of Object.entries({ ALERTAS_CELULAR, PRIVACIDAD, AVISO_PUSH })) {
  test(`${nombre} no contiene ningún texto que vigila UptimeRobot`, () => {
    const textos = textosDe(objeto);
    assert.ok(textos.length > 0);
    for (const texto of textos) assert.equal(textoVigiladoEn(texto), null, texto);
  });
}

test("la página de privacidad cubre lo que Google Play pide", () => {
  const todo = textosDe(PRIVACIDAD).join(" ");
  // Qué se guarda, cómo se borra y a quién escribir.
  assert.ok(PRIVACIDAD.guardamos.length >= 1);
  assert.ok(PRIVACIDAD.baja.length >= 1);
  assert.match(todo, /desactivar/i);
  assert.match(CORREO_CONTACTO, /^[^\s@]+@[^\s@]+\.[^\s@]+$/);
});

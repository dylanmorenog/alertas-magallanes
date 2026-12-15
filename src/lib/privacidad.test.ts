// Textos de la página /privacidad (Google Play exige una política de privacidad para
// publicar la app), comparados con lo que el código guarda de verdad.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { textoVigiladoEn } from "./vigilados.ts";
import { SERVICIOS_PUSH } from "./suscripciones.ts";
import { CARPETA_MIGRACIONES } from "./postgres-de-prueba.ts";
import { PRIVACIDAD } from "../config/reglas.ts";
import { CORREO_CONTACTO } from "../config/sitio.ts";

// Todos los textos (incluidos los de listas) de un objeto de reglas.ts.
function textosDe(objeto: Record<string, unknown>): string[] {
  return Object.values(objeto).flatMap((valor) =>
    typeof valor === "string" ? [valor] : Array.isArray(valor) ? valor.filter((v) => typeof v === "string") : [],
  );
}

test("PRIVACIDAD no contiene ningún texto que vigila UptimeRobot", () => {
  const textos = textosDe(PRIVACIDAD);
  assert.ok(textos.length > 0);
  for (const texto of textos) assert.equal(textoVigiladoEn(texto), null, texto);
});

test("la página de privacidad cubre lo que Google Play pide", () => {
  const todo = textosDe(PRIVACIDAD).join(" ");
  // Qué se guarda, cómo se borra y a quién escribir.
  assert.ok(PRIVACIDAD.guardamos.length >= 1);
  assert.ok(PRIVACIDAD.baja.length >= 1);
  assert.match(todo, /desactivar/i);
  assert.match(CORREO_CONTACTO, /^[^\s@]+@[^\s@]+\.[^\s@]+$/);
});

test("el correo de contacto es el de la app", () => {
  assert.equal(CORREO_CONTACTO, "alertasmagallanes1@gmail.com");
});

test("textoVigiladoEn encuentra los textos vigilados, sin importar mayúsculas", () => {
  assert.equal(textoVigiladoEn("Hoy: SÍ, VIENE MAL TIEMPO en la costa"), "Sí, viene mal tiempo");
  assert.equal(textoVigiladoEn("Todo tranquilo"), null);
});

// Lo que de verdad se guarda: las columnas de la tabla `suscripciones` en las migraciones.
// Si alguien agrega una, esta prueba falla para que /privacidad se actualice también.
test("/privacidad describe cada columna que se guarda de una suscripción, y ninguna más", async () => {
  const sql = await readFile(join(CARPETA_MIGRACIONES, "001_suscripciones_y_estado_aviso.sql"), "utf8");
  const tabla = /CREATE TABLE suscripciones \(([\s\S]*?)\n\);/.exec(sql)?.[1] ?? "";
  const columnas = [...tabla.matchAll(/^\s+([a-z_0-9]+)\s/gm)].map((m) => m[1]);
  // id es un número interno (1, 2, 3...): no dice nada de nadie.
  const descritas: Record<string, RegExp | null> = {
    id: null,
    endpoint: /dirección de notificaciones/,
    p256dh: /llaves .*cifrar/,
    auth: /llaves .*cifrar/,
    creada_en: /fecha en que activaste/,
  };
  assert.deepEqual(columnas.sort(), Object.keys(descritas).sort());
  const guardamos = PRIVACIDAD.guardamos.join(" ");
  for (const [columna, patron] of Object.entries(descritas)) if (patron) assert.match(guardamos, patron, columna);
  assert.equal(PRIVACIDAD.guardamos.length, 3);
});

test("/privacidad nombra a la empresa de cada servicio de notificaciones que aceptamos", () => {
  const empresas: Record<string, string> = {
    "fcm.googleapis.com": "Google",
    "push.apple.com": "Apple",
    "push.services.mozilla.com": "Mozilla",
    "notify.windows.com": "Microsoft",
  };
  assert.deepEqual([...SERVICIOS_PUSH].sort(), Object.keys(empresas).sort());
  for (const empresa of Object.values(empresas)) assert.ok(PRIVACIDAD.guardamos[0]!.includes(empresa), empresa);
});

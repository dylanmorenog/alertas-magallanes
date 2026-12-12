// Textos de la página /privacidad (Google Play exige una política de privacidad para
// publicar la app). Las mismas pruebas que en la rama alertas-push, sin las de las alertas.

import { test } from "node:test";
import assert from "node:assert/strict";
import { textoVigiladoEn } from "./vigilados.ts";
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

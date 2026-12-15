// Sección "Fuentes y aviso" (la pidió Google Play por la política de afirmaciones engañosas).

import { test } from "node:test";
import assert from "node:assert/strict";
import { textoVigiladoEn } from "./vigilados.ts";
import { FUENTES_Y_AVISO } from "../config/reglas.ts";

test("ningún texto de «Fuentes y aviso» contiene los textos que vigila UptimeRobot", () => {
  const textos = [
    FUENTES_Y_AVISO.titulo,
    FUENTES_Y_AVISO.independiente,
    ...FUENTES_Y_AVISO.fuentes.flatMap((f) => [f.para, f.nombre]),
  ];
  for (const texto of textos) assert.equal(textoVigiladoEn(texto), null, texto);
});

test("dice que es independiente y nombra a cada institución", () => {
  assert.match(FUENTES_Y_AVISO.independiente, /^Alertas Magallanes es un proyecto independiente\./);
  for (const nombre of ["entidad de gobierno", "UNAM", "Servicio Meteorológico Nacional", "Protección Civil", "Capitanía de Puerto"]) {
    assert.ok(FUENTES_Y_AVISO.independiente.includes(nombre), nombre);
  }
  assert.match(FUENTES_Y_AVISO.independiente, /No sustituye sus avisos oficiales\.$/);
});

test("enlaza las tres fuentes oficiales, con https", () => {
  assert.deepEqual(
    FUENTES_Y_AVISO.fuentes.map((f) => f.url),
    [
      "https://open-meteo.com",
      "https://www.mareografico.unam.mx/estaciones/?estacion=37",
      "https://smn.conagua.gob.mx",
    ],
  );
});

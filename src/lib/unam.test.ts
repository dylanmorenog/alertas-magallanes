// Lectura de los CSV de la estación de la UNAM: con los archivos reales guardados en
// datos/unam/ y con casos pequeños escritos a mano para los bordes.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { COLUMNAS, leerCsv, leerHoraUtc, leerNumero, serie } from "./unam.ts";
import { MUELLE, RESPUESTA_GENERAL } from "../config/reglas.ts";

const DATOS = join(import.meta.dirname, "..", "..", "datos", "unam");
const leer = (dia: string, archivo: string) => readFileSync(join(DATOS, dia, `data-37_${archivo}.csv`), "utf8");

test("la hora del CSV se lee como UTC, sin importar la zona del servidor", () => {
  assert.equal(leerHoraUtc("2026-12-07 23:40:00")?.toISOString(), "2026-12-07T23:40:00.000Z");
  assert.equal(leerHoraUtc("2026-12-07 23:40")?.toISOString(), "2026-12-07T23:40:00.000Z");
  assert.equal(leerHoraUtc(" 2026-12-07T05:01:09 ")?.toISOString(), "2026-12-07T05:01:09.000Z");
});

test("una hora dañada o imposible da null", () => {
  for (const texto of ["", "ayer", "2026-12-07", "2026-02-31 10:00:00", "2026-12-07 23:40:00Z"]) {
    assert.equal(leerHoraUtc(texto), null, texto);
  }
});

test("celda vacía o que no es número → null; nunca 0", () => {
  assert.equal(leerNumero(""), null);
  assert.equal(leerNumero("   "), null);
  assert.equal(leerNumero(undefined), null);
  assert.equal(leerNumero("abc"), null);
  assert.equal(leerNumero("Infinity"), null);
  assert.equal(leerNumero("0.0000"), 0);
  assert.equal(leerNumero("-3.25"), -3.25);
  assert.equal(leerNumero(" 1015.9000 "), 1015.9);
});

test("celdas vacías, líneas en blanco, CRLF, BOM y filas dañadas no truenan", () => {
  const texto =
    "﻿Tiempo,A,B\r\n" +
    "2026-12-07 10:00:00,1.5,\r\n" + // B vacía
    "\r\n" + // línea en blanco
    "2026-12-07 10:10:00,,2\r\n" + // A vacía
    "esto no es una hora,9,9\r\n" + // se descarta
    "2026-12-07 10:20:00\r\n"; // le faltan las dos celdas
  const tabla = leerCsv(texto);
  assert.deepEqual(tabla.columnas, ["A", "B"]);
  assert.deepEqual(
    tabla.filas.map((f) => f.valores),
    [
      [1.5, null],
      [null, 2],
      [null, null],
    ],
  );
  assert.deepEqual(
    serie(tabla, "A").map((l) => [l.tiempo.toISOString(), l.valor]),
    [["2026-12-07T10:00:00.000Z", 1.5]],
  );
});

test("solo el encabezado → tabla sin filas", () => {
  assert.deepEqual(leerCsv("Tiempo,A\n"), { columnas: ["A"], filas: [] });
});

test("filas desordenadas quedan en orden de tiempo", () => {
  const tabla = leerCsv("Tiempo,A\n2026-12-07 10:10:00,2\n2026-12-07 10:00:00,1\n");
  assert.deepEqual(
    serie(tabla, "A").map((l) => l.valor),
    [1, 2],
  );
});

test("las columnas se buscan por nombre: el orden no importa", () => {
  const tabla = leerCsv("Tiempo,B,A\n2026-12-07 10:00:00,20,10\n");
  assert.equal(serie(tabla, "A")[0]?.valor, 10);
  assert.equal(serie(tabla, "B")[0]?.valor, 20);
});

test("un cambio de formato falla avisando, en vez de leer otra columna", () => {
  assert.throws(() => leerCsv(""), /vacío/);
  assert.throws(() => leerCsv("Fecha,A\n"), /«Tiempo»/);
  assert.throws(() => leerCsv("Tiempo,A\n", ["A", "B"]), /faltan columnas: B/);
  assert.throws(() => serie(leerCsv("Tiempo,A\n"), "B"), /«B»/);
});

// Los archivos reales: todas las columnas que usa la app existen y se leen sin errores.
const ARCHIVOS = [
  ["2026-12-07", "metros", 7560],
  ["2026-12-07", "metrosxsegundo", 755],
  ["2026-12-07", "grados", 755],
  ["2026-12-07", "hectopascales", 755],
  ["2026-12-09", "milimetros", 756],
] as const;

for (const [dia, archivo, filas] of ARCHIVOS) {
  test(`lee ${dia}/data-37_${archivo}.csv completo`, () => {
    const tabla = leerCsv(leer(dia, archivo), Object.values(COLUMNAS[archivo]));
    assert.equal(tabla.filas.length, filas);
    for (const columna of Object.values(COLUMNAS[archivo])) {
      assert.ok(serie(tabla, columna).length > 0, columna);
    }
  });
}

test("metros del 7 dic: las celdas vacías quedan en null (las últimas filas solo traen pronóstico)", () => {
  const tabla = leerCsv(leer("2026-12-07", "metros"));
  const ultima = tabla.filas.at(-1);
  assert.equal(ultima?.tiempo.toISOString(), "2026-12-08T02:18:00.000Z");
  assert.deepEqual(ultima?.valores, [3.301, null, null, null]);
  // El flotador termina 6 minutos antes que el archivo.
  assert.equal(serie(tabla, COLUMNAS.metros.flotador).at(-1)?.tiempo.toISOString(), "2026-12-08T02:12:00.000Z");
});

test("milimetros del 9 dic: la acumulada vacía (solo viene cada hora) no truena", () => {
  const tabla = leerCsv(leer("2026-12-09", "milimetros"));
  assert.deepEqual(tabla.columnas, ["Precipitacion", "Precipitacion acumulada"]);
  const acumulada = serie(tabla, "Precipitacion acumulada");
  assert.ok(acumulada.length > 0 && acumulada.length < tabla.filas.length);
});

// Contrato con UptimeRobot (ver monitores.test.ts y e2e/monitores.spec.ts): los monitores
// buscan estos textos en toda la página; si la sección de la UNAM los dijera, avisarían
// aunque el encabezado no lo diga.
test("los textos de la sección de la UNAM no contienen los textos vigilados por los monitores", () => {
  const vigilados = [RESPUESTA_GENERAL.rojo, RESPUESTA_GENERAL.rojoPosible, RESPUESTA_GENERAL.sinDatos];
  for (const texto of Object.values(MUELLE)) {
    for (const vigilado of vigilados) {
      assert.ok(!texto.toLowerCase().includes(vigilado.toLowerCase()), `«${texto}» contiene «${vigilado}»`);
    }
  }
});

// Cálculos de las mediciones de la UNAM. Los valores esperados con los CSV reales del
// 7 de diciembre se revisaron aparte, a mano (awk sobre los mismos archivos).

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { COLUMNAS, leerCsv, serie, type ArchivosUnam, type Lectura, type Tabla } from "./unam.ts";
import {
  cambioDesde,
  delDia,
  desviacionesMarCm,
  enLosUltimos,
  esReciente,
  filasDelMuelle,
  lecturaMasCercana,
  maximo,
  minimo,
  msAKmh,
  promedio,
  redondear,
  resumirMediciones,
  rumbo,
  SIN_MEDICIONES,
  type MedicionesMuelle,
} from "./mediciones.ts";
import { MUELLE, RESPUESTA_GENERAL } from "../config/reglas.ts";
import { hora12 } from "./tiempo.ts";

const DIA = join(import.meta.dirname, "..", "..", "datos", "unam", "2026-12-07");
const tabla = (archivo: keyof typeof COLUMNAS): Tabla =>
  leerCsv(readFileSync(join(DIA, `data-37_${archivo}.csv`), "utf8"), Object.values(COLUMNAS[archivo]));

const metros = tabla("metros");
const viento = tabla("metrosxsegundo");
const grados = tabla("grados");
const presion = tabla("hectopascales");

// Horas en que se descargaron los archivos (las de los archivos en ~/Downloads).
const DESCARGA_METROS = new Date("2026-12-08T02:23:00Z");
const DESCARGA_RESTO = new Date("2026-12-08T02:32:00Z");

const archivos = (descargaMetros: Date, descargaResto: Date): ArchivosUnam => ({
  metros: { tabla: metros, descargadoEn: descargaMetros },
  metrosxsegundo: { tabla: viento, descargadoEn: descargaResto },
  grados: { tabla: grados, descargadoEn: descargaResto },
  hectopascales: { tabla: presion, descargadoEn: descargaResto },
  milimetros: null, // no se guardó el de ese día: como si su descarga hubiera fallado
});

const lecturas = (...pares: [string, number][]): Lectura[] =>
  pares.map(([hora, valor]) => ({ tiempo: new Date(hora), valor }));

// --- Con los datos reales del 7 de diciembre ---

test("racha máxima del 7 dic: 17.4 m/s a las 23:40 UTC = 62.6 km/h", () => {
  const max = maximo(delDia(serie(viento, COLUMNAS.metrosxsegundo.racha), "2026-12-07"));
  assert.equal(max?.valor, 17.4);
  assert.equal(max?.tiempo.toISOString(), "2026-12-07T23:40:00.000Z");
  assert.equal(redondear(msAKmh(max!.valor)), 62.6);
});

test("presión en todo el archivo: mínima 1007.2 y máxima 1016.1", () => {
  const lecturasPresion = serie(presion, COLUMNAS.hectopascales.presion);
  assert.deepEqual(minimo(lecturasPresion), { tiempo: new Date("2026-12-06T21:40:00Z"), valor: 1007.2 });
  assert.deepEqual(maximo(lecturasPresion), { tiempo: new Date("2026-12-07T16:00:00Z"), valor: 1016.1 });
});

test("desviación del mar al final del archivo: −16.2 cm (30 lecturas del flotador)", () => {
  const desviaciones = desviacionesMarCm(metros);
  const ultimo = desviaciones.at(-1)!;
  assert.equal(ultimo.tiempo.toISOString(), "2026-12-08T02:12:00.000Z");
  const ventana = enLosUltimos(desviaciones, 30, ultimo.tiempo);
  assert.equal(ventana.length, 30);
  assert.equal(redondear(promedio(ventana)!), -16.2);
});

test("resumen con los archivos del 7 dic, recién descargados", () => {
  assert.deepEqual(resumirMediciones(archivos(DESCARGA_METROS, DESCARGA_RESTO)), {
    rachaMaxKmh: 62.6, // la de las 23:40 entra en las 3 horas hasta las 02:20
    direccionViento: "noroeste", // 327.7° a las 02:20
    cambioPresionHpa: 6.1, // 1015.9 (02:20 del 8) − 1009.8 (02:20 del 7)
    lluviaHoyMm: null, // sin archivo de lluvia
    desviacionMarCm: -16.2,
    ultimoDato: new Date("2026-12-08T02:12:00Z"), // el más viejo: el flotador
  });
});

test("un dato de más de 1 hora no se muestra; el resto sí", () => {
  // El flotador terminó a las 02:12: a las 03:12 todavía cuenta, a las 03:13 ya no.
  const justo = resumirMediciones(archivos(new Date("2026-12-08T03:12:00Z"), DESCARGA_RESTO));
  assert.equal(justo.desviacionMarCm, -16.2);

  const tarde = resumirMediciones(archivos(new Date("2026-12-08T03:13:00Z"), DESCARGA_RESTO));
  assert.equal(tarde.desviacionMarCm, null);
  assert.equal(tarde.rachaMaxKmh, 62.6);
  // Sin el mar, el dato más viejo que se muestra es el de las 02:20.
  assert.deepEqual(tarde.ultimoDato, new Date("2026-12-08T02:20:00Z"));
});

test("todo viejo → nada que mostrar (Sin datos recientes de la estación)", () => {
  const viejo = new Date("2026-12-09T22:00:00Z");
  assert.deepEqual(resumirMediciones(archivos(viejo, viejo)), {
    rachaMaxKmh: null,
    direccionViento: null,
    cambioPresionHpa: null,
    lluviaHoyMm: null,
    desviacionMarCm: null,
    ultimoDato: null,
  });
});

test("sin ningún archivo, el resumen no truena", () => {
  const ninguno = { metros: null, metrosxsegundo: null, grados: null, hectopascales: null, milimetros: null };
  assert.equal(resumirMediciones(ninguno).ultimoDato, null);
});

// --- Casos pequeños ---

test("lluvia de hoy: suma desde la medianoche de México, no de UTC", () => {
  // 05:50 UTC del 9 todavía es el 8 en México (UTC-6): no cuenta para el 9.
  const tablaLluvia = leerCsv(
    "Tiempo,Precipitacion,Precipitacion acumulada\n" +
      "2026-12-09 05:50:00,5.0000,\n" +
      "2026-12-09 06:00:00,0.2000,5.0000\n" +
      "2026-12-09 06:10:00,,\n" + // sin dato: no suma ni rompe
      "2026-12-09 06:20:00,0.1000,\n",
  );
  const descargadoEn = new Date("2026-12-09T06:25:00Z");
  const resumen = resumirMediciones({
    metros: null,
    metrosxsegundo: null,
    grados: null,
    hectopascales: null,
    milimetros: { tabla: tablaLluvia, descargadoEn },
  });
  assert.equal(resumen.lluviaHoyMm, 0.3);
  assert.deepEqual(resumen.ultimoDato, new Date("2026-12-09T06:20:00Z"));
});

test("lluvia de hoy recién pasada la medianoche, sin lecturas de hoy → null, no 0", () => {
  const tablaLluvia = leerCsv("Tiempo,Precipitacion\n2026-12-09 05:50:00,0.0000\n");
  const resumen = resumirMediciones({
    metros: null,
    metrosxsegundo: null,
    grados: null,
    hectopascales: null,
    milimetros: { tabla: tablaLluvia, descargadoEn: new Date("2026-12-09T06:05:00Z") },
  });
  assert.equal(resumen.lluviaHoyMm, null);
});

test("rumbos: 8 sectores de 45°; en el límite gana el siguiente en sentido del reloj", () => {
  const casos: [number, string][] = [
    [0, "norte"],
    [22.4, "norte"],
    [22.5, "noreste"],
    [90, "este"],
    [180, "sur"],
    [270, "oeste"],
    [327.7, "noroeste"],
    [337.4, "noroeste"],
    [337.5, "norte"],
    [359.9, "norte"],
    [360, "norte"],
    [-10, "norte"],
    [725, "norte"],
  ];
  for (const [g, esperado] of casos) assert.equal(rumbo(g), esperado, `${g}°`);
});

test("ventana de minutos: incluye el final y excluye el inicio", () => {
  const serie3 = lecturas(["2026-12-08T01:00:00Z", 1], ["2026-12-08T01:10:00Z", 2], ["2026-12-08T01:30:00Z", 3]);
  assert.deepEqual(
    enLosUltimos(serie3, 30, new Date("2026-12-08T01:30:00Z")).map((l) => l.valor),
    [2, 3],
  );
});

test("lectura más cercana: dentro de la tolerancia o null", () => {
  const serie2 = lecturas(["2026-12-07T02:10:00Z", 1], ["2026-12-07T02:30:00Z", 2]);
  // A la misma distancia (10 min) de las dos: gana la más reciente.
  assert.equal(lecturaMasCercana(serie2, new Date("2026-12-07T02:20:00Z"), 15)?.valor, 2);
  assert.equal(lecturaMasCercana(serie2, new Date("2026-12-07T02:12:00Z"), 15)?.valor, 1);
  assert.equal(lecturaMasCercana(serie2, new Date("2026-12-07T03:00:00Z"), 15), null);
});

test("cambio de presión sin lectura de hace 24 h → null", () => {
  const corta = lecturas(["2026-12-08T00:00:00Z", 1010], ["2026-12-08T02:00:00Z", 1012]);
  assert.equal(cambioDesde(corta, 24), null);
  assert.equal(cambioDesde(corta, 2), 2);
  assert.equal(cambioDesde([], 24), null);
});

test("una lectura del futuro (reloj adelantado) cuenta como reciente", () => {
  const lectura = { tiempo: new Date("2026-12-08T02:30:00Z"), valor: 1 };
  assert.equal(esReciente(lectura, new Date("2026-12-08T02:20:00Z"), 60), true);
  assert.equal(esReciente(lectura, new Date("2026-12-08T03:30:00Z"), 60), true);
  assert.equal(esReciente(lectura, new Date("2026-12-08T03:31:00Z"), 60), false);
});

test("series vacías no truenan", () => {
  assert.equal(maximo([]), null);
  assert.equal(minimo([]), null);
  assert.equal(promedio([]), null);
});

test("redondeo a un decimal", () => {
  assert.equal(redondear(62.64), 62.6);
  assert.equal(redondear(-16.23), -16.2);
  assert.equal(redondear(0.1 + 0.2), 0.3);
  assert.equal(redondear(1.05), 1.1);
});

// --- Textos para la página ---

const DEL_7_DIC: MedicionesMuelle = {
  rachaMaxKmh: 62.6,
  direccionViento: "noroeste",
  cambioPresionHpa: 6.1,
  lluviaHoyMm: 0,
  desviacionMarCm: -16.2,
  ultimoDato: new Date("2026-12-08T02:12:00Z"),
};

test("filas de la sección con los valores del 7 dic", () => {
  assert.deepEqual(filasDelMuelle(DEL_7_DIC), [
    { etiqueta: "Viento", valor: "del noroeste" },
    { etiqueta: "Racha más fuerte (últimas 3 h)", valor: "62.6 km/h" },
    { etiqueta: "Presión (cambio en 24 h)", valor: "subió 6.1 hPa" },
    { etiqueta: "Lluvia de hoy", valor: "0 mm" },
    { etiqueta: "Nivel del mar", valor: "16 cm más bajo que la marea pronosticada" },
  ]);
});

test("presión que baja, mar más alto y valores en cero", () => {
  const valores = (m: Partial<MedicionesMuelle>) => filasDelMuelle({ ...DEL_7_DIC, ...m }).map((f) => f.valor);
  assert.equal(valores({ cambioPresionHpa: -2.35 })[2], "bajó 2.4 hPa");
  assert.equal(valores({ cambioPresionHpa: 0 })[2], "sin cambio");
  assert.equal(valores({ desviacionMarCm: 12.6 })[4], "13 cm más alto que la marea pronosticada");
  // −0.4 cm se redondea a 0: no se dice "0 cm más bajo".
  assert.equal(valores({ desviacionMarCm: -0.4 })[4], "igual a la marea pronosticada");
});

test("lo que falta dice «sin dato», sin quitar la fila", () => {
  const filas = filasDelMuelle(SIN_MEDICIONES);
  assert.equal(filas.length, 5);
  for (const fila of filas) assert.equal(fila.valor, MUELLE.sinDato);
});

// Contrato con UptimeRobot (ver monitores.test.ts y e2e/monitores.spec.ts): los monitores
// buscan sus textos en TODA la página; si la sección de la UNAM los dijera, avisarían
// aunque el encabezado no lo diga. Se revisa todo lo que la sección puede mostrar.
test("la sección de la UNAM no contiene los textos vigilados por los monitores", () => {
  const vigilados = [RESPUESTA_GENERAL.rojo, RESPUESTA_GENERAL.rojoPosible, RESPUESTA_GENERAL.sinDatos];
  const muestras: Partial<MedicionesMuelle>[] = [{}, { cambioPresionHpa: -3, desviacionMarCm: 20 }, { cambioPresionHpa: 0, desviacionMarCm: 0 }];
  const textos = [
    MUELLE.titulo,
    MUELLE.medidoA("8:12 p.m."),
    MUELLE.sinDatosRecientes,
    MUELLE.soloInforma,
    `${MUELLE.credito.prefijo} ${MUELLE.credito.nombre}`,
    ...[...muestras.map((m) => ({ ...DEL_7_DIC, ...m })), SIN_MEDICIONES].flatMap((m) =>
      filasDelMuelle(m).flatMap((f) => [f.etiqueta, f.valor]),
    ),
  ];
  for (const texto of textos) {
    for (const vigilado of vigilados) {
      assert.ok(!texto.toLowerCase().includes(vigilado.toLowerCase()), `«${texto}» contiene «${vigilado}»`);
    }
  }
});

test("«Medido a las…» con la hora de México y un solo punto al final", () => {
  // 02:12 UTC del 8 = 8:12 p.m. del 7 en México.
  assert.equal(MUELLE.medidoA(hora12(DEL_7_DIC.ultimoDato!)), "Medido a las 8:12 p.m.");
  assert.equal(MUELLE.medidoA(hora12(new Date("2026-12-10T18:20:00Z"))), "Medido a las 12:20 p.m.");
});

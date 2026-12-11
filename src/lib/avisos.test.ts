// Cuándo se manda una notificación: solo al PASAR a rojo confiable, nunca cada 15 minutos,
// y con un antirrebote de 6 horas.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  contenidoAviso,
  decidirAviso,
  ESTADO_INICIAL,
  situacionDe,
  type EstadoAviso,
  type Situacion,
} from "./avisos.ts";
import { NOMBRES_ESCENARIOS, pronosticoDeEjemplo, type Escenario } from "./ejemplos.ts";
import { evaluarPronostico, respuestaGeneral } from "./resumen.ts";
import { AVISO_PUSH, HORAS_ANTIRREBOTE } from "../config/reglas.ts";
import { textoVigiladoEn } from "./vigilados.ts";

const hoy = "2026-12-10";
const respuestaDe = (escenario: Escenario) => respuestaGeneral(evaluarPronostico(pronosticoDeEjemplo(escenario, hoy), hoy), hoy);

// Simula corridas del cron: cada elemento es [hora UTC, situación]. Devuelve las horas en
// que se avisó, para leer cada prueba como una historia.
function simular(corridas: [string, Situacion][], inicial: EstadoAviso = ESTADO_INICIAL): string[] {
  let estado = inicial;
  const avisos: string[] = [];
  for (const [hora, situacion] of corridas) {
    const decision = decidirAviso(estado, situacion, new Date(`2026-12-10T${hora}:00Z`));
    if (decision.avisar) avisos.push(hora);
    estado = decision.estado;
  }
  return avisos;
}

// --- De la respuesta de la página a la situación ---

test("solo «Sí, viene mal tiempo» cuenta como rojo; «Posible mal tiempo» no avisa", () => {
  const esperado: Record<Escenario, Situacion> = {
    verde: "otro",
    amarillo: "otro",
    rojo: "rojo",
    posible: "otro",
    incompleto: "otro",
    sindatos: "sinDatos",
  };
  for (const escenario of NOMBRES_ESCENARIOS) {
    assert.equal(situacionDe(respuestaDe(escenario)), esperado[escenario], escenario);
  }
});

// --- Transiciones, una por una ---

test("pasar a rojo avisa y guarda la hora del aviso", () => {
  const ahora = new Date("2026-12-10T12:00:00Z");
  assert.deepEqual(decidirAviso(ESTADO_INICIAL, "rojo", ahora), {
    avisar: true,
    estado: { enRojo: true, salioDeRojoEn: null, ultimoAvisoEn: ahora },
    motivo: "pasó a rojo: avisar",
  });
});

test("seguir en rojo no avisa y no cambia nada", () => {
  const enRojo: EstadoAviso = { enRojo: true, salioDeRojoEn: null, ultimoAvisoEn: new Date("2026-12-10T12:00:00Z") };
  const decision = decidirAviso(enRojo, "rojo", new Date("2026-12-10T12:15:00Z"));
  assert.equal(decision.avisar, false);
  assert.deepEqual(decision.estado, enRojo);
});

test("salir de rojo no avisa y anota cuándo salió", () => {
  const enRojo: EstadoAviso = { enRojo: true, salioDeRojoEn: null, ultimoAvisoEn: new Date("2026-12-10T12:00:00Z") };
  const ahora = new Date("2026-12-10T15:00:00Z");
  const decision = decidirAviso(enRojo, "otro", ahora);
  assert.equal(decision.avisar, false);
  assert.deepEqual(decision.estado, { ...enRojo, enRojo: false, salioDeRojoEn: ahora });
});

test("sin rojo antes ni ahora: no avisa y no cambia nada", () => {
  const decision = decidirAviso(ESTADO_INICIAL, "otro", new Date("2026-12-10T12:00:00Z"));
  assert.equal(decision.avisar, false);
  assert.deepEqual(decision.estado, ESTADO_INICIAL);
});

test("sin datos no cambia nada, esté o no en rojo", () => {
  const enRojo: EstadoAviso = { enRojo: true, salioDeRojoEn: null, ultimoAvisoEn: new Date("2026-12-10T12:00:00Z") };
  for (const estado of [ESTADO_INICIAL, enRojo]) {
    const decision = decidirAviso(estado, "sinDatos", new Date("2026-12-10T13:00:00Z"));
    assert.equal(decision.avisar, false);
    assert.deepEqual(decision.estado, estado);
  }
});

// --- Historias completas (corridas cada 15 minutos) ---

test("un día entero en rojo: un solo aviso, no 96", () => {
  const corridas: [string, Situacion][] = [];
  for (let minutos = 0; minutos < 24 * 60; minutos += 15) {
    const hora = `${String(Math.floor(minutos / 60)).padStart(2, "0")}:${String(minutos % 60).padStart(2, "0")}`;
    corridas.push([hora, "rojo"]);
  }
  assert.equal(corridas.length, 96);
  assert.deepEqual(simular(corridas), ["00:00"]);
});

test("verde → rojo: avisa en la corrida en que cambia", () => {
  assert.deepEqual(
    simular([
      ["08:00", "otro"],
      ["08:15", "otro"],
      ["08:30", "rojo"],
      ["08:45", "rojo"],
    ]),
    ["08:30"],
  );
});

test("«Posible mal tiempo» que se vuelve confiable: avisa cuando pasa a «Sí, viene mal tiempo»", () => {
  // El escenario "posible" es rojo solo en los días 4 y 5: cuenta como "otro".
  const posible = situacionDe(respuestaDe("posible"));
  assert.deepEqual(
    simular([
      ["06:00", posible],
      ["06:15", posible],
      ["06:30", "rojo"],
    ]),
    ["06:30"],
  );
});

test("rojo que baja a amarillo y vuelve en 2 horas: no se repite el aviso", () => {
  assert.deepEqual(
    simular([
      ["08:00", "rojo"],
      ["10:00", "otro"],
      ["12:00", "rojo"],
    ]),
    ["08:00"],
  );
});

test(`rojo que se va y vuelve ${HORAS_ANTIRREBOTE} h después o más: sí avisa otra vez`, () => {
  // Salió a las 10:00; a las 15:59 todavía no se cumplen 6 h, a las 16:00 sí.
  assert.deepEqual(simular([["08:00", "rojo"], ["10:00", "otro"], ["15:59", "rojo"]]), ["08:00"]);
  assert.deepEqual(simular([["08:00", "rojo"], ["10:00", "otro"], ["16:00", "rojo"]]), ["08:00", "16:00"]);
});

test("el antirrebote cuenta desde la ÚLTIMA salida de rojo, no desde el aviso", () => {
  // Avisó a las 01:00. Rebota a las 05:00 (sin aviso) y sale otra vez a las 06:00:
  // a las 11:00 solo van 5 h desde esa salida, así que tampoco avisa.
  assert.deepEqual(
    simular([
      ["01:00", "rojo"],
      ["03:00", "otro"],
      ["05:00", "rojo"],
      ["06:00", "otro"],
      ["11:00", "rojo"],
      ["12:00", "otro"],
      ["18:00", "rojo"],
    ]),
    ["01:00", "18:00"],
  );
});

test("Open-Meteo falla en medio de una alerta: no se repite el aviso al volver", () => {
  assert.deepEqual(
    simular([
      ["08:00", "rojo"],
      ["08:15", "sinDatos"],
      ["08:30", "sinDatos"],
      ["08:45", "rojo"],
    ]),
    ["08:00"],
  );
});

test("Open-Meteo falla justo cuando empieza el rojo: avisa en cuanto vuelven los datos", () => {
  assert.deepEqual(
    simular([
      ["08:00", "otro"],
      ["08:15", "sinDatos"],
      ["08:30", "rojo"],
    ]),
    ["08:30"],
  );
});

test("la primera corrida, con el rojo ya puesto, avisa (nunca se había avisado)", () => {
  assert.deepEqual(simular([["12:00", "rojo"]]), ["12:00"]);
});

test("un estado guardado de días atrás no bloquea un rojo nuevo", () => {
  const deAyer: EstadoAviso = {
    enRojo: false,
    salioDeRojoEn: new Date("2026-12-09T09:00:00Z"),
    ultimoAvisoEn: new Date("2026-12-09T02:00:00Z"),
  };
  assert.deepEqual(simular([["08:00", "rojo"]], deAyer), ["08:00"]);
});

// --- Lo que dice la notificación ---

test("la notificación: título fijo y el mismo motivo que la página", () => {
  const respuesta = respuestaDe("rojo");
  const contenido = contenidoAviso(respuesta);
  assert.equal(contenido.titulo, "Alerta roja en Magallanes");
  assert.equal(contenido.cuerpo, `${respuesta.detalle} Toca para ver qué hacer.`);
  assert.match(contenido.cuerpo, /^[^.]+\. Toca para ver qué hacer\.$/); // un solo punto entre las dos frases
  assert.equal(contenido.url, "/");
});

test("los textos de la notificación no contienen los textos vigilados por UptimeRobot", () => {
  const textos = [
    AVISO_PUSH.titulo,
    AVISO_PUSH.tocaParaVer,
    ...NOMBRES_ESCENARIOS.flatMap((e) => Object.values(contenidoAviso(respuestaDe(e)))),
  ];
  for (const texto of textos) assert.equal(textoVigiladoEn(texto), null, `«${texto}»`);
});

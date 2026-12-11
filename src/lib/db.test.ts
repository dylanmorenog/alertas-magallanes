// Acceso a la base de datos, con una conexión falsa que anota cada consulta. No prueba el
// SQL contra un Postgres real (eso necesita una base): prueba el orden de la transacción,
// que los datos viajen como parámetros y la conversión de filas.

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  borrarSuscripcion,
  borrarSuscripciones,
  conEstadoAviso,
  estadoDesdeFila,
  guardarSuscripcion,
  listarSuscripciones,
  type ConexionApartada,
} from "./db.ts";
import { ESTADO_INICIAL, type EstadoAviso } from "./avisos.ts";

type Consulta = { texto: string; valores?: unknown[] };

// Conexión falsa: anota las consultas y responde con `filas` según el inicio del SQL.
function conexionFalsa(respuestas: Record<string, Record<string, unknown>[]> = {}) {
  const consultas: Consulta[] = [];
  let liberada = 0;
  const conexion: ConexionApartada = {
    async query(texto, valores) {
      consultas.push({ texto, valores });
      const clave = Object.keys(respuestas).find((inicio) => texto.trim().startsWith(inicio));
      return { rows: clave ? respuestas[clave]! : [] };
    },
    release() {
      liberada++;
    },
  };
  return {
    conexion,
    pool: { connect: async () => conexion },
    consultas,
    // Solo la palabra inicial de cada consulta: BEGIN, SELECT, INSERT...
    pasos: () => consultas.map((c) => c.texto.trim().split(/\s+/)[0]),
    liberada: () => liberada,
  };
}

const SUSCRIPCION = {
  endpoint: "https://fcm.googleapis.com/fcm/send/abc'; DROP TABLE suscripciones; --",
  p256dh: "BNcRdreALRFX",
  auth: "tBHItJI5svbpez7KI4CCXg",
};

// --- Suscripciones ---

test("guardar una suscripción: los datos van como parámetros, nunca dentro del SQL", async () => {
  const db = conexionFalsa();
  await guardarSuscripcion(db.conexion, SUSCRIPCION);
  const [consulta] = db.consultas;
  assert.deepEqual(consulta?.valores, [SUSCRIPCION.endpoint, SUSCRIPCION.p256dh, SUSCRIPCION.auth]);
  assert.ok(!consulta?.texto.includes("DROP TABLE"));
  assert.match(consulta!.texto, /ON CONFLICT \(endpoint\) DO UPDATE/); // mismo navegador: no se duplica
});

test("dar de baja dice si existía", async () => {
  assert.equal(await borrarSuscripcion(conexionFalsa({ DELETE: [{ id: 1 }] }).conexion, "x"), true);
  assert.equal(await borrarSuscripcion(conexionFalsa().conexion, "x"), false);
});

test("borrar varias vencidas en una consulta; sin ninguna, no consulta", async () => {
  const db = conexionFalsa({ DELETE: [{ id: 1 }, { id: 2 }] });
  assert.equal(await borrarSuscripciones(db.conexion, ["a", "b"]), 2);
  assert.deepEqual(db.consultas[0]?.valores, [["a", "b"]]);

  const vacia = conexionFalsa();
  assert.equal(await borrarSuscripciones(vacia.conexion, []), 0);
  assert.equal(vacia.consultas.length, 0);
});

test("listar devuelve endpoint y llaves como texto", async () => {
  const db = conexionFalsa({ SELECT: [{ endpoint: "https://e/1", p256dh: "p", auth: "a" }] });
  assert.deepEqual(await listarSuscripciones(db.conexion), [{ endpoint: "https://e/1", p256dh: "p", auth: "a" }]);
});

// --- Estado de los avisos ---

test("fila de la base → estado: fechas como Date, NULL como null", () => {
  const avisado = new Date("2026-12-10T12:00:00Z");
  assert.deepEqual(estadoDesdeFila({ en_rojo: true, salio_de_rojo_en: null, ultimo_aviso_en: avisado }), {
    enRojo: true,
    salioDeRojoEn: null,
    ultimoAvisoEn: avisado,
  });
  assert.deepEqual(estadoDesdeFila(undefined), ESTADO_INICIAL); // sin fila: estado inicial
});

test("conEstadoAviso: BEGIN → SELECT … FOR UPDATE → decidir → guardar → COMMIT, y libera la conexión", async () => {
  const db = conexionFalsa({ SELECT: [{ en_rojo: false, salio_de_rojo_en: null, ultimo_aviso_en: null }] });
  const nuevo: EstadoAviso = { enRojo: true, salioDeRojoEn: null, ultimoAvisoEn: new Date("2026-12-10T12:00:00Z") };
  let recibido: EstadoAviso | undefined;

  const resultado = await conEstadoAviso(db.pool, async (estado) => {
    recibido = estado;
    return { estado: nuevo, resultado: "avisé" };
  });

  assert.equal(resultado, "avisé");
  assert.deepEqual(recibido, ESTADO_INICIAL);
  assert.deepEqual(db.pasos(), ["BEGIN", "SELECT", "INSERT", "COMMIT"]);
  assert.match(db.consultas[1]!.texto, /FOR UPDATE/);
  assert.deepEqual(db.consultas[2]?.valores, [true, null, nuevo.ultimoAvisoEn]);
  assert.equal(db.liberada(), 1);
});

test("conEstadoAviso: si decidir falla, ROLLBACK (no se guarda nada), el error sale y la conexión se libera", async () => {
  const db = conexionFalsa();
  await assert.rejects(
    conEstadoAviso(db.pool, async () => {
      throw new Error("falló el envío");
    }),
    /falló el envío/,
  );
  assert.deepEqual(db.pasos(), ["BEGIN", "SELECT", "ROLLBACK"]);
  assert.equal(db.liberada(), 1);
});

test("conEstadoAviso: si hasta el ROLLBACK falla, sale el error original", async () => {
  const db = conexionFalsa();
  const query = db.conexion.query;
  db.conexion.query = async (texto, valores) => {
    if (texto === "ROLLBACK") throw new Error("conexión perdida");
    return query(texto, valores);
  };
  await assert.rejects(
    conEstadoAviso(db.pool, async () => {
      throw new Error("falló el envío");
    }),
    /falló el envío/,
  );
  assert.equal(db.liberada(), 1);
});

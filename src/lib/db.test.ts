// Acceso a la base de datos, contra PostgreSQL de verdad (PGlite, en memoria) con las
// migraciones del repositorio aplicadas. Dos pruebas al final usan una conexión falsa para
// lo que una base real no puede simular: el orden exacto de la transacción y una conexión
// que se cae a la mitad.

import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import {
  borrarSuscripcion,
  borrarSuscripciones,
  conEstadoAviso,
  describirError,
  estadoDesdeFila,
  guardarSuscripcion,
  listarSuscripciones,
  type ConexionApartada,
  type Consultor,
} from "./db.ts";
import { decidirAviso, ESTADO_INICIAL, type EstadoAviso, type Situacion } from "./avisos.ts";
import { postgresMigrado, type PostgresDePrueba } from "./postgres-de-prueba.ts";

let pg: PostgresDePrueba;
let db: Consultor;

before(async () => {
  pg = await postgresMigrado();
  db = pg.conexion;
});
after(() => pg.cerrar());

// Cada prueba empieza sin suscripciones y con el estado inicial.
beforeEach(async () => {
  await db.query("TRUNCATE suscripciones");
  await db.query("UPDATE estado_aviso SET en_rojo = false, salio_de_rojo_en = NULL, ultimo_aviso_en = NULL");
});

const suscripcion = (n: number) => ({
  endpoint: `https://fcm.googleapis.com/fcm/send/celular-${n}`,
  p256dh: `BNcRdreALRFX-${n}`,
  auth: `tBHItJI5svbpez7K-${n}`,
});

const leerEstado = async () => estadoDesdeFila((await db.query("SELECT * FROM estado_aviso")).rows[0]);

// --- Suscripciones ---

test("guardar y listar suscripciones, en el orden en que llegaron", async () => {
  await guardarSuscripcion(db, suscripcion(1));
  await guardarSuscripcion(db, suscripcion(2));
  assert.deepEqual(await listarSuscripciones(db), [suscripcion(1), suscripcion(2)]);
});

test("el mismo navegador otra vez: actualiza sus llaves, no se duplica y conserva su fecha de alta", async () => {
  await guardarSuscripcion(db, suscripcion(1));
  const [antes] = (await db.query("SELECT creada_en FROM suscripciones")).rows;
  await guardarSuscripcion(db, { ...suscripcion(1), p256dh: "llave-nueva", auth: "auth-nueva" });

  assert.deepEqual(await listarSuscripciones(db), [{ ...suscripcion(1), p256dh: "llave-nueva", auth: "auth-nueva" }]);
  const [despues] = (await db.query("SELECT creada_en FROM suscripciones")).rows;
  assert.deepEqual(despues?.creada_en, antes?.creada_en);
});

test("un endpoint con SQL adentro se guarda como texto y no ejecuta nada", async () => {
  const malicioso = { ...suscripcion(1), endpoint: "https://x/'); DROP TABLE suscripciones; --" };
  await guardarSuscripcion(db, malicioso);
  assert.deepEqual(await listarSuscripciones(db), [malicioso]); // la tabla sigue ahí, con el texto tal cual
});

test("la base rechaza datos más largos de lo permitido", async () => {
  await assert.rejects(guardarSuscripcion(db, { ...suscripcion(1), endpoint: `https://x/${"a".repeat(2048)}` }), /check/i);
  await assert.rejects(guardarSuscripcion(db, { ...suscripcion(1), auth: "a".repeat(65) }), /check/i);
  assert.deepEqual(await listarSuscripciones(db), []);
});

test("dar de baja: dice si existía, y dar de baja dos veces no es error", async () => {
  await guardarSuscripcion(db, suscripcion(1));
  assert.equal(await borrarSuscripcion(db, suscripcion(1).endpoint), true);
  assert.equal(await borrarSuscripcion(db, suscripcion(1).endpoint), false);
  assert.deepEqual(await listarSuscripciones(db), []);
});

test("borrar varias vencidas de una vez; las demás se quedan", async () => {
  for (const n of [1, 2, 3]) await guardarSuscripcion(db, suscripcion(n));
  const vencidas = [suscripcion(1).endpoint, suscripcion(3).endpoint, "https://no-existe"];
  assert.equal(await borrarSuscripciones(db, vencidas), 2);
  assert.deepEqual(await listarSuscripciones(db), [suscripcion(2)]);
  assert.equal(await borrarSuscripciones(db, []), 0);
});

// --- Estado de los avisos ---

test("recién migrada, la base tiene el estado inicial (nunca se ha avisado)", async () => {
  assert.deepEqual(await leerEstado(), ESTADO_INICIAL);
});

test("solo puede haber una fila de estado", async () => {
  await assert.rejects(db.query("INSERT INTO estado_aviso (id) VALUES (2)"), /check/i);
  await assert.rejects(db.query("INSERT INTO estado_aviso (id) VALUES (1)"), /duplicate key|llave duplicada/i);
});

test("conEstadoAviso guarda el estado nuevo, con sus fechas, y devuelve el resultado", async () => {
  const nuevo: EstadoAviso = {
    enRojo: false,
    salioDeRojoEn: new Date("2026-12-10T15:00:00Z"),
    ultimoAvisoEn: new Date("2026-12-10T12:00:00Z"),
  };
  const resultado = await conEstadoAviso(pg.pool, async (estado) => {
    assert.deepEqual(estado, ESTADO_INICIAL);
    return { estado: nuevo, resultado: 7 };
  });
  assert.equal(resultado, 7);
  assert.deepEqual(await leerEstado(), nuevo);
});

test("conEstadoAviso: si decidir falla a la mitad, no queda nada guardado (ni lo que escribió)", async () => {
  await assert.rejects(
    conEstadoAviso(pg.pool, async (_, conexion) => {
      await guardarSuscripcion(conexion, suscripcion(9)); // escribe dentro de la transacción...
      throw new Error("falló el envío"); // ...y falla
    }),
    /falló el envío/,
  );
  assert.deepEqual(await leerEstado(), ESTADO_INICIAL);
  assert.deepEqual(await listarSuscripciones(db), []); // el ROLLBACK también deshizo la suscripción
});

test("pasos 1 y 2 juntos: corridas del cron con el estado guardado en la base", async () => {
  // Como el cron: cada corrida lee el estado de la base, decide y guarda.
  const corridas: [string, Situacion][] = [
    ["08:00", "otro"],
    ["08:15", "rojo"],
    ["08:30", "rojo"],
    ["10:00", "otro"],
    ["11:00", "rojo"], // volvió en 1 h: antirrebote
    ["12:00", "sinDatos"],
    ["20:00", "otro"],
    ["23:00", "rojo"], // salió a las 20:00 y volvió a las 23:00: solo 3 h, antirrebote
  ];
  const avisos: string[] = [];
  for (const [hora, situacion] of corridas) {
    const avisar = await conEstadoAviso(pg.pool, async (estado) => {
      const decision = decidirAviso(estado, situacion, new Date(`2026-12-10T${hora}:00Z`));
      return { estado: decision.estado, resultado: decision.avisar };
    });
    if (avisar) avisos.push(hora);
  }
  assert.deepEqual(avisos, ["08:15"]);
  assert.deepEqual(await leerEstado(), {
    enRojo: true,
    salioDeRojoEn: new Date("2026-12-10T20:00:00Z"),
    ultimoAvisoEn: new Date("2026-12-10T08:15:00Z"),
  });
});

// --- Con conexión falsa: lo que una base real no puede simular ---

function conexionFalsa(fallaRollback = false) {
  const pasos: string[] = [];
  let liberada = 0;
  const conexion: ConexionApartada = {
    async query(texto) {
      const paso = texto.trim().split(/\s+/)[0]!;
      if (fallaRollback && paso === "ROLLBACK") throw new Error("conexión perdida");
      pasos.push(texto.includes("FOR UPDATE") ? "SELECT … FOR UPDATE" : paso);
      return { rows: [] };
    },
    release() {
      liberada++;
    },
  };
  return { pool: { connect: async () => conexion }, pasos, liberada: () => liberada };
}

test("el orden exacto: BEGIN → SELECT … FOR UPDATE → guardar → COMMIT, y libera la conexión", async () => {
  const falsa = conexionFalsa();
  await conEstadoAviso(falsa.pool, async (estado) => ({ estado, resultado: null }));
  assert.deepEqual(falsa.pasos, ["BEGIN", "SELECT … FOR UPDATE", "INSERT", "COMMIT"]);
  assert.equal(falsa.liberada(), 1);
});

test("si hasta el ROLLBACK falla (conexión caída), sale el error original y la conexión se libera", async () => {
  const falsa = conexionFalsa(true);
  await assert.rejects(
    conEstadoAviso(falsa.pool, async () => {
      throw new Error("falló el envío");
    }),
    /falló el envío/,
  );
  assert.equal(falsa.liberada(), 1);
});

test("un error de conexión con el mensaje vacío se describe con su código", () => {
  assert.equal(describirError(new Error("algo falló")), "algo falló");
  assert.equal(describirError(Object.assign(new AggregateError([]), { code: "ECONNREFUSED" })), "ECONNREFUSED");
});

// Migraciones: orden y nombres (funciones puras) y su aplicación contra PostgreSQL de
// verdad (PGlite), cada prueba en una base nueva y vacía.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { aplicarMigraciones, ordenarMigraciones } from "./migraciones.ts";
import { CARPETA_MIGRACIONES, postgresDePrueba, type PostgresDePrueba } from "./postgres-de-prueba.ts";

const delRepositorio = async () => readdir(CARPETA_MIGRACIONES);
const leerDelRepositorio = (nombre: string) => readFile(join(CARPETA_MIGRACIONES, nombre), "utf8");

// Abre una base vacía, corre la prueba y la cierra aunque la prueba falle.
async function conBaseVacia(prueba: (pg: PostgresDePrueba) => Promise<void>) {
  const pg = await postgresDePrueba();
  try {
    await prueba(pg);
  } finally {
    await pg.cerrar();
  }
}

const tablas = async (pg: PostgresDePrueba) =>
  (
    await pg.conexion.query(
      "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name",
    )
  ).rows.map((fila) => fila.table_name);

const anotadas = async (pg: PostgresDePrueba) =>
  (await pg.conexion.query("SELECT nombre FROM migraciones ORDER BY nombre")).rows.map((fila) => fila.nombre);

const candadosTomados = async (pg: PostgresDePrueba) =>
  (await pg.conexion.query("SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory'")).rows[0]?.n;

// --- Nombres y orden (sin base) ---

test("las migraciones del repositorio tienen nombres válidos y empiezan en 001", async () => {
  const ordenadas = ordenarMigraciones(await delRepositorio());
  assert.ok(ordenadas.length >= 1);
  assert.match(ordenadas[0]!, /^001_/);
});

test("se ordenan por número; lo que no es .sql se ignora", () => {
  assert.deepEqual(ordenarMigraciones(["010_c.sql", "002_b.sql", "LEEME.md", "001_a.sql"]), [
    "001_a.sql",
    "002_b.sql",
    "010_c.sql",
  ]);
});

test("un nombre fuera de formato o un número repetido fallan antes de aplicar nada", () => {
  assert.throws(() => ordenarMigraciones(["1_a.sql"]), /inválidos/);
  assert.throws(() => ordenarMigraciones(["001_Con Espacios.sql"]), /inválidos/);
  assert.throws(() => ordenarMigraciones(["001_a.sql", "001_b.sql"]), /número 001/);
});

// --- Contra Postgres ---

test("las migraciones del repositorio crean las tablas en una base vacía", () =>
  conBaseVacia(async (pg) => {
    const aplicadas = await aplicarMigraciones(pg.pool, await delRepositorio(), leerDelRepositorio);
    assert.deepEqual(aplicadas, ["001_suscripciones_y_estado_aviso.sql"]);
    assert.deepEqual(await tablas(pg), ["estado_aviso", "migraciones", "suscripciones"]);
    assert.deepEqual(await anotadas(pg), aplicadas);
    assert.equal(await candadosTomados(pg), 0); // soltó el candado
  }));

test("correrlas otra vez no hace nada (así pueden correr en cada despliegue)", () =>
  conBaseVacia(async (pg) => {
    await aplicarMigraciones(pg.pool, await delRepositorio(), leerDelRepositorio);
    await pg.conexion.query("INSERT INTO suscripciones (endpoint, p256dh, auth) VALUES ('https://e', 'p', 'a')");

    assert.deepEqual(await aplicarMigraciones(pg.pool, await delRepositorio(), leerDelRepositorio), []);
    // Los datos siguen ahí y la fila de estado no se duplicó.
    const { rows } = await pg.conexion.query(
      "SELECT (SELECT count(*) FROM suscripciones)::int AS s, (SELECT count(*) FROM estado_aviso)::int AS e",
    );
    assert.deepEqual(rows[0], { s: 1, e: 1 });
  }));

test("una migración con error se deshace entera, no se anota y las siguientes no se intentan", () =>
  conBaseVacia(async (pg) => {
    const archivos: Record<string, string> = {
      "001_a.sql": "CREATE TABLE a (x int);",
      // La primera sentencia está bien; la segunda tiene un error de sintaxis.
      "002_b.sql": "CREATE TABLE b (x int); SELEC mal_escrito;",
      "003_c.sql": "CREATE TABLE c (x int);",
    };
    const leer = async (nombre: string) => archivos[nombre]!;

    await assert.rejects(aplicarMigraciones(pg.pool, Object.keys(archivos), leer), /Falló la migración 002_b\.sql/);
    // En Postgres hasta CREATE TABLE es parte de la transacción: la tabla b no quedó a medias.
    assert.deepEqual(await tablas(pg), ["a", "migraciones"]);
    assert.deepEqual(await anotadas(pg), ["001_a.sql"]);
    assert.equal(await candadosTomados(pg), 0); // soltó el candado aunque falló

    // Corregida, la siguiente corrida aplica solo lo que faltaba.
    archivos["002_b.sql"] = "CREATE TABLE b (x int);";
    assert.deepEqual(await aplicarMigraciones(pg.pool, Object.keys(archivos), leer), ["002_b.sql", "003_c.sql"]);
    assert.deepEqual(await tablas(pg), ["a", "b", "c", "migraciones"]);
  }));

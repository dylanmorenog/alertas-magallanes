// Migraciones: orden, validación de nombres y que cada una se aplique una sola vez y
// completa (o nada). Con una conexión falsa; el SQL de cada archivo no se ejecuta aquí.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { aplicarMigraciones, ordenarMigraciones } from "./migraciones.ts";
import type { ConexionApartada } from "./db.ts";

const CARPETA = join(import.meta.dirname, "..", "..", "db", "migraciones");

function conexionFalsa(aplicadas: string[], fallaCon?: string) {
  const pasos: string[] = [];
  let liberada = 0;
  const conexion: ConexionApartada = {
    async query(texto, valores) {
      const sql = texto.trim();
      if (fallaCon && sql === fallaCon) throw new Error("error de sintaxis");
      if (sql.startsWith("SELECT pg_advisory")) pasos.push(sql.includes("unlock") ? "unlock" : "lock");
      else if (sql.startsWith("CREATE TABLE IF NOT EXISTS migraciones")) pasos.push("tabla");
      else if (sql === "SELECT nombre FROM migraciones") {
        pasos.push("leer");
        return { rows: aplicadas.map((nombre) => ({ nombre })) };
      } else if (sql.startsWith("INSERT INTO migraciones")) pasos.push(`anotar ${valores?.[0]}`);
      else pasos.push(sql);
      return { rows: [] };
    },
    release() {
      liberada++;
    },
  };
  return { pool: { connect: async () => conexion }, pasos, liberada: () => liberada };
}

const leer = async (nombre: string) => `-- sql de ${nombre}`;

test("las migraciones del repositorio tienen nombres válidos y empiezan en 001", () => {
  const ordenadas = ordenarMigraciones(readdirSync(CARPETA));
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

test("aplica solo las pendientes, en orden, cada una en su transacción con su registro", async () => {
  const db = conexionFalsa(["001_a.sql"]);
  const nuevas = await aplicarMigraciones(db.pool, ["002_b.sql", "001_a.sql", "003_c.sql"], leer);
  assert.deepEqual(nuevas, ["002_b.sql", "003_c.sql"]);
  assert.deepEqual(db.pasos, [
    "lock",
    "tabla",
    "leer",
    "BEGIN",
    "-- sql de 002_b.sql",
    "anotar 002_b.sql",
    "COMMIT",
    "BEGIN",
    "-- sql de 003_c.sql",
    "anotar 003_c.sql",
    "COMMIT",
    "unlock",
  ]);
  assert.equal(db.liberada(), 1);
});

test("con todo aplicado no hace nada (se puede correr en cada despliegue)", async () => {
  const db = conexionFalsa(["001_a.sql"]);
  assert.deepEqual(await aplicarMigraciones(db.pool, ["001_a.sql"], leer), []);
  assert.ok(!db.pasos.includes("BEGIN"));
});

test("si una migración falla: ROLLBACK, no se anota, se detiene y suelta el candado", async () => {
  const db = conexionFalsa([], "-- sql de 002_b.sql");
  await assert.rejects(
    aplicarMigraciones(db.pool, ["001_a.sql", "002_b.sql", "003_c.sql"], leer),
    /Falló la migración 002_b\.sql: error de sintaxis/,
  );
  // 001 queda aplicada; 002 se deshace sin anotarse; 003 ni se intenta.
  assert.deepEqual(db.pasos, [
    "lock",
    "tabla",
    "leer",
    "BEGIN",
    "-- sql de 001_a.sql",
    "anotar 001_a.sql",
    "COMMIT",
    "BEGIN",
    "ROLLBACK",
    "unlock",
  ]);
  assert.equal(db.liberada(), 1);
});

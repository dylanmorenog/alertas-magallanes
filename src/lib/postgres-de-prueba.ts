// Postgres de verdad para las pruebas, sin instalar nada: PGlite es PostgreSQL compilado a
// WebAssembly que corre dentro del proceso de Node, en memoria. Cada base empieza vacía y
// desaparece al cerrarla. Solo para pruebas (es devDependency): la app usa `pg`.

import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import type { Apartador, ConexionApartada } from "./db.ts";
import { aplicarMigraciones } from "./migraciones.ts";

export const CARPETA_MIGRACIONES = join(import.meta.dirname, "..", "..", "db", "migraciones");

export type PostgresDePrueba = { conexion: ConexionApartada; pool: Apartador; cerrar(): Promise<void> };

// Adapta PGlite a la misma interfaz que pg. Hay una diferencia que imitar: sin parámetros,
// pg usa el protocolo "simple", que acepta varias sentencias juntas (una migración entera);
// PGlite separa eso en exec(). Con parámetros, los dos ejecutan una sola sentencia.
export async function postgresDePrueba(): Promise<PostgresDePrueba> {
  const pglite = new PGlite();
  await pglite.waitReady;
  const conexion: ConexionApartada = {
    async query(texto, valores) {
      if (valores === undefined || valores.length === 0) {
        const resultados = await pglite.exec(texto);
        return { rows: (resultados.at(-1)?.rows ?? []) as Record<string, unknown>[] };
      }
      const { rows } = await pglite.query<Record<string, unknown>>(texto, valores);
      return { rows };
    },
    // PGlite tiene una sola conexión: "apartarla" y "devolverla" no hace nada.
    release() {},
  };
  return { conexion, pool: { connect: async () => conexion }, cerrar: () => pglite.close() };
}

// Una base con todas las migraciones del repositorio aplicadas, como la de producción.
export async function postgresMigrado(): Promise<PostgresDePrueba> {
  const db = await postgresDePrueba();
  await aplicarMigraciones(db.pool, await readdir(CARPETA_MIGRACIONES), (nombre) =>
    readFile(join(CARPETA_MIGRACIONES, nombre), "utf8"),
  );
  return db;
}

// Migraciones de la base de datos: archivos `db/migraciones/NNN_descripcion.sql` que se
// aplican en orden, una sola vez cada uno. La tabla `migraciones` anota las aplicadas.
//
// Corre antes de cada despliegue del servicio web (preDeploy en .railway/railway.ts): si
// una migración falla, Railway no publica la versión nueva y deja la anterior funcionando.

import type { Apartador } from "./db.ts";

const NOMBRE = /^(\d{3})_[a-z0-9_]+\.sql$/;

// Un número cualquiera que identifica "estamos migrando" para pg_advisory_lock: si dos
// procesos migraran a la vez, el segundo espera al primero.
const CANDADO_MIGRACIONES = 7_271_011;

export type Migracion = { nombre: string; sql: string };

// Ordena y valida los archivos de la carpeta. Falla si un nombre no sigue el formato o si
// dos usan el mismo número: el orden de aplicación tiene que ser inequívoco.
export function ordenarMigraciones(nombres: string[]): string[] {
  const sql = nombres.filter((n) => n.endsWith(".sql"));
  const malos = sql.filter((n) => !NOMBRE.test(n));
  if (malos.length > 0) {
    throw new Error(`Nombres de migración inválidos (deben ser NNN_descripcion.sql): ${malos.join(", ")}`);
  }
  const ordenados = [...sql].sort();
  const numeros = ordenados.map((n) => n.slice(0, 3));
  const repetido = numeros.find((n, i) => numeros.indexOf(n) !== i);
  if (repetido) throw new Error(`Dos migraciones usan el número ${repetido}.`);
  return ordenados;
}

// Aplica las que falten, cada una en su propia transacción junto con su registro: o se
// aplica completa y queda anotada, o no pasa nada. Devuelve los nombres aplicados.
export async function aplicarMigraciones(
  pool: Apartador,
  nombres: string[],
  leer: (nombre: string) => Promise<string>,
): Promise<string[]> {
  const conexion = await pool.connect();
  try {
    await conexion.query("SELECT pg_advisory_lock($1)", [CANDADO_MIGRACIONES]);
    await conexion.query(
      `CREATE TABLE IF NOT EXISTS migraciones (
         nombre      text PRIMARY KEY,
         aplicada_en timestamptz NOT NULL DEFAULT now()
       )`,
    );
    const { rows } = await conexion.query("SELECT nombre FROM migraciones");
    const aplicadas = new Set(rows.map((fila) => String(fila.nombre)));

    const nuevas: string[] = [];
    for (const nombre of ordenarMigraciones(nombres)) {
      if (aplicadas.has(nombre)) continue;
      const sql = await leer(nombre);
      try {
        await conexion.query("BEGIN");
        await conexion.query(sql);
        await conexion.query("INSERT INTO migraciones (nombre) VALUES ($1)", [nombre]);
        await conexion.query("COMMIT");
      } catch (error) {
        await conexion.query("ROLLBACK").catch(() => {});
        throw new Error(`Falló la migración ${nombre}: ${error instanceof Error ? error.message : error}`, {
          cause: error,
        });
      }
      nuevas.push(nombre);
    }
    return nuevas;
  } finally {
    await conexion.query("SELECT pg_advisory_unlock($1)", [CANDADO_MIGRACIONES]).catch(() => {});
    conexion.release();
  }
}

// Aplica las migraciones pendientes de db/migraciones/ a la base de DATABASE_URL.
// Uso: npm run db:migrar
//
// En Railway corre solo, antes de cada despliegue del servicio web (preDeploy). Si falla,
// termina con código 1 y Railway no publica la versión nueva.

import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { cerrarPool, obtenerPool } from "../src/lib/db.ts";
import { aplicarMigraciones } from "../src/lib/migraciones.ts";

const CARPETA = join(import.meta.dirname, "..", "db", "migraciones");

try {
  const nuevas = await aplicarMigraciones(obtenerPool(), await readdir(CARPETA), (nombre) =>
    readFile(join(CARPETA, nombre), "utf8"),
  );
  console.log(nuevas.length === 0 ? "Migraciones: nada pendiente." : `Migraciones aplicadas: ${nuevas.join(", ")}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await cerrarPool();
}

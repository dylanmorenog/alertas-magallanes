// Acceso a PostgreSQL: suscripciones push y estado de los avisos.
//
// La página principal NO usa la base de datos: si la base falla, el pronóstico se sigue
// mostrando. Solo la usan las rutas de suscripción y el cron de avisos.
//
// Cada función recibe la conexión (`Consultor`) como parámetro en lugar de crearla. Así
// las pruebas pueden pasarle una conexión falsa, y el cron puede usar la misma en una
// transacción. Las consultas siempre van con parámetros ($1, $2...), nunca armadas con
// texto: así un endpoint malicioso no puede inyectar SQL.

import pg from "pg";
import { ESTADO_INICIAL, type EstadoAviso } from "./avisos.ts";

// Lo mínimo que se necesita de una conexión. pg.Pool y pg.PoolClient lo cumplen.
export type Consultor = {
  query(texto: string, valores?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
};
// Una conexión apartada del pool para una transacción; hay que devolverla al terminar.
export type ConexionApartada = Consultor & { release(): void };
export type Apartador = { connect(): Promise<ConexionApartada> };

// --- Conexión ---

// Un solo pool por proceso. En desarrollo, Next recarga los módulos al editar: guardarlo
// en globalThis evita abrir un pool nuevo (y conexiones nuevas) en cada recarga.
const global = globalThis as typeof globalThis & { poolAlertas?: pg.Pool };

// Se crea la primera vez que se usa, no al importar el módulo: así importar este archivo
// (en pruebas o en el build) no exige la variable de entorno.
export function obtenerPool(): pg.Pool {
  if (!global.poolAlertas) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error("Falta la variable de entorno DATABASE_URL (la conexión a PostgreSQL).");
    }
    // Pocas conexiones: el plan de Railway es chico y el tráfico a la base es poco.
    global.poolAlertas = new pg.Pool({ connectionString, max: 5, connectionTimeoutMillis: 10_000 });
  }
  return global.poolAlertas;
}

// Para los scripts: sin esto, Node se queda esperando a las conexiones abiertas.
export async function cerrarPool(): Promise<void> {
  await global.poolAlertas?.end();
  global.poolAlertas = undefined;
}

// Para el registro de los scripts. Si la base no contesta, Node puede dar un error con el
// mensaje vacío y solo un código (ECONNREFUSED): sin esto, el registro saldría en blanco.
export function describirError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  return error.message || (error as NodeJS.ErrnoException).code || error.name;
}

// --- Suscripciones ---

export type Suscripcion = { endpoint: string; p256dh: string; auth: string };

// Si el mismo navegador se suscribe otra vez (mismo endpoint), se actualizan sus llaves en
// lugar de duplicarlo. No se toca `creada_en`: sigue siendo la fecha de alta original.
export async function guardarSuscripcion(db: Consultor, s: Suscripcion): Promise<void> {
  await db.query(
    `INSERT INTO suscripciones (endpoint, p256dh, auth) VALUES ($1, $2, $3)
     ON CONFLICT (endpoint) DO UPDATE SET p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth`,
    [s.endpoint, s.p256dh, s.auth],
  );
}

// Devuelve si existía. Dar de baja algo que no existe no es un error.
export async function borrarSuscripcion(db: Consultor, endpoint: string): Promise<boolean> {
  const { rows } = await db.query("DELETE FROM suscripciones WHERE endpoint = $1 RETURNING id", [endpoint]);
  return rows.length > 0;
}

// Para el cron: las que el servicio de notificaciones reporta como vencidas (404 o 410).
export async function borrarSuscripciones(db: Consultor, endpoints: string[]): Promise<number> {
  if (endpoints.length === 0) return 0;
  const { rows } = await db.query("DELETE FROM suscripciones WHERE endpoint = ANY($1::text[]) RETURNING id", [
    endpoints,
  ]);
  return rows.length;
}

export async function listarSuscripciones(db: Consultor): Promise<Suscripcion[]> {
  const { rows } = await db.query("SELECT endpoint, p256dh, auth FROM suscripciones ORDER BY id");
  return rows.map((fila) => ({
    endpoint: String(fila.endpoint),
    p256dh: String(fila.p256dh),
    auth: String(fila.auth),
  }));
}

// Cuántas hay, sin leer ninguna: para el registro de cada corrida del cron.
export async function contarSuscripciones(db: Consultor): Promise<number> {
  const { rows } = await db.query("SELECT count(*)::int AS total FROM suscripciones");
  return Number(rows[0]?.total ?? 0);
}

// Para el modo de prueba: una sola, por su número.
export async function buscarSuscripcion(db: Consultor, id: string): Promise<Suscripcion | null> {
  const { rows } = await db.query("SELECT endpoint, p256dh, auth FROM suscripciones WHERE id = $1", [id]);
  const fila = rows[0];
  if (fila === undefined) return null;
  return { endpoint: String(fila.endpoint), p256dh: String(fila.p256dh), auth: String(fila.auth) };
}

// Para reconocer la propia en el registro del cron: el número, cuándo se activó y de qué
// servicio es. No incluye el endpoint: quien lo tiene puede identificar esa suscripción.
export type ResumenSuscripcion = { id: string; servicio: string; creadaEn: Date };

export async function ultimasSuscripciones(
  db: Consultor,
  limite: number,
): Promise<{ total: number; ultimas: ResumenSuscripcion[] }> {
  const { rows } = await db.query(
    "SELECT id, endpoint, creada_en, count(*) OVER () AS total FROM suscripciones ORDER BY id DESC LIMIT $1",
    [limite],
  );
  return {
    total: Number(rows[0]?.total ?? 0),
    ultimas: rows.map((fila) => ({
      id: String(fila.id),
      servicio: new URL(String(fila.endpoint)).hostname,
      creadaEn: fila.creada_en as Date,
    })),
  };
}

// --- Estado de los avisos ---

// pg devuelve `timestamptz` como Date y `NULL` como null. Si la fila no existe (no debería:
// la crea la migración), se parte del estado inicial.
export function estadoDesdeFila(fila: Record<string, unknown> | undefined): EstadoAviso {
  if (fila === undefined) return ESTADO_INICIAL;
  const fecha = (valor: unknown) => (valor instanceof Date ? valor : null);
  return {
    enRojo: fila.en_rojo === true,
    salioDeRojoEn: fecha(fila.salio_de_rojo_en),
    ultimoAvisoEn: fecha(fila.ultimo_aviso_en),
  };
}

// Solo lo lee, sin bloquear ni cambiar nada: para el modo en pausa.
export async function leerEstadoAviso(db: Consultor): Promise<EstadoAviso> {
  const { rows } = await db.query("SELECT en_rojo, salio_de_rojo_en, ultimo_aviso_en FROM estado_aviso WHERE id = 1");
  return estadoDesdeFila(rows[0]);
}

// Lee el estado, deja que `decidir` haga su trabajo (incluido mandar los avisos) y guarda
// el estado que devuelva, todo en una transacción. `FOR UPDATE` bloquea la fila: si dos
// corridas del cron se enciman, la segunda espera a que la primera termine y lee el estado
// ya actualizado, así que no se puede avisar dos veces. Si `decidir` falla, no se guarda
// nada (ROLLBACK) y la próxima corrida lo vuelve a intentar.
export async function conEstadoAviso<T>(
  pool: Apartador,
  decidir: (estado: EstadoAviso, db: Consultor) => Promise<{ estado: EstadoAviso; resultado: T }>,
): Promise<T> {
  const conexion = await pool.connect();
  try {
    await conexion.query("BEGIN");
    const { rows } = await conexion.query(
      "SELECT en_rojo, salio_de_rojo_en, ultimo_aviso_en FROM estado_aviso WHERE id = 1 FOR UPDATE",
    );
    const { estado, resultado } = await decidir(estadoDesdeFila(rows[0]), conexion);
    await conexion.query(
      `INSERT INTO estado_aviso (id, en_rojo, salio_de_rojo_en, ultimo_aviso_en, actualizado_en)
       VALUES (1, $1, $2, $3, now())
       ON CONFLICT (id) DO UPDATE SET en_rojo = $1, salio_de_rojo_en = $2, ultimo_aviso_en = $3, actualizado_en = now()`,
      [estado.enRojo, estado.salioDeRojoEn, estado.ultimoAvisoEn],
    );
    await conexion.query("COMMIT");
    return resultado;
  } catch (error) {
    // Si la conexión se cayó, el ROLLBACK también falla; se ignora para que llegue el
    // error original, que es el que explica qué pasó (Postgres descarta la transacción).
    await conexion.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    conexion.release();
  }
}

// Estación mareográfica 37 de la UNAM (muelle de Sánchez Magallanes): lectura de sus CSV.
// Fuente: Servicio Mareográfico Nacional, https://www.mareografico.unam.mx/
//
// Formato, visto en los archivos descargados el 7 y el 9 de diciembre de 2026:
//
//   Tiempo,Pronostico,Nivel del mar (radar promedio),Nivel del mar (flotador),...
//   2026-12-07 23:40:00,3.188,3.3870,3.1910,
//
// - La hora está en UTC aunque el archivo no lo dice: se lee como UTC a propósito.
// - Una celda vacía es "sin dato" (null), nunca cero.
// - Cada archivo trae unos 5 días; las filas vienen de la más vieja a la más nueva.
//
// Parser propio y no una librería: el formato es simple (sin comillas ni comas dentro de
// las celdas) y así el proyecto no suma dependencias.

import { SEGUNDOS_CACHE } from "./open-meteo.ts";
import { URLS_UNAM } from "../config/reglas.ts";

const TIEMPO_MAXIMO_MS = 10_000;

export type Fila = { tiempo: Date; valores: (number | null)[] };
// `columnas` no incluye "Tiempo": `valores[i]` corresponde a `columnas[i]`.
export type Tabla = { columnas: string[]; filas: Fila[] };
// Una lectura con dato (sin nulls), lista para calcular.
export type Lectura = { tiempo: Date; valor: number };

// Columnas que usa la app, por archivo. Se buscan por nombre y no por posición: si la UNAM
// agrega o reordena columnas, seguimos leyendo la correcta; si quita una, falla avisando.
export const COLUMNAS = {
  metros: { pronostico: "Pronostico", flotador: "Nivel del mar (flotador)" },
  metrosxsegundo: { racha: "Velocidad de rafaga" },
  grados: { direccionVectorial: "Direccion viento media vectorial" },
  hectopascales: { presion: "Relacion aire presion" },
  milimetros: { lluvia: "Precipitacion" },
} as const;

const HORA = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/;

// "2026-12-07 23:40:00" → el instante 23:40 UTC. No usamos new Date(texto): sin zona
// horaria lo interpretaría en la hora del servidor, y cada máquina daría otro resultado.
export function leerHoraUtc(texto: string): Date | null {
  const partes = HORA.exec(texto.trim());
  if (!partes) return null;
  // Los segundos son opcionales: si faltan, el grupo llega undefined y cuenta como 0.
  const [anio, mes, dia, hora, minuto, segundo] = partes.slice(1).map((p) => Number(p ?? 0));
  const instante = new Date(Date.UTC(anio, mes - 1, dia, hora, minuto, segundo));
  // Date.UTC acepta fechas imposibles ("02-31" pasa a marzo): si cambió el día, no existe.
  if (instante.getUTCMonth() !== mes - 1 || instante.getUTCDate() !== dia) return null;
  return instante;
}

// Celda → número, o null si está vacía o no es un número. Ojo: Number("") y Number(" ")
// dan 0, así que la celda vacía se revisa antes de convertir.
export function leerNumero(celda: string | undefined): number | null {
  const texto = celda?.trim() ?? "";
  if (texto === "") return null;
  const numero = Number(texto);
  return Number.isFinite(numero) ? numero : null;
}

// Lee un CSV de la estación. Lanza un error si está vacío, si la primera columna no es
// "Tiempo" o si falta alguna de las columnas `requeridas`: es un cambio de formato y
// conviene enterarse, en vez de mostrar números de otra columna. Una fila con la hora
// dañada se descarta sin tumbar el archivo completo.
export function leerCsv(texto: string, requeridas: readonly string[] = []): Tabla {
  const lineas = texto.split(/\r?\n/).filter((linea) => linea.trim() !== "");
  const [encabezado, ...resto] = lineas;
  if (encabezado === undefined) throw new Error("El CSV de la UNAM está vacío.");

  // Quita la marca BOM (U+FEFF) que algunos programas ponen al inicio del archivo.
  const [primera, ...columnas] = encabezado.replace(/^﻿/, "").split(",").map((c) => c.trim());
  if (primera !== "Tiempo") {
    throw new Error(`El CSV de la UNAM debía empezar con la columna «Tiempo» y empieza con «${primera}».`);
  }
  const faltan = requeridas.filter((columna) => !columnas.includes(columna));
  if (faltan.length > 0) throw new Error(`Al CSV de la UNAM le faltan columnas: ${faltan.join(", ")}.`);

  const filas: Fila[] = [];
  for (const linea of resto) {
    const [hora = "", ...celdas] = linea.split(",");
    const tiempo = leerHoraUtc(hora);
    if (tiempo === null) continue;
    filas.push({ tiempo, valores: columnas.map((_, i) => leerNumero(celdas[i])) });
  }
  // Vienen en orden, pero los cálculos dependen de eso: se garantiza aquí y no se supone.
  filas.sort((a, b) => a.tiempo.getTime() - b.tiempo.getTime());
  return { columnas, filas };
}

// Las lecturas con dato de una columna, en orden de tiempo.
export function serie(tabla: Tabla, columna: string): Lectura[] {
  const i = tabla.columnas.indexOf(columna);
  if (i === -1) throw new Error(`El CSV de la UNAM no tiene la columna «${columna}».`);
  return tabla.filas.flatMap((fila) => {
    const valor = fila.valores[i];
    return valor === null || valor === undefined ? [] : [{ tiempo: fila.tiempo, valor }];
  });
}

// --- Descarga ---

// Un CSV ya leído y la hora en que se descargó. null: no se pudo descargar o leer.
export type ArchivoUnam = { tabla: Tabla; descargadoEn: Date };
export type ArchivosUnam = Record<keyof typeof URLS_UNAM, ArchivoUnam | null>;

// Descarga y lee un CSV. Si algo falla (red, tiempo agotado, respuesta distinta de 200 o
// formato cambiado), devuelve null y lo deja en el registro del servidor: ese dato no se
// muestra y todo lo demás sigue. Por eso el Promise.all de abajo nunca falla completo.
//
// Usa la misma caché de Next que Open-Meteo (SEGUNDOS_CACHE): la UNAM se consulta como
// mucho una vez cada 25 minutos por archivo. Next solo guarda respuestas 200 y de menos de
// 2 MB; el archivo más grande (metros) pesa ~320 KB.
async function descargarCsv(url: string, columnas: readonly string[]): Promise<ArchivoUnam | null> {
  try {
    const res = await fetch(url, {
      signal: AbortSignal.timeout(TIEMPO_MAXIMO_MS),
      next: { revalidate: SEGUNDOS_CACHE },
    });
    if (!res.ok) throw new Error(`respondió ${res.status}`);
    const tabla = leerCsv(await res.text(), columnas);
    // La hora de la respuesta (encabezado `Date`), no la de ahora: si vino de la caché de
    // Next, el archivo es de entonces, y con esa hora se decide si un dato es reciente.
    const fecha = new Date(res.headers.get("date") ?? "");
    return { tabla, descargadoEn: Number.isNaN(fecha.getTime()) ? new Date() : fecha };
  } catch (error) {
    console.error(`UNAM: no se pudo leer ${url}: ${error instanceof Error ? error.message : error}`);
    return null;
  }
}

// Los 5 archivos en paralelo. Cada uno exige las columnas que usa la app, así que lo que
// llega aquí ya trae todas las columnas que mediciones.ts va a pedir.
export async function obtenerArchivosUnam(): Promise<ArchivosUnam> {
  const [metros, metrosxsegundo, grados, hectopascales, milimetros] = await Promise.all([
    descargarCsv(URLS_UNAM.metros, Object.values(COLUMNAS.metros)),
    descargarCsv(URLS_UNAM.metrosxsegundo, Object.values(COLUMNAS.metrosxsegundo)),
    descargarCsv(URLS_UNAM.grados, Object.values(COLUMNAS.grados)),
    descargarCsv(URLS_UNAM.hectopascales, Object.values(COLUMNAS.hectopascales)),
    descargarCsv(URLS_UNAM.milimetros, Object.values(COLUMNAS.milimetros)),
  ]);
  return { metros, metrosxsegundo, grados, hectopascales, milimetros };
}

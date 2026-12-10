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

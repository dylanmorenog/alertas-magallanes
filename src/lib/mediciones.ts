// Cálculos sobre las mediciones de la estación de la UNAM. Todo es puro: recibe las tablas ya
// leídas y la hora de descarga, nunca consulta la red ni el reloj. Así las pruebas usan los
// CSV guardados y dan siempre el mismo resultado.
//
// Estas mediciones solo informan: nada de aquí lo usan el semáforo ni el mensaje de Facebook.

import { fechaEnMexico } from "./tiempo.ts";
import { COLUMNAS, serie, type ArchivoUnam, type ArchivosUnam, type Lectura, type Tabla } from "./unam.ts";
import {
  HORAS_CAMBIO_PRESION,
  HORAS_RACHA_MAX,
  MINUTOS_PROMEDIO_MAR,
  MINUTOS_SIN_DATOS_RECIENTES,
  MUELLE,
} from "../config/reglas.ts";

const MS_POR_MINUTO = 60_000;
const KMH_POR_MS = 3.6;
const CM_POR_M = 100;
// Para la presión de "hace 24 horas" se acepta la lectura más cercana si está a 15 minutos
// o menos (la estación mide cada 10). Más lejos ya no sería la de hace 24 horas.
const MINUTOS_TOLERANCIA_PRESION = 15;

// Redondeo para mostrar. El "+ Number.EPSILON" evita que 1.005 quede en 1.00 por cómo se
// guardan los decimales en binario.
export function redondear(valor: number, decimales = 1): number {
  const factor = 10 ** decimales;
  return Math.round((valor + Number.EPSILON) * factor) / factor;
}

export function msAKmh(metrosPorSegundo: number): number {
  return metrosPorSegundo * KMH_POR_MS;
}

// --- Ventanas de tiempo (las series vienen ordenadas de leerCsv) ---

export function ultima(lecturas: Lectura[]): Lectura | null {
  return lecturas.at(-1) ?? null;
}

// Lecturas de los `minutos` que terminan en `hasta`, incluido `hasta`: con 30 minutos y
// lecturas cada minuto son 30 lecturas, no 31.
export function enLosUltimos(lecturas: Lectura[], minutos: number, hasta: Date): Lectura[] {
  const desde = hasta.getTime() - minutos * MS_POR_MINUTO;
  return lecturas.filter((l) => l.tiempo.getTime() > desde && l.tiempo.getTime() <= hasta.getTime());
}

// Lecturas de un día de calendario en hora de México ("AAAA-MM-DD").
export function delDia(lecturas: Lectura[], fecha: string): Lectura[] {
  return lecturas.filter((l) => fechaEnMexico(l.tiempo) === fecha);
}

// --- Resúmenes de una serie ---

// Si el máximo se repite, gana la primera vez que ocurrió.
export function maximo(lecturas: Lectura[]): Lectura | null {
  return lecturas.reduce<Lectura | null>((max, l) => (max === null || l.valor > max.valor ? l : max), null);
}

export function minimo(lecturas: Lectura[]): Lectura | null {
  return lecturas.reduce<Lectura | null>((min, l) => (min === null || l.valor < min.valor ? l : min), null);
}

export function promedio(lecturas: Lectura[]): number | null {
  if (lecturas.length === 0) return null;
  return lecturas.reduce((suma, l) => suma + l.valor, 0) / lecturas.length;
}

export function suma(lecturas: Lectura[]): number | null {
  if (lecturas.length === 0) return null;
  return lecturas.reduce((total, l) => total + l.valor, 0);
}

// La lectura más cercana a `objetivo`, si está a `toleranciaMinutos` o menos.
export function lecturaMasCercana(lecturas: Lectura[], objetivo: Date, toleranciaMinutos: number): Lectura | null {
  let mejor: Lectura | null = null;
  let mejorDistancia = toleranciaMinutos * MS_POR_MINUTO;
  for (const l of lecturas) {
    const distancia = Math.abs(l.tiempo.getTime() - objetivo.getTime());
    if (distancia <= mejorDistancia) {
      // Con "<=", en un empate gana la lectura más reciente (la serie va en orden).
      mejor = l;
      mejorDistancia = distancia;
    }
  }
  return mejor;
}

// --- Variables ---

const RUMBOS = ["norte", "noreste", "este", "sureste", "sur", "suroeste", "oeste", "noroeste"];

// Grados → uno de 8 rumbos de 45°. Es de dónde VIENE el viento (convención meteorológica):
// 0° es "del norte". En un límite exacto (22.5°, 67.5°...) gana el rumbo siguiente en el
// sentido del reloj, porque Math.round redondea .5 hacia arriba.
export function rumbo(grados: number): string {
  const normalizados = ((grados % 360) + 360) % 360;
  return RUMBOS[Math.round(normalizados / 45) % 8];
}

// Cuánto cambió la presión desde hace `horas` (positivo: subió). null si no hay lectura
// cerca de esa hora.
export function cambioDesde(lecturas: Lectura[], horas: number): number | null {
  const actual = ultima(lecturas);
  if (actual === null) return null;
  const objetivo = new Date(actual.tiempo.getTime() - horas * 60 * MS_POR_MINUTO);
  const antes = lecturaMasCercana(lecturas, objetivo, MINUTOS_TOLERANCIA_PRESION);
  return antes === null ? null : actual.valor - antes.valor;
}

// Diferencia entre el nivel medido y el pronosticado (la marea astronómica), en cm.
// Negativa: el mar está más bajo de lo esperado (por ejemplo, viento que empuja el agua
// hacia afuera). Se usa SOLO el flotador: el radar marca ~20 cm de más de forma constante y
// tiene picos sueltos. Solo cuentan las filas con las dos columnas medidas; las últimas
// filas del archivo suelen traer solo el pronóstico.
export function desviacionesMarCm(tabla: Tabla): Lectura[] {
  const flotador = serie(tabla, COLUMNAS.metros.flotador);
  const pronostico = new Map(serie(tabla, COLUMNAS.metros.pronostico).map((l) => [l.tiempo.getTime(), l.valor]));
  return flotador.flatMap((l) => {
    const esperado = pronostico.get(l.tiempo.getTime());
    return esperado === undefined ? [] : [{ tiempo: l.tiempo, valor: (l.valor - esperado) * CM_POR_M }];
  });
}

// ¿La lectura tiene `minutos` o menos al momento de descargarla? Si el reloj de la estación
// va adelantado (lectura "del futuro"), cuenta como reciente.
export function esReciente(lectura: Lectura, descargadoEn: Date, minutos: number): boolean {
  return descargadoEn.getTime() - lectura.tiempo.getTime() <= minutos * MS_POR_MINUTO;
}

// --- Resumen para la página ---

export type MedicionesMuelle = {
  rachaMaxKmh: number | null; // racha más fuerte de las últimas HORAS_RACHA_MAX horas
  direccionViento: string | null; // "norte", "noroeste"...: de dónde viene
  cambioPresionHpa: number | null; // contra HORAS_CAMBIO_PRESION horas antes
  lluviaHoyMm: number | null; // desde la medianoche, hora de México
  desviacionMarCm: number | null; // promedio de los últimos MINUTOS_PROMEDIO_MAR minutos
  // El más viejo de los últimos datos que se muestran: la sección no presume estar más al
  // día que su dato más atrasado. null: ningún valor reciente ("Sin datos recientes").
  ultimoDato: Date | null;
};

// Cuando no se pudo calcular nada: la página muestra "Sin datos recientes de la estación".
export const SIN_MEDICIONES: MedicionesMuelle = {
  rachaMaxKmh: null,
  direccionViento: null,
  cambioPresionHpa: null,
  lluviaHoyMm: null,
  desviacionMarCm: null,
  ultimoDato: null,
};

type Medido = { valor: number; ultimoDato: Date };

// Calcula un valor solo si el archivo llegó y su último dato es reciente. Las ventanas
// ("las últimas 3 horas") terminan en el último dato, no en la hora de descarga.
function medir(
  archivo: ArchivoUnam | null,
  lecturas: (tabla: Tabla) => Lectura[],
  calcular: (lecturas: Lectura[], ultimo: Lectura, descargadoEn: Date) => number | null,
): Medido | null {
  if (archivo === null) return null;
  const todas = lecturas(archivo.tabla);
  const ultimo = ultima(todas);
  if (ultimo === null || !esReciente(ultimo, archivo.descargadoEn, MINUTOS_SIN_DATOS_RECIENTES)) return null;
  const valor = calcular(todas, ultimo, archivo.descargadoEn);
  return valor === null ? null : { valor, ultimoDato: ultimo.tiempo };
}

export function resumirMediciones(archivos: ArchivosUnam): MedicionesMuelle {
  const racha = medir(
    archivos.metrosxsegundo,
    (t) => serie(t, COLUMNAS.metrosxsegundo.racha),
    (lecturas, ultimo) => {
      const max = maximo(enLosUltimos(lecturas, HORAS_RACHA_MAX * 60, ultimo.tiempo));
      return max === null ? null : msAKmh(max.valor);
    },
  );
  const direccion = medir(
    archivos.grados,
    (t) => serie(t, COLUMNAS.grados.direccionVectorial),
    (_, ultimo) => ultimo.valor,
  );
  const presion = medir(
    archivos.hectopascales,
    (t) => serie(t, COLUMNAS.hectopascales.presion),
    (lecturas) => cambioDesde(lecturas, HORAS_CAMBIO_PRESION),
  );
  // "Hoy" es el día de la descarga. Sin lecturas de hoy (recién pasada la medianoche) no se
  // muestra 0 mm: todavía no hay dato.
  const lluvia = medir(
    archivos.milimetros,
    (t) => serie(t, COLUMNAS.milimetros.lluvia),
    (lecturas, _, descargadoEn) => suma(delDia(lecturas, fechaEnMexico(descargadoEn))),
  );
  const mar = medir(archivos.metros, desviacionesMarCm, (lecturas, ultimo) =>
    promedio(enLosUltimos(lecturas, MINUTOS_PROMEDIO_MAR, ultimo.tiempo)),
  );

  const mostrados = [racha, direccion, presion, lluvia, mar].filter((m): m is Medido => m !== null);
  const ultimoDato =
    mostrados.length === 0 ? null : new Date(Math.min(...mostrados.map((m) => m.ultimoDato.getTime())));

  const redondeado = (m: Medido | null) => (m === null ? null : redondear(m.valor));
  return {
    rachaMaxKmh: redondeado(racha),
    direccionViento: direccion === null ? null : rumbo(direccion.valor),
    cambioPresionHpa: redondeado(presion),
    lluviaHoyMm: redondeado(lluvia),
    desviacionMarCm: redondeado(mar),
    ultimoDato,
  };
}

// --- Textos para la página ---

export type FilaMuelle = { etiqueta: string; valor: string };

// Números como se escriben en México ("62.6"), con un decimal como mucho.
const numero = new Intl.NumberFormat("es-MX", { maximumFractionDigits: 1 });

// Una fila por variable, en el orden en que se muestran. Lo que falta dice "sin dato" en vez
// de desaparecer: así se nota que la estación no lo mandó, y no que no lo medimos.
export function filasDelMuelle(m: MedicionesMuelle): FilaMuelle[] {
  const oSinDato = (valor: number | null, texto: (valor: number) => string) =>
    valor === null ? MUELLE.sinDato : texto(valor);

  return [
    { etiqueta: MUELLE.viento, valor: m.direccionViento === null ? MUELLE.sinDato : MUELLE.vientoDel(m.direccionViento) },
    { etiqueta: MUELLE.racha, valor: oSinDato(m.rachaMaxKmh, (v) => `${numero.format(v)} km/h`) },
    {
      etiqueta: MUELLE.presion,
      valor: oSinDato(m.cambioPresionHpa, (v) => (v === 0 ? MUELLE.presionIgual : MUELLE.presionCambio(numero.format(Math.abs(v)), v > 0))),
    },
    { etiqueta: MUELLE.lluvia, valor: oSinDato(m.lluviaHoyMm, (v) => `${numero.format(v)} mm`) },
    // En centímetros enteros: para quien sale a la laguna, 16 y 16.2 cm dicen lo mismo.
    {
      etiqueta: MUELLE.mar,
      valor: oSinDato(m.desviacionMarCm, (v) => {
        const cm = Math.round(v);
        return cm === 0 ? MUELLE.marIgual : MUELLE.marDiferencia(String(Math.abs(cm)), cm > 0);
      }),
    },
  ];
}

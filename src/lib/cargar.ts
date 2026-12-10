// Carga y evalúa el pronóstico para las páginas (`/` y `/mensaje`). Las dos lo obtienen con
// esta misma función, así que no pueden mostrar cosas distintas.
//
// Las mediciones de la UNAM van aparte (cargarMediciones) y solo las pide `/`: así
// `/mensaje`, que se arma en cada visita, no descarga los CSV, y el mensaje de Facebook no
// puede depender de ellas.

import { obtenerPronosticoConFecha } from "./open-meteo.ts";
import { escenarioDeEjemplo, pronosticoDeEjemplo, type Escenario } from "./ejemplos.ts";
import { evaluarPronostico, type DiaEvaluado } from "./resumen.ts";
import { fechaEnMexico } from "./tiempo.ts";
import { obtenerArchivosUnam } from "./unam.ts";
import { resumirMediciones, SIN_MEDICIONES, type MedicionesMuelle } from "./mediciones.ts";

// Al revés que cargarPronostico, nunca lanza un error. Si Open-Meteo falla, conviene que la
// regeneración falle para que Next siga sirviendo la última página buena; pero si solo
// falla la UNAM, el pronóstico (lo importante) debe publicarse igual, sin esta sección.
// Cada archivo ya se cuida solo (obtenerArchivosUnam); este try/catch es por si un error
// inesperado en los cálculos tumbara la página entera.
export async function cargarMediciones(): Promise<MedicionesMuelle> {
  try {
    return resumirMediciones(await obtenerArchivosUnam());
  } catch (error) {
    console.error(`UNAM: no se pudieron calcular las mediciones: ${error instanceof Error ? error.message : error}`);
    return SIN_MEDICIONES;
  }
}

export type PronosticoCargado = {
  dias: DiaEvaluado[];
  hoy: string; // fecha en México de los datos
  generadoEn: Date; // de cuándo son los datos (no la hora de la visita)
  ejemplo: Escenario | null; // escenario de datos de ejemplo; siempre null en producción
};

export async function cargarPronostico(): Promise<PronosticoCargado> {
  // Datos de ejemplo: solo en desarrollo y solo con la variable de entorno (ver ejemplos.ts).
  // En producción esto siempre es null, sin importar la URL ni las variables de Railway.
  const ejemplo = escenarioDeEjemplo({
    nodeEnv: process.env.NODE_ENV,
    escenario: process.env.PRONOSTICO_DE_EJEMPLO,
  });

  let generadoEn: Date;
  let pronostico;
  if (ejemplo) {
    generadoEn = new Date();
    pronostico = pronosticoDeEjemplo(ejemplo, fechaEnMexico(generadoEn));
  } else {
    ({ dias: pronostico, obtenidoEn: generadoEn } = await obtenerPronosticoConFecha());
  }

  // "Hoy" es el día de los datos. Se elige por fecha, no por posición en la lista.
  const hoy = fechaEnMexico(generadoEn);
  const dias = evaluarPronostico(
    pronostico.filter((dia) => dia.fecha >= hoy),
    hoy,
  );
  if (dias[0]?.dia.fecha !== hoy) {
    throw new Error(`El pronóstico no incluye el día de hoy (${hoy})`);
  }
  return { dias, hoy, generadoEn, ejemplo };
}

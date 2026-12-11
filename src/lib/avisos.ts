// Cuándo mandar una notificación push. Todo es puro: recibe el estado guardado, la
// respuesta de ahora y la hora, y devuelve qué hacer. El cron (scripts/notificar.ts) se
// encarga de leer y guardar el estado y de mandar los avisos.
//
// La regla: se avisa solo cuando la respuesta general PASA a rojo confiable. Mientras siga
// en rojo, no se repite cada 15 minutos.

import type { RespuestaGeneral } from "./resumen.ts";
import { AVISO_PUSH, HORAS_ANTIRREBOTE, RESPUESTA_GENERAL } from "../config/reglas.ts";

const MS_POR_HORA = 3_600_000;

// La respuesta, reducida a lo que importa para avisar.
// - "rojo": el encabezado dice "Sí, viene mal tiempo".
// - "otro": cualquier otra respuesta con datos, "Posible mal tiempo" incluido.
// - "sinDatos": no hay pronóstico (Open-Meteo falló o no mandó nada).
export type Situacion = "rojo" | "otro" | "sinDatos";

// Se decide con el título y no solo con el color: "Posible mal tiempo" también es rojo,
// pero no avisa. Y el título "Sí, viene mal tiempo" es exactamente el que vigila
// UptimeRobot: así la notificación, la página y el monitor nunca dicen cosas distintas.
export function situacionDe(respuesta: RespuestaGeneral): Situacion {
  if (respuesta.tono === "gris") return "sinDatos";
  return respuesta.titulo === RESPUESTA_GENERAL.rojo ? "rojo" : "otro";
}

// Lo que se guarda en la base de datos entre una corrida y la siguiente.
export type EstadoAviso = {
  enRojo: boolean; // la última respuesta con datos era rojo confiable
  salioDeRojoEn: Date | null; // la última vez que dejó de estar en rojo
  ultimoAvisoEn: Date | null; // la última vez que se mandó un aviso
};

// Antes de la primera corrida: nunca se ha avisado. Si ya hay rojo, se avisa.
export const ESTADO_INICIAL: EstadoAviso = { enRojo: false, salioDeRojoEn: null, ultimoAvisoEn: null };

// `motivo` es para el registro del cron (los logs de Railway), no para la gente.
export type Decision = { avisar: boolean; estado: EstadoAviso; motivo: string };

export function decidirAviso(
  anterior: EstadoAviso,
  situacion: Situacion,
  ahora: Date,
  horasAntirrebote = HORAS_ANTIRREBOTE,
): Decision {
  // Sin datos no sabemos si sigue en rojo: no se cambia nada. Si se tomara como "salió de
  // rojo", una caída de Open-Meteo en medio de una alerta haría avisar dos veces la misma.
  if (situacion === "sinDatos") {
    return { avisar: false, estado: anterior, motivo: "sin datos del pronóstico: no cambia nada" };
  }

  if (situacion === "otro") {
    if (!anterior.enRojo) return { avisar: false, estado: anterior, motivo: "sin rojo" };
    return { avisar: false, estado: { ...anterior, enRojo: false, salioDeRojoEn: ahora }, motivo: "salió de rojo" };
  }

  // situacion === "rojo"
  if (anterior.enRojo) return { avisar: false, estado: anterior, motivo: "sigue en rojo: ya se avisó" };

  // Pasó a rojo. ¿Es el mismo mal tiempo que volvió pronto? Solo cuenta si ya se había
  // avisado alguna vez: si nunca se avisó, no hay nada que repetir.
  const horasFuera =
    anterior.salioDeRojoEn === null ? Infinity : (ahora.getTime() - anterior.salioDeRojoEn.getTime()) / MS_POR_HORA;
  if (anterior.ultimoAvisoEn !== null && horasFuera < horasAntirrebote) {
    return {
      avisar: false,
      estado: { ...anterior, enRojo: true },
      motivo: `volvió a rojo tras ${horasFuera.toFixed(1)} h: no se repite el aviso (antirrebote de ${horasAntirrebote} h)`,
    };
  }
  return { avisar: true, estado: { ...anterior, enRojo: true, ultimoAvisoEn: ahora }, motivo: "pasó a rojo: avisar" };
}

// Lo que dice la notificación. El título es fijo; el cuerpo es el mismo motivo que muestra
// la página ("Olas muy fuertes; lo peor, hoy."), que siempre termina en punto.
export type ContenidoAviso = { titulo: string; cuerpo: string; url: string };

export function contenidoAviso(respuesta: RespuestaGeneral): ContenidoAviso {
  return { titulo: AVISO_PUSH.titulo, cuerpo: `${respuesta.detalle} ${AVISO_PUSH.tocaParaVer}`, url: "/" };
}

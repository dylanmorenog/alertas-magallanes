// Textos que vigilan los monitores de UptimeRobot en la página principal (ver
// monitores.test.ts y e2e/monitores.spec.ts). Solo pueden aparecer como encabezado de la
// respuesta: si otro texto los contuviera, el monitor se activaría aunque no haya alerta.
//
// Lo usan las pruebas de los textos nuevos (mediciones, avisos, botón, privacidad) para
// revisar que ninguno los contenga.

import { RESPUESTA_GENERAL } from "../config/reglas.ts";

export const TEXTOS_VIGILADOS = [RESPUESTA_GENERAL.rojo, RESPUESTA_GENERAL.rojoPosible, RESPUESTA_GENERAL.sinDatos];

// Sin distinguir mayúsculas, por si el monitor tampoco las distingue. Devuelve el texto
// vigilado que encontró, o null.
export function textoVigiladoEn(texto: string): string | null {
  const minusculas = texto.toLowerCase();
  return TEXTOS_VIGILADOS.find((vigilado) => minusculas.includes(vigilado.toLowerCase())) ?? null;
}

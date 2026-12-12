// Lector mínimo de PNG, solo para las pruebas de los íconos: devuelve el ancho, el alto y los
// píxeles RGBA. No se agrega una dependencia (como pngjs) para algo que cabe en 60 líneas y
// usa solo node:zlib.
//
// Solo entiende lo que produce scripts/generar-iconos.ts: color RGBA (tipo 6), 8 bits por
// canal y sin entrelazado. Cualquier otra cosa lanza un error en vez de leer mal.
//
// Formato: firma de 8 bytes y luego "chunks" (largo, tipo, datos, CRC). IHDR trae el tamaño;
// los IDAT, juntos, son las filas comprimidas con zlib. Cada fila empieza con un byte de
// "filtro" que dice cómo se codificó respecto a la fila de arriba y al píxel de la izquierda.

import { inflateSync } from "node:zlib";

const FIRMA = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const BYTES_POR_PIXEL = 4; // RGBA, 8 bits cada canal

export type ImagenPng = { ancho: number; alto: number; pixeles: Buffer };

export function leerPng(archivo: Buffer): ImagenPng {
  if (!archivo.subarray(0, 8).equals(FIRMA)) throw new Error("no es un PNG");

  let ancho = 0;
  let alto = 0;
  const comprimidos: Buffer[] = [];
  for (let i = 8; i < archivo.length; ) {
    const largo = archivo.readUInt32BE(i);
    const tipo = archivo.toString("latin1", i + 4, i + 8);
    const datos = archivo.subarray(i + 8, i + 8 + largo);
    if (tipo === "IHDR") {
      ancho = datos.readUInt32BE(0);
      alto = datos.readUInt32BE(4);
      const [bits, color, , , entrelazado] = datos.subarray(8, 13);
      if (bits !== 8 || color !== 6 || entrelazado !== 0) {
        throw new Error(`PNG no soportado (bits ${bits}, color ${color}, entrelazado ${entrelazado})`);
      }
    } else if (tipo === "IDAT") {
      comprimidos.push(datos);
    } else if (tipo === "IEND") {
      break;
    }
    i += 12 + largo; // largo + tipo + datos + CRC
  }

  const filas = inflateSync(Buffer.concat(comprimidos));
  const bytesPorFila = ancho * BYTES_POR_PIXEL;
  const pixeles = Buffer.alloc(alto * bytesPorFila);
  for (let y = 0; y < alto; y++) {
    const filtro = filas[y * (bytesPorFila + 1)];
    const inicio = y * (bytesPorFila + 1) + 1;
    for (let x = 0; x < bytesPorFila; x++) {
      const crudo = filas[inicio + x];
      const izquierda = x >= BYTES_POR_PIXEL ? pixeles[y * bytesPorFila + x - BYTES_POR_PIXEL] : 0;
      const arriba = y > 0 ? pixeles[(y - 1) * bytesPorFila + x] : 0;
      const diagonal = x >= BYTES_POR_PIXEL && y > 0 ? pixeles[(y - 1) * bytesPorFila + x - BYTES_POR_PIXEL] : 0;
      pixeles[y * bytesPorFila + x] = (crudo + prediccion(filtro, izquierda, arriba, diagonal)) & 0xff;
    }
  }
  return { ancho, alto, pixeles };
}

// Los cinco filtros de la especificación de PNG.
function prediccion(filtro: number, izquierda: number, arriba: number, diagonal: number): number {
  switch (filtro) {
    case 0:
      return 0;
    case 1:
      return izquierda;
    case 2:
      return arriba;
    case 3:
      return Math.floor((izquierda + arriba) / 2);
    case 4: {
      // Paeth: el vecino más cercano a izquierda + arriba − diagonal.
      const p = izquierda + arriba - diagonal;
      const [pa, pb, pc] = [Math.abs(p - izquierda), Math.abs(p - arriba), Math.abs(p - diagonal)];
      return pa <= pb && pa <= pc ? izquierda : pb <= pc ? arriba : diagonal;
    }
    default:
      throw new Error(`filtro de PNG desconocido: ${filtro}`);
  }
}

// [r, g, b, a] del píxel en (x, y).
export function pixel({ ancho, pixeles }: ImagenPng, x: number, y: number): [number, number, number, number] {
  const i = (y * ancho + x) * BYTES_POR_PIXEL;
  return [pixeles[i], pixeles[i + 1], pixeles[i + 2], pixeles[i + 3]];
}

// Genera los íconos provisionales de la app (un semáforo sobre fondo azul).
// Uso: node scripts/generar-iconos.ts
//
// El semáforo ocupa el centro para caber en la "zona segura" de los íconos maskable:
// Android puede recortar el ícono en círculo, y solo garantiza el 80 % central.
//
// También genera el ícono monocromo (purpose "monochrome" en el manifest): Android lo usa en
// la barra de notificaciones, donde solo cuenta la forma (el canal alfa) y el sistema la pinta
// de un color. Por eso es una silueta blanca sobre fondo transparente, con las tres luces
// como huecos: si fueran del mismo blanco, solo se vería un rectángulo.

import { writeFile } from "node:fs/promises";
import { createElement as h } from "react";
// Con la extensión .js: Next no declara "exports" y Node (ESM) exige la ruta exacta.
import { ImageResponse } from "next/og.js";

const AZUL = "#0b3d5c";

function luz(color: string, tamano: number) {
  return h("div", { style: { width: tamano, height: tamano, borderRadius: "50%", background: color } });
}

function icono(tamano: number) {
  const luzTamano = Math.round(tamano * 0.16);
  return h(
    "div",
    {
      style: {
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: AZUL,
      },
    },
    h(
      "div",
      {
        style: {
          width: Math.round(tamano * 0.3),
          height: Math.round(tamano * 0.64),
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "space-around",
          borderRadius: Math.round(tamano * 0.06),
          background: "#1a1a1a",
        },
      },
      luz("#e53935", luzTamano),
      luz("#fbc02d", luzTamano),
      luz("#43a047", luzTamano),
    ),
  );
}

// Silueta del semáforo en SVG: la caja redondeada y tres círculos, con fill-rule="evenodd"
// para que los círculos queden huecos (transparentes). Más grande que en el ícono de color
// (82 % del alto en vez de 64 %): en la barra mide 24 dp y cada píxel cuenta. Deja un
// margen de 9 % arriba y abajo: Android pide dibujar dentro de los 20 dp centrales (2 dp de
// margen = 8.3 %). La prueba src/lib/iconos.test.ts revisa estas medidas.
function siluetaSvg(tamano: number) {
  const [ancho, alto, radio] = [0.4 * tamano, 0.82 * tamano, 0.08 * tamano];
  const [x, y] = [(tamano - ancho) / 2, (tamano - alto) / 2];
  const caja =
    `M${x + radio},${y} H${x + ancho - radio} A${radio},${radio} 0 0 1 ${x + ancho},${y + radio} ` +
    `V${y + alto - radio} A${radio},${radio} 0 0 1 ${x + ancho - radio},${y + alto} ` +
    `H${x + radio} A${radio},${radio} 0 0 1 ${x},${y + alto - radio} V${y + radio} A${radio},${radio} 0 0 1 ${x + radio},${y} Z`;
  const r = 0.11 * tamano;
  const luces = [1, 3, 5].map((sexto) => {
    const [cx, cy] = [tamano / 2, y + (alto * sexto) / 6];
    return `M${cx - r},${cy} a${r},${r} 0 1 0 ${2 * r},0 a${r},${r} 0 1 0 ${-2 * r},0 Z`;
  });
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${tamano}" height="${tamano}" viewBox="0 0 ${tamano} ${tamano}">` +
    `<path fill="#ffffff" fill-rule="evenodd" d="${[caja, ...luces].join(" ")}"/></svg>`
  );
}

// El SVG entra como imagen (data URI) para que el renderizador lo dibuje tal cual. Sin
// "background", el fondo de ImageResponse queda transparente.
function iconoMonocromo(tamano: number) {
  const src = `data:image/svg+xml;base64,${Buffer.from(siluetaSvg(tamano)).toString("base64")}`;
  return h("img", { src, width: tamano, height: tamano });
}

const destinos: [string, number][] = [
  ["public/iconos/icono-192.png", 192],
  ["public/iconos/icono-512.png", 512],
  ["app/icon.png", 192], // favicon (convención de Next)
  ["app/apple-icon.png", 180], // ícono al instalar en iPhone (convención de Next)
];

for (const [ruta, tamano] of destinos) {
  const imagen = new ImageResponse(icono(tamano), { width: tamano, height: tamano });
  await writeFile(ruta, Buffer.from(await imagen.arrayBuffer()));
  console.log(`${ruta} (${tamano}×${tamano})`);
}

// 512 px: Bubblewrap lo reduce a cada densidad de pantalla (24 dp en la barra).
const MONOCROMO: [string, number] = ["public/iconos/icono-monocromo.png", 512];
{
  const [ruta, tamano] = MONOCROMO;
  const imagen = new ImageResponse(iconoMonocromo(tamano), { width: tamano, height: tamano });
  await writeFile(ruta, Buffer.from(await imagen.arrayBuffer()));
  console.log(`${ruta} (${tamano}×${tamano}, monocromo)`);
}

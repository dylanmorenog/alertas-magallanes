// Íconos de la app: el manifest los declara y los archivos existen con el tamaño que dice.
// Sobre todo el monocromo, que Android usa en la barra de notificaciones: si tuviera color o
// fondo, Android lo mostraría como un cuadro blanco (solo usa el canal alfa).

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import manifest from "../../app/manifest.ts";
import { leerPng, pixel, type ImagenPng } from "./png.ts";

const RAIZ = join(import.meta.dirname, "..", "..");
const ICONOS = manifest().icons ?? [];
const MONOCROMO = ICONOS.find((icono) => icono.purpose === "monochrome");

function abrir(src: string): ImagenPng {
  return leerPng(readFileSync(join(RAIZ, "public", src)));
}

// Por fracción del tamaño, para no depender de que el ícono mida 512 px.
function alfa(imagen: ImagenPng, fx: number, fy: number): number {
  return pixel(imagen, Math.round(fx * (imagen.ancho - 1)), Math.round(fy * (imagen.alto - 1)))[3];
}

test("cada ícono del manifest existe y mide lo que dice", () => {
  assert.ok(ICONOS.length >= 5);
  for (const icono of ICONOS) {
    const imagen = abrir(icono.src);
    assert.equal(icono.type, "image/png", icono.src);
    assert.equal(icono.sizes, `${imagen.ancho}x${imagen.alto}`, icono.src);
  }
});

// Comprueba que el lector de PNG decodifica bien, con un ícono cuyos colores se conocen.
test("el lector de PNG lee los colores del ícono de color", () => {
  const imagen = abrir("/iconos/icono-512.png");
  assert.deepEqual(pixel(imagen, 0, 0), [0x0b, 0x3d, 0x5c, 255]); // fondo azul
  const centro = imagen.ancho / 2;
  assert.deepEqual(pixel(imagen, centro, centro), [0xfb, 0xc0, 0x2d, 255]); // luz amarilla
});

test("el manifest declara un ícono monocromo", () => {
  assert.ok(MONOCROMO, "falta el ícono con purpose «monochrome»");
  assert.equal(MONOCROMO.src, "/iconos/icono-monocromo.png");
});

test("el ícono monocromo es una silueta blanca sobre fondo transparente", () => {
  const imagen = abrir(MONOCROMO!.src);
  let visibles = 0;
  for (let y = 0; y < imagen.alto; y++) {
    for (let x = 0; x < imagen.ancho; x++) {
      const [r, g, b, a] = pixel(imagen, x, y);
      if (a === 0) continue;
      visibles++;
      assert.deepEqual([r, g, b], [255, 255, 255], `píxel (${x}, ${y}) no es blanco`);
    }
  }
  // Ni vacío ni un cuadro lleno.
  const total = imagen.ancho * imagen.alto;
  assert.ok(visibles > total * 0.1 && visibles < total * 0.5, `${visibles} de ${total} píxeles visibles`);
});

test("el ícono monocromo tiene forma de semáforo: caja con tres luces huecas", () => {
  const imagen = abrir(MONOCROMO!.src);
  // Esquinas: fondo transparente.
  for (const [fx, fy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) assert.equal(alfa(imagen, fx, fy), 0);
  // Centro de cada luz: hueco.
  for (const fy of [0.23, 0.5, 0.77]) assert.equal(alfa(imagen, 0.5, fy), 0, `luz en ${fy}`);
  // Entre las luces y a los lados: la caja, opaca.
  for (const fy of [0.36, 0.64]) assert.equal(alfa(imagen, 0.5, fy), 255, `entre luces en ${fy}`);
  for (const fx of [0.34, 0.66]) assert.equal(alfa(imagen, fx, 0.5), 255, `costado en ${fx}`);
});

// Android dibuja los íconos de notificación en los 20 dp centrales de 24: 2 dp de margen.
test("el ícono monocromo deja el margen que pide Android", () => {
  const imagen = abrir(MONOCROMO!.src);
  const margen = Math.floor((imagen.ancho * 2) / 24);
  for (let i = 0; i < imagen.ancho; i++) {
    for (let j = 0; j < margen; j++) {
      // Las cuatro orillas, de `margen` píxeles de grueso.
      for (const [x, y] of [[i, j], [i, imagen.alto - 1 - j], [j, i], [imagen.ancho - 1 - j, i]]) {
        assert.equal(pixel(imagen, x, y)[3], 0, `píxel (${x}, ${y}) dentro del margen`);
      }
    }
  }
});

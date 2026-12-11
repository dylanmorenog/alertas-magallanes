// POST /api/suscripciones: activar las alertas en un celular.
// DELETE /api/suscripciones: desactivarlas.
// La lógica vive en src/lib/suscripciones.ts; aquí solo se conecta con la base.
// No se guardan en caché: Next nunca cachea POST ni DELETE.

import { borrarSuscripcion, guardarSuscripcion, obtenerPool } from "../../../src/lib/db.ts";
import { atenderAlta, atenderBaja } from "../../../src/lib/suscripciones.ts";

export function POST(request: Request): Promise<Response> {
  return atenderAlta(request, (s) => guardarSuscripcion(obtenerPool(), s));
}

export function DELETE(request: Request): Promise<Response> {
  return atenderBaja(request, (endpoint) => borrarSuscripcion(obtenerPool(), endpoint));
}

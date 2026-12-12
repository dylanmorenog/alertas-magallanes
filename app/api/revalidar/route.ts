// POST /api/revalidar: el cron de avisos pide que la página se actualice ya, sin esperar a
// los 25 minutos de la caché. Protegido con SECRETO_REVALIDAR (ver src/lib/revalidar.ts).
//
// revalidateTag(…, "max") y NO revalidatePath("/"): "max" marca la copia como vieja pero la
// sigue sirviendo mientras se hace la nueva. revalidatePath la borra, y si Open-Meteo falla
// en ese momento todas las visitas ven un error 500 (comprobado con Next 16.4.5).

import { revalidateTag } from "next/cache";
import { ETIQUETA_PRONOSTICO } from "../../../src/lib/open-meteo.ts";
import { atenderRevalidacion } from "../../../src/lib/revalidar.ts";

export function POST(request: Request): Response {
  return atenderRevalidacion(request, process.env.SECRETO_REVALIDAR, () => revalidateTag(ETIQUETA_PRONOSTICO, "max"));
}

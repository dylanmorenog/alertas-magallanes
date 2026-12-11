// Configuración de Railway como código (Infrastructure as Code).
// Reemplaza a railway.json, que Railway deja de leer el 2026-12-01.
//
// Traducido de railway.json con `railway config migrate` (prueba en seco) y completado a
// mano: la traducción automática no incluía los reintentos, y sin ellos el servicio
// pasaría a los 10 reintentos por defecto en lugar de los 3 de railway.json.
//
// Revisar cambios con `railway config plan` antes de `railway config apply`.
//
// NO encender el CDN de Railway (`cdn`) sin revisar antes la frescura de la página: con los
// encabezados de Next (s-maxage y stale-while-revalidate de un año) el CDN guardaría el HTML
// y respondería sin pasar por Next, y el monitor que mantiene fresca la página dejaría de
// servir. Hoy no está encendido: las respuestas no traen `x-cache`.

import { defineRailway, github, postgres, project, service } from "railway/iac";

// Este repositorio administra solo sus propios recursos del proyecto.
// Ver https://docs.railway.com/infrastructure-as-code#multi-repo-projects
export const partial = "alertas-magallanes";

export default defineRailway(() => {
  // Base de datos de las suscripciones push y del estado de los avisos (src/lib/db.ts).
  // Railway le crea sus variables; el servicio la usa con DATABASE_URL, que se pone en el
  // panel como referencia: ${{Postgres.DATABASE_URL}} (las variables no viven aquí).
  const baseDeDatos = postgres("Postgres");

  const alertasMagallanes = service("alertas-magallanes", {
    source: github("dylanmorenog/alertas-magallanes", { branch: "main", checkSuites: false }),
    build: { buildCommand: "npm run build", buildEnvironment: "V3", builder: "RAILPACK" },
    start: "npm start",
    healthcheck: "/",
    healthcheckTimeout: 120,
    replicas: { iad: 1 },
    // Reinicio ON_FAILURE: es el valor por defecto de Railway ("The default is On Failure
    // with a maximum of 10 restarts", docs.railway.com/deployments/restart-policy), así que
    // no se declara: Railway lo guarda como null y el plan lo mostraría como cambio cada vez.
    // Los reintentos sí se declaran: 3 en vez de los 10 por defecto, como en railway.json.
    deploy: { restartPolicyMaxRetries: 3 },
    // Antes de publicar cada versión aplica las migraciones pendientes (db/migraciones/).
    // Si fallan, Railway no publica y la versión anterior sigue funcionando. Necesita
    // DATABASE_URL en las variables del servicio: sin ella, el despliegue se detiene aquí.
    preDeploy: "npm run db:migrar",
  });

  return project("balanced-enjoyment", {
    // Las variables del servicio las sigue administrando el panel, no este archivo.
    variables: { managed: false },
    resources: [alertasMagallanes, baseDeDatos],
  });
});

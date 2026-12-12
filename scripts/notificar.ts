// Cron de avisos push: una corrida y termina. En Railway lo ejecuta el servicio "notificar"
// cada 15 minutos (.railway/railway.ts).
// Uso: npm run notificar
//
// Variables: DATABASE_URL, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY y MODO_AVISOS (pausa,
// prueba:NÚMERO o todos). Los modos se explican en src/lib/notificar.ts.

import { sendNotification } from "web-push";
import { cerrarPool, describirError, obtenerPool } from "../src/lib/db.ts";
import { correr, leerLlavesVapid, leerModo } from "../src/lib/notificar.ts";
import { obtenerPronostico } from "../src/lib/open-meteo.ts";
import { evaluarPronostico, respuestaGeneral } from "../src/lib/resumen.ts";
import { fechaEnMexico } from "../src/lib/tiempo.ts";
import { HORAS_VIDA_AVISO } from "../src/config/reglas.ts";
import { CORREO_CONTACTO } from "../src/config/sitio.ts";

// Si una corrida sigue viva cuando toca la siguiente, Railway se salta la nueva. Una que se
// quedara colgada apagaría las alertas sin que nadie lo note: por eso se corta antes de los
// 15 minutos. unref() evita que este reloj mantenga vivo el proceso cuando todo salió bien.
setTimeout(() => {
  console.error("La corrida tardó más de 12 minutos: se corta.");
  process.exit(1);
}, 12 * 60_000).unref();

try {
  const modo = leerModo(process.env.MODO_AVISOS);
  const llaves = leerLlavesVapid(process.env);
  const ahora = new Date();

  await correr({
    modo,
    pool: obtenerPool(),
    ahora,
    // Las mismas funciones que la página, siempre con datos reales (nunca los de ejemplo).
    obtenerRespuesta: async () => {
      const hoy = fechaEnMexico(ahora);
      return respuestaGeneral(evaluarPronostico(await obtenerPronostico(), hoy), hoy);
    },
    // web-push cifra el contenido con las llaves del celular y firma con las VAPID.
    enviar: ({ endpoint, p256dh, auth }, contenido) =>
      sendNotification({ endpoint, keys: { p256dh, auth } }, JSON.stringify(contenido), {
        vapidDetails: { subject: `mailto:${CORREO_CONTACTO}`, ...llaves },
        TTL: HORAS_VIDA_AVISO * 3600,
        urgency: "high", // que llegue aunque el celular esté en reposo ahorrando batería
        timeout: 10_000,
      }),
    registrar: (linea) => console.log(linea),
  });
} catch (error) {
  console.error(describirError(error));
  process.exitCode = 1;
} finally {
  await cerrarPool();
}

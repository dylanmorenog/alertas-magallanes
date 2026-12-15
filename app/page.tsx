// Página principal. Es un Server Component: consulta Open-Meteo y arma el HTML en el
// servidor, así el celular solo descarga el resultado.
//
// Orden pensado para quien llega desde Facebook con mala señal: primero la pregunta y su
// respuesta, luego cuándo se actualizó, qué hacer, el detalle día por día y, después, lo
// que mide ahora la estación de la UNAM en el muelle (solo informa: no mueve el color).

import { cargarMediciones, cargarPronostico } from "../src/lib/cargar.ts";
import { filasDelMuelle, type MedicionesMuelle } from "../src/lib/mediciones.ts";
import { explicarRazon, notaUmbralesEnPrueba, respuestaDelDia, type Tono } from "../src/lib/respuesta.ts";
import { queHacer, respuestaGeneral, type DiaEvaluado, type RespuestaGeneral } from "../src/lib/resumen.ts";
import { hora12, momentoLargo, nombreDelDia } from "../src/lib/tiempo.ts";
import {
  AVISO_LEGAL,
  CONSEJO_EMERGENCIAS,
  INSTRUCCIONES_INSTALAR,
  MUELLE,
  NOTA_OLAS,
  PAGINA,
  PREGUNTA,
  PRIVACIDAD,
  FUENTES_Y_AVISO,
} from "../src/config/reglas.ts";
import { CONTACTOS } from "../src/config/contactos.ts";
import { Antiguedad, AvisoDiaAnterior } from "./antiguedad.tsx";
import { AlertasCelular } from "./alertas-celular.tsx";
import { llavePublicaValida } from "../src/lib/alertas-cliente.ts";

// Regenerar la página cada 25 minutos (ISR). Next sirve la copia guardada y, cuando una
// visita la encuentra vencida, le entrega la vieja y regenera por detrás. Un monitor
// externo (UptimeRobot, cada 5 minutos) visita la página para que esa "primera visita"
// sea siempre la suya: así nadie ve una página de más de ~30 minutos (25 + 5).
// La caché se queda: como mucho ~58 regeneraciones al día (~116 llamadas a Open-Meteo),
// por más visitas que haya en un día de alerta. Además, el cron de avisos pide actualizarla
// justo antes de mandar una alerta (api/revalidar), para que las dos digan lo mismo.
//
// Si Open-Meteo falla al regenerar, Next sigue sirviendo la última versión buena. Por eso
// aquí no atrapamos errores: una página de "sin datos" quedaría cacheada en lugar de la
// buena. Si eso dura, el aviso de antigüedad (más de 1 hora) se lo dice a la gente.
export const revalidate = 1500;

// El color nunca va solo: siempre con un ícono y una palabra.
const ICONOS: Record<Tono, string> = { verde: "✓", amarillo: "!", rojo: "✕", gris: "?" };

// La respuesta grande a la pregunta. Sale de la misma función que el mensaje de Facebook:
// la página y la publicación no pueden decir cosas distintas.
function Respuesta({ general }: { general: RespuestaGeneral }) {
  return (
    <div className={`respuesta tono-${general.tono}`}>
      <p className="titulo">
        <span className="icono" aria-hidden="true">
          {ICONOS[general.tono]}
        </span>
        {general.titulo}
      </p>
      <p className="detalle">{general.detalle}</p>
      {general.nota && <p className="nota">{general.nota}</p>}
    </div>
  );
}

// Un consejo; el de los números de emergencia enlaza a esa sección.
function Consejo({ texto }: { texto: string }) {
  return <li>{texto === CONSEJO_EMERGENCIAS ? <a href="#emergencias">{texto}</a> : texto}</li>;
}

// Tarjeta de un día. Hoy usa la misma tarjeta que los demás: la respuesta general ya
// cumple el papel de "lo más importante".
function Dia({ datos, hoy }: { datos: DiaEvaluado; hoy: string }) {
  const { dia, evaluacion } = datos;
  const respuesta = respuestaDelDia(evaluacion);
  return (
    <article className={`dia tono-${respuesta.tono}`}>
      <p className="nombre-dia">
        {nombreDelDia(dia.fecha, hoy)}
        {datos.puedeCambiar && ` · ${PAGINA.puedeCambiar}`}
      </p>
      <p className="titulo">
        <span className="icono" aria-hidden="true">
          {ICONOS[respuesta.tono]}
        </span>
        {respuesta.titulo}
      </p>
      {respuesta.faltan && <p className="nota">{respuesta.faltan}</p>}
      {evaluacion.razones.length > 0 && (
        <ul className="razones">
          {evaluacion.razones.map((razon) => (
            <li key={razon.variable}>{explicarRazon(razon, { fecha: dia.fecha, hoy })}</li>
          ))}
        </ul>
      )}
    </article>
  );
}

// Mediciones de la estación de la UNAM. Al celular solo le llegan estos textos, no los CSV
// (~400 KB): se calcula todo en el servidor. Sin color de alerta: no son el semáforo.
function Muelle({ mediciones }: { mediciones: MedicionesMuelle }) {
  return (
    <section className="muelle">
      <h2>{MUELLE.titulo}</h2>
      {mediciones.ultimoDato === null ? (
        <p className="nota">{MUELLE.sinDatosRecientes}</p>
      ) : (
        <>
          <p className="medido">{MUELLE.medidoA(hora12(mediciones.ultimoDato))}</p>
          <dl>
            {filasDelMuelle(mediciones).map((fila) => (
              <div key={fila.etiqueta}>
                <dt>{fila.etiqueta}</dt>
                <dd>{fila.valor}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      <p className="solo-informa">{MUELLE.soloInforma}</p>
      <p className="credito">
        {MUELLE.credito.prefijo} <a href={MUELLE.credito.url}>{MUELLE.credito.nombre}</a>
      </p>
    </section>
  );
}

export default async function Pagina() {
  const notaEnPrueba = notaUmbralesEnPrueba();
  // `generadoEn` es de cuándo son los datos (comparten caché con /mensaje), no la hora de
  // la visita: así "Actualizado" nunca dice que la página es más reciente de lo que es.
  // Las dos fuentes se piden en paralelo: la UNAM no agrega espera. cargarMediciones nunca
  // falla; cargarPronostico sí, a propósito (ver el comentario de `revalidate`).
  const [{ dias, hoy, generadoEn, ejemplo }, mediciones] = await Promise.all([
    cargarPronostico(),
    cargarMediciones(),
  ]);

  const general = respuestaGeneral(dias, hoy);
  // Consejos según las alertas de cualquiera de los días: prepararse antes sirve.
  const consejos = queHacer(dias);
  // La llave pública VAPID viene del entorno (nunca del código). Sin ella, o mal copiada,
  // no se muestra la tarjeta de alertas: la página sigue igual que antes.
  const llavePublica = process.env.VAPID_PUBLIC_KEY;

  return (
    <>
      {ejemplo && (
        <p className="franja-ejemplo" role="note">
          {PAGINA.franjaEjemplo(ejemplo)}
        </p>
      )}

      <main>
        <AvisoDiaAnterior hoy={hoy} />

        <h1>{PREGUNTA}</h1>
        <Respuesta general={general} />

        <div className="actualizado">
          <p>{PAGINA.actualizado(momentoLargo(generadoEn))}</p>
          <Antiguedad generadoEn={generadoEn.toISOString()} hoy={hoy} />
        </div>

        {/* Arriba y con el color normal del texto: tiene que verse sin bajar. */}
        <p className="aviso-legal">{AVISO_LEGAL}</p>

        {llavePublicaValida(llavePublica) && <AlertasCelular llavePublica={llavePublica} />}

        {consejos.principales.length > 0 && (
          <section className="que-hacer">
            <h2>{PAGINA.queHacer}</h2>
            <ul>
              {consejos.principales.map((texto) => (
                <Consejo key={texto} texto={texto} />
              ))}
            </ul>
            {/* <details> se abre con un toque y no necesita JavaScript. */}
            {consejos.mas.length > 0 && (
              <details>
                <summary>{PAGINA.masConsejos(consejos.mas.length)}</summary>
                <ul>
                  {consejos.mas.map((texto) => (
                    <Consejo key={texto} texto={texto} />
                  ))}
                </ul>
              </details>
            )}
          </section>
        )}

        <section>
          <h2>{PAGINA.diaPorDia}</h2>
          <div className="dias">
            {dias.map((datos) => (
              <Dia key={datos.dia.fecha} datos={datos} hoy={hoy} />
            ))}
          </div>
        </section>

        <Muelle mediciones={mediciones} />

        <section className="contactos" id="emergencias">
          <h2>{PAGINA.emergencias}</h2>
          <ul>
            {CONTACTOS.map((contacto) => (
              <li key={contacto.nombre}>
                {contacto.nombre}:{" "}
                {contacto.llamar ? (
                  <a href={`tel:${contacto.llamar}`}>{contacto.numero}</a>
                ) : (
                  <strong>{contacto.numero}</strong>
                )}
              </li>
            ))}
          </ul>
        </section>

        {/* En el HTML del servidor, sin JavaScript: el revisor de Google Play puede no
            ejecutarlo. Al final para no empujar hacia abajo la respuesta; arriba ya está el
            aviso legal corto. */}
        <section className="fuentes" id={FUENTES_Y_AVISO.id}>
          <h2>{FUENTES_Y_AVISO.titulo}</h2>
          <p>{FUENTES_Y_AVISO.independiente}</p>
          <ul>
            {FUENTES_Y_AVISO.fuentes.map((fuente) => (
              <li key={fuente.url}>
                {fuente.para} <a href={fuente.url}>{fuente.nombre}</a>
              </li>
            ))}
          </ul>
        </section>

        <footer>
          <p>{NOTA_OLAS}</p>
          {notaEnPrueba && <p>{notaEnPrueba}</p>}
          <p>{INSTRUCCIONES_INSTALAR}</p>
          <p>
            Datos: <a href="https://open-meteo.com/">Open-Meteo.com</a>
          </p>
          <p>
            <a href="/privacidad">{PRIVACIDAD.titulo}</a>
          </p>
        </footer>
      </main>
    </>
  );
}

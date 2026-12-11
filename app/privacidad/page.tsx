// /privacidad: qué datos guardamos y cómo borrarlos. Google Play exige una página así para
// publicar la app. Es estática: no consulta nada, así que se genera una vez en el build.
// Los textos viven en reglas.ts (PRIVACIDAD).

import type { Metadata } from "next";
import { COMPARTIR, PRIVACIDAD } from "../../src/config/reglas.ts";
import { CORREO_CONTACTO } from "../../src/config/sitio.ts";

export const metadata: Metadata = {
  title: `${PRIVACIDAD.titulo} · ${COMPARTIR.sitio}`,
};

export default function Privacidad() {
  return (
    <main className="privacidad">
      <h1>{PRIVACIDAD.titulo}</h1>
      <p className="actualizada">{PRIVACIDAD.actualizada}</p>
      <p>{PRIVACIDAD.intro}</p>

      <h2>{PRIVACIDAD.sinAlertasTitulo}</h2>
      <p>{PRIVACIDAD.sinAlertas}</p>

      <h2>{PRIVACIDAD.conAlertasTitulo}</h2>
      <p>{PRIVACIDAD.conAlertas}</p>
      <ul>
        {PRIVACIDAD.guardamos.map((texto) => (
          <li key={texto}>{texto}</li>
        ))}
      </ul>
      <p>{PRIVACIDAD.paraQue}</p>

      <h2>{PRIVACIDAD.bajaTitulo}</h2>
      <ul>
        {PRIVACIDAD.baja.map((texto) => (
          <li key={texto}>{texto}</li>
        ))}
      </ul>

      <h2>{PRIVACIDAD.tecnicosTitulo}</h2>
      <p>{PRIVACIDAD.tecnicos}</p>

      <h2>{PRIVACIDAD.fuentesTitulo}</h2>
      <p>{PRIVACIDAD.fuentes}</p>

      <h2>{PRIVACIDAD.contactoTitulo}</h2>
      <p>
        {PRIVACIDAD.contacto} <a href={`mailto:${CORREO_CONTACTO}`}>{CORREO_CONTACTO}</a>.
      </p>

      <p>
        <a href="/">{PRIVACIDAD.volver}</a>
      </p>
    </main>
  );
}

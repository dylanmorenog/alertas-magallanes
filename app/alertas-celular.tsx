"use client";

// Tarjeta "Alertas en este celular": activa o desactiva las notificaciones push.
//
// El servidor la manda en su estado "listo" (botón Activar). Al cargar, el celular decide
// el estado real: ya activadas, bloqueadas, iPhone sin instalar o navegador sin soporte.
// Así la página guardada sin señal sigue mostrando algo con sentido.

import { useEffect, useState } from "react";
import { base64urlABytes, esIOS, estadoAlertas, type EstadoAlertas } from "../src/lib/alertas-cliente.ts";
import { ALERTAS_CELULAR as T } from "../src/config/reglas.ts";

const RUTA = "/api/suscripciones";
const ESPERA_MAXIMA_MS = 15_000;

function enviar(metodo: "POST" | "DELETE", datos: unknown): Promise<Response> {
  return fetch(RUTA, {
    method: metodo,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(datos),
    signal: AbortSignal.timeout(ESPERA_MAXIMA_MS),
  });
}

// El service worker se registra al terminar de cargar la página (registrar-sw.tsx). Si
// alguien toca el botón muy rápido, se espera; si nunca llega (sin señal), se rinde.
function serviceWorkerListo(): Promise<ServiceWorkerRegistration> {
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, rechazar) => setTimeout(() => rechazar(new Error("sin service worker")), ESPERA_MAXIMA_MS)),
  ]);
}

async function suscripcionActual(): Promise<PushSubscription | null> {
  const registro = await navigator.serviceWorker.getRegistration();
  return (await registro?.pushManager.getSubscription()) ?? null;
}

export function AlertasCelular({ llavePublica }: { llavePublica: string }) {
  const [estado, setEstado] = useState<EstadoAlertas>("listo");
  const [ocupado, setOcupado] = useState<"activando" | "desactivando" | null>(null);
  const [mensaje, setMensaje] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const soportaPush = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
      const suscripcion = soportaPush ? await suscripcionActual().catch(() => null) : null;
      const nuevo = estadoAlertas({
        soportaPush,
        permiso: "Notification" in window ? Notification.permission : null,
        esIOS: esIOS(navigator.userAgent, navigator.maxTouchPoints),
        instalada:
          window.matchMedia("(display-mode: standalone)").matches ||
          (navigator as Navigator & { standalone?: boolean }).standalone === true,
        tieneSuscripcion: suscripcion !== null,
      });
      setEstado(nuevo);
      // Ya suscrito: se vuelve a mandar en silencio. Es idempotente y repara el caso en que
      // la base la haya perdido o el navegador haya cambiado sus llaves.
      if (nuevo === "activado" && suscripcion) enviar("POST", suscripcion.toJSON()).catch(() => {});
    })();
  }, []);

  async function activar() {
    setOcupado("activando");
    setMensaje(null);
    try {
      // Tiene que pedirse al tocar el botón: los navegadores ignoran la pregunta si no.
      const permiso = await Notification.requestPermission();
      if (permiso === "denied") return setEstado("bloqueado");
      if (permiso !== "granted") return setMensaje(T.sinRespuesta);

      const registro = await serviceWorkerListo();
      // Una suscripción vieja (por ejemplo, con otra llave) impediría crear la nueva.
      await (await registro.pushManager.getSubscription())?.unsubscribe();
      const suscripcion = await registro.pushManager.subscribe({
        userVisibleOnly: true, // promesa al navegador: cada aviso se muestra, nada en secreto
        applicationServerKey: base64urlABytes(llavePublica),
      });
      const respuesta = await enviar("POST", suscripcion.toJSON());
      if (!respuesta.ok) {
        // Sin guardarla en el servidor no llegarían avisos: mejor no dejarla a medias.
        await suscripcion.unsubscribe().catch(() => {});
        throw new Error(`el servidor respondió ${respuesta.status}`);
      }
      setEstado("activado");
    } catch (error) {
      console.error("No se pudieron activar las alertas:", error);
      setMensaje(T.error);
    } finally {
      setOcupado(null);
    }
  }

  async function desactivar() {
    setOcupado("desactivando");
    setMensaje(null);
    try {
      const suscripcion = await suscripcionActual();
      if (suscripcion) {
        // Primero en el servidor: /privacidad promete que los datos se borran al desactivar.
        // Si falla (sin señal), no se toca nada y se puede volver a intentar.
        const respuesta = await enviar("DELETE", { endpoint: suscripcion.endpoint });
        if (!respuesta.ok) throw new Error(`el servidor respondió ${respuesta.status}`);
        await suscripcion.unsubscribe();
      }
      setEstado("listo");
    } catch (error) {
      console.error("No se pudieron desactivar las alertas:", error);
      setMensaje(T.error);
    } finally {
      setOcupado(null);
    }
  }

  const aviso = mensaje && (
    <p className="alertas-mensaje" role="status">
      {mensaje}
    </p>
  );

  if (estado === "activado") {
    return (
      <section className="alertas alertas-activadas" aria-labelledby="alertas-titulo">
        <h2 id="alertas-titulo">
          <span className="alertas-palomita" aria-hidden="true">
            ✓
          </span>
          {T.activadas}
        </h2>
        <p>{T.activadasDetalle}</p>
        {aviso}
        <button type="button" className="boton-secundario" onClick={desactivar} disabled={ocupado !== null}>
          {ocupado === "desactivando" ? T.desactivando : T.desactivar}
        </button>
        <p className="alertas-pie">
          <a href="/privacidad">{T.queGuardamos}</a>
        </p>
      </section>
    );
  }

  if (estado === "bloqueado") {
    return (
      <section className="alertas alertas-gris" aria-labelledby="alertas-titulo">
        <h2 id="alertas-titulo">{T.bloqueadas}</h2>
        <p>{T.bloqueadasDetalle}</p>
        <p>{T.bloqueadasComo}</p>
      </section>
    );
  }

  if (estado === "iosSinInstalar") {
    return (
      <section className="alertas" aria-labelledby="alertas-titulo">
        <h2 id="alertas-titulo">{T.iphone}</h2>
        <p>{T.iphoneDetalle}</p>
        <ol>
          {T.iphonePasos.map((paso) => (
            <li key={paso}>{paso}</li>
          ))}
        </ol>
        <p className="alertas-pie">{T.iphoneVersion}</p>
      </section>
    );
  }

  if (estado === "noSoportado") {
    return (
      <section className="alertas alertas-gris" aria-labelledby="alertas-titulo">
        <h2 id="alertas-titulo">{T.noSoportado}</h2>
        <p>{T.noSoportadoDetalle}</p>
      </section>
    );
  }

  return (
    <section className="alertas" aria-labelledby="alertas-titulo">
      <h2 id="alertas-titulo">
        <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {T.titulo}
      </h2>
      <p>{T.explicacion}</p>
      {aviso}
      <button type="button" className="boton-principal" onClick={activar} disabled={ocupado !== null}>
        {ocupado === "activando" ? T.activando : T.activar}
      </button>
      <p className="alertas-pie">
        {T.puedesDesactivar} <a href="/privacidad">{T.queGuardamos}</a>
      </p>
    </section>
  );
}

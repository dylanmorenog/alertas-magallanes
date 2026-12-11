// Lógica del botón "Activar alertas en este celular" que no depende del navegador, para
// poder probarla con node:test. El componente (app/alertas-celular.tsx) lee el navegador y
// llama a estas funciones.

// Qué muestra la tarjeta (ver el mockup aprobado).
export type EstadoAlertas = "listo" | "activado" | "bloqueado" | "iosSinInstalar" | "noSoportado";

export type Entorno = {
  soportaPush: boolean; // hay service worker, PushManager y Notification
  permiso: "default" | "granted" | "denied" | null; // null si no hay Notification
  esIOS: boolean;
  instalada: boolean; // abierta desde la pantalla de inicio (o como app)
  tieneSuscripcion: boolean; // este navegador ya está suscrito
};

export function estadoAlertas(e: Entorno): EstadoAlertas {
  // En iPhone, Safari solo ofrece notificaciones a las páginas instaladas en la pantalla de
  // inicio; en una pestaña ni siquiera existe PushManager. Por eso se revisa antes que el
  // soporte: decir "este navegador no puede" sería falso, solo falta instalarla.
  if (e.esIOS && !e.instalada) return "iosSinInstalar";
  if (!e.soportaPush) return "noSoportado";
  if (e.permiso === "denied") return "bloqueado";
  if (e.permiso === "granted" && e.tieneSuscripcion) return "activado";
  return "listo";
}

// iPhone, iPod o iPad. Desde iPadOS 13 el iPad dice ser una Mac; se distingue porque una
// Mac no tiene pantalla táctil.
export function esIOS(userAgent: string, puntosTactiles: number): boolean {
  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && puntosTactiles > 1);
}

// base64url (sin relleno, con - y _) → bytes. atob existe en el navegador y en Node.
// Uint8Array<ArrayBuffer> (no SharedArrayBuffer): es lo que acepta applicationServerKey.
export function base64urlABytes(texto: string): Uint8Array<ArrayBuffer> {
  const base64 = texto.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(texto.length / 4) * 4, "=");
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

// La llave pública VAPID: un punto P-256 sin comprimir (65 bytes, empieza con 0x04), en
// base64url. Si la variable de entorno falta o está mal copiada, la tarjeta no se muestra:
// mejor sin botón que con uno que siempre falla.
export function llavePublicaValida(llave: string | undefined): llave is string {
  if (!llave || !/^[A-Za-z0-9_-]+$/.test(llave)) return false;
  try {
    const bytes = base64urlABytes(llave);
    return bytes.length === 65 && bytes[0] === 0x04;
  } catch {
    return false;
  }
}

// Tarjeta "Alertas en este celular" y página /privacidad.
//
// Chromium sin interfaz no puede suscribirse a un servicio push de verdad, así que en el
// flujo completo se reemplaza PushManager por uno falso y se intercepta /api/suscripciones.
// Lo que sí es real: la página, el componente, el permiso del navegador y el service worker.

import { createECDH, randomBytes } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { ALERTAS_CELULAR as T, AVISO_LEGAL, PRIVACIDAD } from "../src/config/reglas.ts";
import { CORREO_CONTACTO } from "../src/config/sitio.ts";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";

// Chromium sin interfaz siempre responde "denied" al permiso de notificaciones (aunque se
// le conceda), así que se simula como en un celular: empieza en "default" y, al pedirlo,
// la persona contesta `respuesta` ("granted" = tocó Permitir).
async function simularPermiso(page: Page, respuesta: NotificationPermission = "granted") {
  await page.addInitScript((respuesta) => {
    let permiso: NotificationPermission = "default";
    Object.defineProperty(Notification, "permission", { get: () => permiso });
    Notification.requestPermission = async () => (permiso = respuesta);
  }, respuesta);
}

// Contra un sitio desplegado (BASE_URL) la tarjeta solo aparece si Railway ya tiene la llave.
async function abrirConTarjeta(page: Page) {
  await page.goto("/");
  const tarjeta = page.locator(".alertas");
  if (process.env.BASE_URL && (await tarjeta.count()) === 0) test.skip(true, "el sitio aún no tiene VAPID_PUBLIC_KEY");
  return tarjeta;
}

test("la tarjeta va justo debajo del aviso legal, con su botón y el enlace a privacidad", async ({ page }) => {
  await simularPermiso(page);
  const tarjeta = await abrirConTarjeta(page);

  await expect(page.locator(".aviso-legal")).toHaveText(AVISO_LEGAL);
  await expect(page.locator(".aviso-legal + .alertas")).toBeVisible();
  await expect(tarjeta.getByRole("heading", { name: T.titulo })).toBeVisible();
  await expect(tarjeta.getByRole("button", { name: T.activar })).toBeEnabled();
  await expect(tarjeta.getByRole("link", { name: T.queGuardamos })).toHaveAttribute("href", "/privacidad");
});

test.describe("en iPhone, desde Safari", () => {
  test.use({ userAgent: IPHONE });

  test("explica que primero hay que instalarla", async ({ page }) => {
    const tarjeta = await abrirConTarjeta(page);
    await expect(tarjeta.getByRole("heading", { name: T.iphone })).toBeVisible();
    await expect(tarjeta.locator("ol li")).toHaveText(T.iphonePasos);
    await expect(tarjeta.getByRole("button")).toHaveCount(0);
  });
});

test("en un navegador sin push (como el de Facebook), lo dice en gris y sin botón", async ({ page }) => {
  await page.addInitScript(() => {
    delete (window as { PushManager?: unknown }).PushManager;
  });
  const tarjeta = await abrirConTarjeta(page);
  await expect(tarjeta.getByRole("heading", { name: T.noSoportado })).toBeVisible();
  await expect(tarjeta).toHaveClass(/alertas-gris/);
  await expect(tarjeta.getByRole("button")).toHaveCount(0);
});

test("con las notificaciones bloqueadas, explica cómo desbloquearlas", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(Notification, "permission", { get: () => "denied" });
  });
  const tarjeta = await abrirConTarjeta(page);
  await expect(tarjeta.getByRole("heading", { name: T.bloqueadas })).toBeVisible();
  await expect(tarjeta).toContainText(T.bloqueadasComo);
  await expect(tarjeta.getByRole("button")).toHaveCount(0);
});

// --- Flujo completo con un PushManager falso ---------------------------------------------

// Una suscripción con el formato real (llaves válidas), igual a la que daría Chrome.
const SUSCRIPCION = {
  endpoint: "https://fcm.googleapis.com/fcm/send/prueba-e2e",
  expirationTime: null,
  keys: {
    p256dh: createECDH("prime256v1").generateKeys().toString("base64url"),
    auth: randomBytes(16).toString("base64url"),
  },
};

type Pedido = { metodo: string; cuerpo: unknown };

async function prepararPushFalso(page: Page, respuestaServidor = 201) {
  await simularPermiso(page);
  await page.addInitScript((suscripcion) => {
    const w = window as unknown as Record<string, unknown>;
    let actual: unknown = null;
    PushManager.prototype.getSubscription = async () => actual as PushSubscription | null;
    PushManager.prototype.subscribe = async (opciones) => {
      w.__opciones = {
        userVisibleOnly: opciones?.userVisibleOnly,
        llave: Array.from(new Uint8Array(opciones?.applicationServerKey as ArrayBuffer)),
      };
      w.__desuscrita = false;
      actual = {
        endpoint: suscripcion.endpoint,
        toJSON: () => suscripcion,
        unsubscribe: async () => {
          actual = null;
          w.__desuscrita = true;
          return true;
        },
      };
      return actual as PushSubscription;
    };
  }, SUSCRIPCION);

  const pedidos: Pedido[] = [];
  await page.route("**/api/suscripciones", async (route) => {
    const pedido = route.request();
    pedidos.push({ metodo: pedido.method(), cuerpo: pedido.postDataJSON() });
    const status = pedido.method() === "POST" ? respuestaServidor : 200;
    await route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ ok: status < 300 }) });
  });
  return pedidos;
}

test("activar y desactivar: guarda la suscripción en el servidor y luego la borra", async ({ page }) => {
  const pedidos = await prepararPushFalso(page);
  const tarjeta = await abrirConTarjeta(page);

  await tarjeta.getByRole("button", { name: T.activar }).click();
  await expect(tarjeta.getByRole("heading", { name: T.activadas })).toBeVisible();
  await expect(tarjeta).toHaveClass(/alertas-activadas/);
  expect(pedidos).toEqual([{ metodo: "POST", cuerpo: SUSCRIPCION }]);

  // Se suscribió con la llave pública del servidor y prometiendo mostrar cada aviso.
  const opciones = await page.evaluate(() => (window as unknown as Record<string, unknown>).__opciones);
  expect(opciones).toEqual({
    userVisibleOnly: true,
    llave: [...Buffer.from(process.env.VAPID_PUBLIC_KEY_E2E!, "base64url")],
  });

  await tarjeta.getByRole("button", { name: T.desactivar }).click();
  await expect(tarjeta.getByRole("button", { name: T.activar })).toBeVisible();
  expect(pedidos[1]).toEqual({ metodo: "DELETE", cuerpo: { endpoint: SUSCRIPCION.endpoint } });
  expect(await page.evaluate(() => (window as unknown as Record<string, unknown>).__desuscrita)).toBe(true);
});

test("si el servidor falla al activar, avisa y no deja la suscripción a medias", async ({ page }) => {
  const pedidos = await prepararPushFalso(page, 503);
  const tarjeta = await abrirConTarjeta(page);

  await tarjeta.getByRole("button", { name: T.activar }).click();
  await expect(tarjeta.getByRole("status")).toHaveText(T.error);
  await expect(tarjeta.getByRole("button", { name: T.activar })).toBeEnabled();
  expect(pedidos.map((p) => p.metodo)).toEqual(["POST"]);
  expect(await page.evaluate(() => (window as unknown as Record<string, unknown>).__desuscrita)).toBe(true);
});

test("si la persona cierra la pregunta sin elegir, puede intentarlo otra vez", async ({ page }) => {
  await simularPermiso(page, "default");
  const tarjeta = await abrirConTarjeta(page);

  await tarjeta.getByRole("button", { name: T.activar }).click();
  await expect(tarjeta.getByRole("status")).toHaveText(T.sinRespuesta);
  await expect(tarjeta.getByRole("button", { name: T.activar })).toBeEnabled();
});

// --- /privacidad ---------------------------------------------------------------------------

test("/privacidad explica qué se guarda, cómo borrarlo y a quién escribir", async ({ page }) => {
  await page.goto("/");
  await page.locator("footer").getByRole("link", { name: PRIVACIDAD.titulo }).click();
  await expect(page).toHaveURL(/\/privacidad$/);

  await expect(page.getByRole("heading", { level: 1 })).toHaveText(PRIVACIDAD.titulo);
  for (const titulo of [PRIVACIDAD.conAlertasTitulo, PRIVACIDAD.bajaTitulo, PRIVACIDAD.contactoTitulo]) {
    await expect(page.getByRole("heading", { name: titulo })).toBeVisible();
  }
  await expect(page.getByRole("link", { name: CORREO_CONTACTO })).toHaveAttribute("href", `mailto:${CORREO_CONTACTO}`);
  await expect(page.getByRole("link", { name: PRIVACIDAD.volver })).toHaveAttribute("href", "/");
});

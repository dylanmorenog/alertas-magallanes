// Digital Asset Links: /.well-known/assetlinks.json le dice a Android que la app y este sitio
// son del mismo dueño. Si falta, redirige o trae otra huella, la app sigue abriendo, pero con
// la barra de la dirección arriba y sin poder mostrar las notificaciones como propias.
//
// Funciona en local y contra el sitio desplegado (BASE_URL).

import { expect, test } from "@playwright/test";

// Huellas SHA-256 de los certificados que firman la app. Son públicas: cualquiera puede
// sacarlas del APK. Van escritas también aquí, y no leídas del archivo, para que la prueba
// falle si alguien cambia o borra una por error.
const HUELLAS = {
  // Google Play vuelve a firmar la app con esta llave: es la de quien la instala desde Play.
  googlePlay: "40:E6:AE:80:B0:1C:5A:A2:76:59:1D:2F:3C:F2:8B:C2:72:96:1E:CE:8F:6A:7A:B5:DC:7C:D7:8C:7F:49:AD:FA",
  // Llave de subida: es la del APK que sale de `bubblewrap build` y se instala a mano.
  subida: "C3:C3:6D:7D:57:EC:2B:E9:CC:C8:34:E3:E8:CF:D6:3C:69:C0:65:C0:77:C9:D3:8C:C2:CB:7D:54:26:35:80:06",
};

test("assetlinks.json responde 200, en JSON y sin redirecciones, con las dos huellas", async ({ request }) => {
  // maxRedirects: 0 → si hubiera una redirección, aquí llegaría el 3xx en vez de seguirla.
  // Android no sigue redirecciones al verificar este archivo.
  const respuesta = await request.get("/.well-known/assetlinks.json", { maxRedirects: 0 });
  expect(respuesta.status()).toBe(200);
  expect(respuesta.headers()["content-type"]).toMatch(/^application\/json\b/);

  expect(await respuesta.json()).toEqual([
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: "mx.alertasmagallanes.app",
        sha256_cert_fingerprints: [HUELLAS.googlePlay, HUELLAS.subida],
      },
    },
  ]);
});

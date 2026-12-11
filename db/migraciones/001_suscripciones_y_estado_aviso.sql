-- Suscripciones a las notificaciones push y estado del último aviso.
--
-- Una migración se aplica una sola vez (scripts/migrar.ts lo anota en la tabla
-- `migraciones`). Para cambiar algo después, se agrega una migración nueva (002_...);
-- esta no se edita.

-- Un celular (en realidad, un navegador o la app) suscrito. Es TODO lo que se guarda:
-- ni nombre, ni teléfono, ni ubicación.
-- - endpoint: la dirección del servicio de notificaciones del celular (de Google, Apple o
--   Mozilla) a la que se mandan los avisos. Identifica la suscripción: no se repite.
-- - p256dh y auth: las llaves públicas del navegador para cifrar el mensaje; solo ese
--   navegador puede leerlo.
CREATE TABLE suscripciones (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  endpoint  text NOT NULL UNIQUE CHECK (char_length(endpoint) <= 2048),
  p256dh    text NOT NULL CHECK (char_length(p256dh) <= 256),
  auth      text NOT NULL CHECK (char_length(auth) <= 64),
  creada_en timestamptz NOT NULL DEFAULT now()
);

-- Estado de los avisos entre una corrida del cron y la siguiente (ver src/lib/avisos.ts).
-- Una sola fila: el CHECK impide que haya otra.
CREATE TABLE estado_aviso (
  id               smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  en_rojo          boolean NOT NULL DEFAULT false,
  salio_de_rojo_en timestamptz,
  ultimo_aviso_en  timestamptz,
  actualizado_en   timestamptz NOT NULL DEFAULT now()
);

-- La fila empieza como ESTADO_INICIAL: nunca se ha avisado.
INSERT INTO estado_aviso (id) VALUES (1);

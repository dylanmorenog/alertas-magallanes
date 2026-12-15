// Reglas y textos que se van a validar con la comunidad.
// Todo lo ajustable vive aquí: cambiar una regla no debería requerir tocar la lógica.
// Al ajustar tras validar, cambia los umbrales O los textos, no los dos a la vez,
// para saber qué cambio tuvo efecto.

import type { Reglas, Variable } from "../lib/semaforo.ts";

export const PREGUNTA = "¿Viene mal tiempo a Magallanes?";

// Descripción del sitio: pestaña del navegador, app instalada y, en el paso 5b, la vista
// previa al compartir. No menciona ningún pronóstico para que nunca quede desactualizada.
export const DESCRIPCION_SITIO =
  "Pronóstico de lluvia y viento de 5 días para Sánchez Magallanes, Tabasco, " +
  "para preparar tu casa a tiempo.";

// Vista previa al compartir (paso 5b). Estática a propósito: Facebook guarda la vista previa
// en caché, y una que mostrara el pronóstico podría enseñar un color viejo. Ningún texto de
// aquí puede mencionar el estado del tiempo (una prueba lo revisa).
export const COMPARTIR = {
  sitio: "Alertas Magallanes",
  subtitulo: "Pronóstico de lluvia y viento de 5 días · Sánchez Magallanes, Tabasco",
  textoAlternativo:
    "Alertas Magallanes: un semáforo con sus tres luces y la pregunta " +
    "«¿Viene mal tiempo a Magallanes?». Pronóstico de 5 días para Sánchez Magallanes, Tabasco.",
};

// Encabezados y etiquetas de la página.
export const PAGINA = {
  actualizado: (momento: string) => `Actualizado: ${momento}.`,
  queHacer: "Qué hacer",
  masConsejos: (cuantos: number) => `Más consejos (${cuantos})`,
  diaPorDia: "Día por día",
  puedeCambiar: "puede cambiar",
  emergencias: "Emergencias",
  // Franja fija mientras se usan datos de ejemplo (solo en desarrollo).
  franjaEjemplo: (escenario: string) => `DATOS DE EJEMPLO («${escenario}»). No es un pronóstico real.`,
};

// Días que suma la lluvia acumulada (el día y los anteriores). Candidato a ajustarse
// cuando se valide contra fechas de inundaciones reales.
export const DIAS_LLUVIA_ACUMULADA = 3;

// Hoy y los días siguientes que se consideran confiables; los demás "pueden cambiar".
export const DIAS_MAS_CONFIABLES = 3;

// mueveElColor: false → la variable se muestra como dato, pero no cuenta para el color.
// porValidar: true → umbral provisional; la página lo marca como "en prueba".
export const UMBRALES: Reglas = {
  lluvia: { amarillo: 50, rojo: 100, unidad: "mm", mueveElColor: true, porValidar: false },
  // Validar con la API histórica de Open-Meteo contra fechas de inundaciones del pueblo.
  lluvia3d: { amarillo: 100, rojo: 200, unidad: "mm", mueveElColor: true, porValidar: true },
  rachas: { amarillo: 50, rojo: 70, unidad: "km/h", mueveElColor: true, porValidar: false },
  // Dato secundario: cambiar mueveElColor a false para que solo se muestre.
  olas: { amarillo: 1.5, rojo: 2.5, unidad: "m", mueveElColor: true, porValidar: false },
};

// Clasificación de la lluvia acumulada en 24 horas. Cada categoría empieza en "más de"
// su límite: 25 mm exactos todavía son "lluvia" y 25.1 mm ya son "lluvia fuerte".
export const ESCALA_LLUVIA_24H = {
  fuente:
    "Secretaría de Marina, 'Clasificación de la precipitación acumulada en 24 horas para " +
    "pronósticos a corto y mediano plazo (24 a 96 horas)'; cita como fuente al Servicio " +
    "Meteorológico Nacional. Los avisos actuales del SMN usan los mismos rangos.",
  url: "https://meteorologia.semar.gob.mx/LLUVIA_SEMAR.pdf",
  fechaDocumento: "2015-06-10", // según los metadatos del PDF
  verificadoEl: "2026-11-05",
  categorias: [
    { masDe: 0, nombre: "lluvia" },
    { masDe: 25, nombre: "lluvia fuerte" },
    { masDe: 50, nombre: "lluvia muy fuerte" },
    { masDe: 75, nombre: "lluvia intensa" },
    { masDe: 150, nombre: "lluvia torrencial" },
    { masDe: 250, nombre: "lluvia extraordinaria" },
  ],
};

// Cómo se nombra cada variable en "faltan datos de ...".
export const NOMBRES: Record<Variable, string> = {
  lluvia: "lluvia",
  lluvia3d: "lluvia de 3 días",
  rachas: "rachas de viento",
  olas: "olas",
};

// Cómo se nombra cada variable en "Sin alertas de ...". La lluvia de un día y la de
// 3 días se dicen igual: para la gente las dos son "lluvia".
export const NOMBRES_SIN_ALERTA: Record<Variable, string> = {
  lluvia: "lluvia",
  lluvia3d: "lluvia",
  rachas: "viento",
  olas: "olas",
};

// Motivo bajo el encabezado, con el valor más alto entre los días con alerta: "Olas de hasta
// 1.5 m en el mar hoy." Concreto y tranquilo; nunca dice "mal tiempo" (una prueba lo revisa),
// porque en amarillo esa frase alarmaría por condiciones que solo piden precaución.
// `valor` ya viene formateado.
export const MOTIVO: Record<Variable, (valor: string) => string> = {
  lluvia: (valor) => `lluvia de hasta ${valor} mm`,
  lluvia3d: (valor) => `lluvia acumulada de hasta ${valor} mm en ${DIAS_LLUVIA_ACUMULADA} días`,
  rachas: (valor) => `rachas de viento de hasta ${valor} km/h`,
  olas: (valor) => `olas de hasta ${valor} m en el mar`,
};

export type ContextoFrase = { valor: string; delDia: string; categoria: string | null };

// Explicación sencilla de una razón; `valor` ya viene formateado.
export const FRASES: Record<Variable, (c: ContextoFrase) => string> = {
  lluvia: ({ valor, categoria }) => `${mayuscula(categoria ?? "lluvia")}: ${valor} mm en el día`,
  lluvia3d: ({ valor, delDia }) =>
    `Lluvia ${delDia} y los ${DIAS_LLUVIA_ACUMULADA - 1} días anteriores: ${valor} mm`,
  rachas: ({ valor }) => `Rachas de viento de hasta ${valor} km/h`,
  olas: ({ valor }) => `Olas de hasta ${valor} m en el mar`,
};

function mayuscula(texto: string): string {
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

export const PALABRA_NIVEL = { amarillo: "precaución", rojo: "peligro" };

export const TEXTO_EN_PRUEBA = "umbral en prueba";

// Nota al pie con los umbrales provisionales; `detalle` ya viene armado por variable.
export const NOTA_EN_PRUEBA = (detalle: string) =>
  `Umbrales en prueba: ${detalle}. Se ajustarán con datos de inundaciones reales del pueblo.`;

const PUEDE_CAMBIAR = "(puede cambiar)";

// Respuesta grande a la PREGUNTA, según el nivel más alto de los próximos días.
// "Sí, viene mal tiempo" se reserva para el rojo en los días confiables, para que la gente
// confíe en él cuando de verdad importa; el amarillo no alarma ("Precaución") y nunca dice
// "mal tiempo". En oraciones normales, no en mayúsculas: se leen mejor y no suenan a grito.
//
// rojo, rojoPosible y sinDatos son el contrato con los monitores de UptimeRobot, que buscan
// estos textos exactos para avisar cuándo publicar en Facebook y cuándo no hay datos. Si
// cambian, hay que actualizar los monitores (src/lib/monitores.test.ts falla para recordarlo).
export const RESPUESTA_GENERAL = {
  rojo: "Sí, viene mal tiempo",
  rojoPosible: "Posible mal tiempo", // rojo solo en los días que pueden cambiar
  amarillo: "Precaución",
  verde: "No, no se espera mal tiempo",
  // Neutral a propósito: cuando falta información no debe sonar tranquilizador.
  verdeIncompleto: "Sin alertas con los datos disponibles",
  sinDatos: "No sabemos",
  // Motivo del rojo: solo lo que está en rojo y cuándo es lo peor, en una o dos líneas;
  // el detalle (con números) queda en "Día por día". "Muy fuerte", como en el mensaje.
  enRojo: (que: string, plural: boolean) => `${que} ${plural ? "muy fuertes" : "muy fuerte"}`,
  loPeor: (cuando: string) => `lo peor, ${cuando}`,
  sinAlertas: (variables: string, dias: number) => `Sin alertas de ${variables} en los próximos ${dias} días.`,
  sinDatosDetalle: "No hay datos del pronóstico; revisa los avisos de Protección Civil.",
  puedeCambiar: PUEDE_CAMBIAR,
  // Cuando los días que pueden cambiar también traen alerta, pero no peor:
  // "seguir" si empieza justo al día siguiente; "volver" si hay un día tranquilo de por medio.
  podriaSeguir: (dias: string) => `Podría seguir ${dias} ${PUEDE_CAMBIAR}.`,
  podriaVolver: (dias: string) => `Podría volver ${dias} ${PUEDE_CAMBIAR}.`,
};

// Etiqueta de cada día en la lista de próximos días.
export const NIVELES_DIA = {
  verde: "Sin alertas",
  amarillo: "Precaución",
  rojo: "Peligro",
  sinDatos: "Sin datos",
};

export const FALTAN_DATOS = (faltan: string) => `Faltan datos de ${faltan}.`;
// En el resumen general, agrupado por días: "Faltan datos de olas para el sábado 8 y el domingo 9."
export const FALTAN_DATOS_PARA = (faltan: string, dias: string) => `Faltan datos de ${faltan} para ${dias}.`;
export const SIN_DATOS_PARA = (dias: string) => `No hay datos para ${dias}.`;
// En un día con alerta, lo que falta solo podría empeorar el color.
export const FALTAN_DATOS_PODRIA_SER_PEOR = (faltan: string) =>
  `Faltan datos de ${faltan}; podría ser peor.`;

// En la página, este consejo enlaza a la sección de emergencias.
export const CONSEJO_EMERGENCIAS = "Ten a la mano los números de emergencia.";
// Los usan la página y el mensaje de Facebook: escritos una sola vez.
export const CONSEJO_NO_CRUCES = "No cruces calles ni arroyos con corriente, aunque parezcan poco profundos.";
export const CONSEJO_CELULARES = "Carga celulares y baterías.";

// Qué hacer, según el tipo de alerta. Se muestran como máximo `maximo` consejos; el resto
// queda en "Más consejos" (en la página) y no va en el mensaje de Facebook.
// El ORDEN de cada lista es la prioridad: para ajustarla tras validar con la comunidad,
// basta con reordenar.
// Las olas no tienen consejos propios todavía: faltan recomendaciones validadas para
// quienes viven cerca de la playa.
export const QUE_HACER = {
  maximo: 5,
  lluvia: [
    "Limpia desagües y canaletas.",
    "Sube del piso documentos, medicinas y aparatos; guarda los documentos en bolsas cerradas.",
    CONSEJO_NO_CRUCES,
    "Si tu casa se inunda seguido, platica con tu familia a dónde irían.",
  ],
  viento: [
    "Asegura techos, láminas y objetos sueltos que el viento pueda levantar.",
    "Aléjate de árboles, postes y cables.",
  ],
  // Útiles con cualquier alerta: ocupan los lugares que dejen libres los de arriba.
  generales: ["Ten agua potable, comida que no se eche a perder, linterna y pilas."],
  // Siempre visibles con cualquier alerta (los pide el SPEC). Van al final de la lista.
  siempre: [CONSEJO_CELULARES, CONSEJO_EMERGENCIAS],
};

// Mensaje para Facebook. Solo se publica con alerta roja, para que la gente no se acostumbre
// a leer avisos (de buen tiempo o de simple precaución) y deje de leer los de mal tiempo.
// El amarillo se ve en la página, pero no se publica.
// Lenguaje sencillo: sin números ni palabras técnicas (una prueba lo revisa). Los números
// se quedan en la página, que es el enlace del mensaje.
export const MENSAJE = {
  lugar: "a Magallanes",
  // Segunda línea: cuándo es lo peor, con día y fecha.
  loPeor: (cuando: string, que: string) => `Lo peor: ${cuando}. ${que}.`,
  // Cuando la alerta solo está en los días que pueden cambiar.
  podriaVenir: (cuando: string, que: string) => `Podría venir ${cuando} ${PUEDE_CAMBIAR}. ${que}.`,
  queHacer: "Qué hacer:",
  emergencias: "Emergencias: 911",
  enlace: "Más información:",
  enlacePendiente: "[ENLACE PENDIENTE: no publicar sin el enlace]",
  // Hora del pronóstico y aviso legal en una sola línea.
  // "de la 1:20 p.m." pero "de las 7:20 p.m.".
  pie: (hora: string, fecha: string) =>
    `Pronóstico de ${hora.startsWith("1:") ? "la" : "las"} ${hora} del ${fecha}. ` +
    "Es informativo: no sustituye los avisos de Protección Civil.",
  // Open-Meteo exige atribución (licencia CC BY 4.0).
  atribucion: "Datos: Open-Meteo.com",
  // Lo dicen igual el script (npm run mensaje) y la página /mensaje.
  sinAlerta: "Sin alerta roja: hoy no se publica.",
};

// Cómo se dice cada alerta en el mensaje: consecuencias, no números.
// La lluvia de varios días se dice por lo que provoca (inundaciones), no por su nombre.
export const COMO_SE_DICE: Record<"lluvia" | "viento" | "olas" | "inundacion", Record<"amarillo" | "rojo", string>> = {
  lluvia: { amarillo: "lluvia fuerte", rojo: "lluvia muy fuerte" },
  viento: { amarillo: "viento fuerte", rojo: "viento muy fuerte" },
  olas: { amarillo: "mar picado", rojo: "mar muy picado" },
  inundacion: { amarillo: "se pueden inundar calles", rojo: "se pueden inundar calles y casas" },
};

// Consejos del mensaje: menos y más cortos que en la página (la página no cambia).
// Los tipos de alerta se turnan (lluvia, viento) tomando de cada lista en orden; la lluvia
// va primero y su lista empieza con "No cruces…", así que ese consejo siempre sale cuando la
// alerta es por lluvia. Si sobra lugar, los generales. "Carga celulares" siempre al final.
// Los números de emergencia no van: el mensaje ya trae el 911.
export const CONSEJOS_MENSAJE = {
  maximo: 4,
  lluvia: [CONSEJO_NO_CRUCES, "Sube del piso documentos, medicinas y aparatos.", "Limpia desagües y canaletas."],
  viento: QUE_HACER.viento,
  generales: QUE_HACER.generales,
  alFinal: CONSEJO_CELULARES,
};

// Página /mensaje, para copiar el mensaje desde el celular. No aparece en buscadores.
export const PAGINA_MENSAJE = {
  titulo: "Mensaje para Facebook",
  instrucciones: "Toca el botón para copiarlo y pégalo en Facebook.",
  datosDe: (momento: string) => `Datos del ${momento}.`,
  copiar: "Copiar mensaje",
  copiado: "Copiado",
  aMano: "No se pudo copiar solo. Mantén presionado el texto y elige «Copiar».",
  sinAlertaDetalle: "La respuesta de la página ahora es:",
  verPagina: "Ver la página",
};

export const NOTA_OLAS ="Olas: pronóstico en el mar, frente a la costa. No incluye la laguna.";

// Va arriba, justo debajo de la hora de actualización, para que se vea sin bajar.
export const AVISO_LEGAL =
  "Página informativa: no sustituye los avisos de Protección Civil ni de Capitanía de Puerto.";

// A partir de cuántas horas se advierte que el pronóstico es viejo.
// Con el monitor externo (UptimeRobot cada 5 minutos) y revalidate de 25 minutos, nadie
// debería ver una página de más de ~30 minutos. Si pasa de 1 hora es porque la
// regeneración falló (por ejemplo, Open-Meteo no respondió y Next siguió sirviendo la
// última versión buena) o porque es una copia guardada sin señal. El monitor no puede
// detectar eso: este aviso es lo que se lo dice a la gente.
export const HORAS_PRONOSTICO_VIEJO = 1;

// Al abrir sin señal una copia guardada de otro día. `fecha` ya viene formateada.
export const AVISO_DIA_ANTERIOR = (fecha: string) =>
  `Este pronóstico es del ${fecha}, no de hoy. No sabemos cómo están las condiciones hoy: ` +
  "vuelve a cargar la página cuando tengas señal.";

export const INSTRUCCIONES_INSTALAR =
  "Instálala en tu celular: en Android, menú ⋮ → Instalar app. En iPhone, Compartir → Agregar a inicio.";

export const AVISO_PRONOSTICO_VIEJO =
  `Este pronóstico tiene más de ${HORAS_PRONOSTICO_VIEJO === 1 ? "una hora" : `${HORAS_PRONOSTICO_VIEJO} horas`} ` +
  "y puede haber cambiado. Vuelve a cargar la página cuando tengas señal.";

// Mediciones de la estación mareográfica de la UNAM (estación 37, muelle de Sánchez
// Magallanes). Por ahora SOLO informan: no mueven el color ni cambian el mensaje de
// Facebook. Cada archivo es un CSV con ~5 días de lecturas, horas en UTC.
export const URLS_UNAM = {
  metros: "https://www.mareografico.unam.mx/estaciones/grdata/data-37_metros.csv", // nivel del mar, cada minuto
  metrosxsegundo: "https://www.mareografico.unam.mx/estaciones/grdata/data-37_metrosxsegundo.csv", // viento, cada 10 min
  grados: "https://www.mareografico.unam.mx/estaciones/grdata/data-37_grados.csv", // dirección del viento
  hectopascales: "https://www.mareografico.unam.mx/estaciones/grdata/data-37_hectopascales.csv", // presión
  milimetros: "https://www.mareografico.unam.mx/estaciones/grdata/data-37_milimetros.csv", // lluvia
} as const;

// Si el último dato de un archivo tiene más de esto al descargarlo, no se muestra:
// "ahora en el muelle" no puede ser una lectura de hace horas.
export const MINUTOS_SIN_DATOS_RECIENTES = 60;
// El nivel del mar se promedia en esta ventana para suavizar las olas y el ruido del sensor.
export const MINUTOS_PROMEDIO_MAR = 30;
// Racha más fuerte de las últimas horas (no solo la última lectura, que puede tocar en calma).
export const HORAS_RACHA_MAX = 3;
// La presión que baja rápido anuncia mal tiempo; se compara con la de hace este tiempo.
export const HORAS_CAMBIO_PRESION = 24;

// Textos de la sección. Ninguno puede contener los textos que vigilan los monitores de
// UptimeRobot (una prueba lo revisa).
export const MUELLE = {
  titulo: "Ahora en el muelle (medido por la UNAM)",
  // Sin punto final: la hora ya termina en "a.m." o "p.m." (ver hora12).
  medidoA: (hora: string) => `Medido a las ${hora}`,
  sinDatosRecientes: "Sin datos recientes de la estación",
  // Para que nadie piense que el color de arriba ya tomó en cuenta estas mediciones.
  soloInforma: "Estas mediciones no cambian la respuesta de arriba, que sale del pronóstico.",
  sinDato: "sin dato",
  viento: "Viento",
  vientoDel: (rumbo: string) => `del ${rumbo}`, // de dónde viene
  racha: `Racha más fuerte (últimas ${HORAS_RACHA_MAX} h)`,
  presion: `Presión (cambio en ${HORAS_CAMBIO_PRESION} h)`,
  presionCambio: (hpa: string, subio: boolean) => `${subio ? "subió" : "bajó"} ${hpa} hPa`,
  presionIgual: "sin cambio",
  lluvia: "Lluvia de hoy",
  mar: "Nivel del mar",
  marDiferencia: (cm: string, alto: boolean) => `${cm} cm más ${alto ? "alto" : "bajo"} que la marea pronosticada`,
  marIgual: "igual a la marea pronosticada",
  // Se muestra como "Datos: <enlace>Servicio Mareográfico…</enlace>", igual que Open-Meteo.
  credito: {
    prefijo: "Datos:",
    nombre: "Servicio Mareográfico Nacional, Instituto de Geofísica, UNAM",
    url: "https://www.mareografico.unam.mx/",
  },
};

// Notificaciones push. Se avisa UNA vez, cuando la respuesta general pasa a "Sí, viene mal
// tiempo" (rojo confiable). "Posible mal tiempo" no avisa: es rojo solo en los días que
// pueden cambiar, y avisar de algo que puede no pasar enseña a ignorar las alertas.
//
// Antirrebote: el pronóstico se recalcula cada 15 minutos y puede bajar a amarillo y volver
// a rojo varias veces el mismo día. Si el rojo se fue y volvió en menos de estas horas, no
// se avisa otra vez: es el mismo mal tiempo.
export const HORAS_ANTIRREBOTE = 6;

// Ninguno puede contener los textos que vigilan los monitores de UptimeRobot (una prueba
// lo revisa): si el botón o la página de privacidad los mostraran, el monitor se activaría.
export const AVISO_PUSH = {
  titulo: "Alerta roja en Magallanes",
  // Va después del motivo de la página ("Olas muy fuertes; lo peor, hoy.").
  tocaParaVer: "Toca para ver qué hacer.",
};

// Aviso de prueba (MODO_AVISOS=prueba:ID, ver src/lib/notificar.ts). Tiene que notarse a la
// primera que no es una alerta, por si lo ve alguien más en ese celular.
export const AVISO_PUSH_PRUEBA = {
  titulo: "Prueba de Alertas Magallanes",
  cuerpo: "Es solo una prueba en este celular. Así te van a llegar las alertas.",
};

// Cuánto guarda el servicio de notificaciones un aviso que no pudo entregar (celular
// apagado o sin señal). Pasado ese tiempo lo descarta: una alerta de ayer que llega hoy
// confunde más de lo que ayuda.
export const HORAS_VIDA_AVISO = 6;

// Tarjeta "Alertas en este celular" (debajo del aviso legal). Un texto por estado; ver el
// mockup aprobado. Ninguno puede contener los textos que vigila UptimeRobot.
export const ALERTAS_CELULAR = {
  titulo: "Alertas en este celular",
  explicacion: "Te avisamos con una notificación solo cuando venga mal tiempo fuerte (alerta roja). Nada más.",
  activar: "Activar alertas en este celular",
  activando: "Activando…",
  puedesDesactivar: "Puedes desactivarlas cuando quieras.",
  queGuardamos: "Qué guardamos",
  activadas: "Alertas activadas en este celular",
  activadasDetalle: "Te avisaremos cuando venga mal tiempo fuerte.",
  desactivar: "Desactivar alertas",
  desactivando: "Desactivando…",
  bloqueadas: "Las notificaciones están bloqueadas",
  bloqueadasDetalle: "Así no te pueden llegar las alertas. La página sigue funcionando igual.",
  bloqueadasComo:
    "Para activarlas: toca el candado junto a la dirección → Permisos → Notificaciones → Permitir. Luego vuelve a cargar la página.",
  iphone: "En iPhone, primero instálala",
  iphoneDetalle: "Apple solo deja recibir alertas si la página está en tu pantalla de inicio:",
  iphonePasos: [
    "Toca Compartir (el cuadro con la flecha).",
    "Elige Agregar a inicio.",
    "Ábrela desde ese ícono y toca Activar alertas.",
  ],
  iphoneVersion: "Necesita iOS 16.4 o más nuevo.",
  noSoportado: "Este navegador no puede recibir alertas",
  noSoportadoDetalle: "Pasa al abrir la página desde Facebook o Messenger. Ábrela en Chrome y actívalas ahí.",
  // Si alguien cierra la pregunta del celular sin elegir: se puede volver a intentar.
  sinRespuesta: "No elegiste «Permitir». Puedes intentarlo otra vez.",
  error: "No se pudo completar. Revisa tu señal e intenta otra vez.",
};

// Sección "Fuentes y aviso" de la página principal. Google Play rechazó la app por
// "afirmaciones engañosas": pide enlazar las fuentes oficiales y aclarar que no somos una
// entidad de gobierno. /privacidad enlaza aquí con `#${FUENTES_Y_AVISO.id}`.
// Ningún texto puede contener los que vigila UptimeRobot (una prueba lo revisa).
export const FUENTES_Y_AVISO = {
  id: "fuentes",
  titulo: "Fuentes y aviso",
  independiente:
    "Alertas Magallanes es un proyecto independiente. No está afiliada ni representa a ninguna entidad de gobierno, a la UNAM, al Servicio Meteorológico Nacional, a Protección Civil ni a Capitanía de Puerto. No sustituye sus avisos oficiales.",
  fuentes: [
    { para: "Pronóstico del tiempo y del mar:", nombre: "Open-Meteo", url: "https://open-meteo.com" },
    {
      para: "Mediciones del muelle:",
      nombre: "estación 37 de la UNAM",
      url: "https://www.mareografico.unam.mx/estaciones/?estacion=37",
    },
    {
      para: "Avisos oficiales:",
      nombre: "Servicio Meteorológico Nacional (SMN)",
      url: "https://smn.conagua.gob.mx",
    },
  ],
};

// Página /privacidad (Google Play la exige). Lenguaje sencillo, sin términos legales.
export const PRIVACIDAD = {
  titulo: "Privacidad",
  actualizada: "Última actualización: 14 de diciembre de 2026.",
  intro:
    "Alertas Magallanes es una página informativa sobre el mal tiempo en Sánchez Magallanes, Tabasco. Aquí explicamos qué datos guardamos y cómo borrarlos.",
  sinAlertasTitulo: "Si solo ves la página",
  sinAlertas:
    "No guardamos nada tuyo. No pedimos nombre, teléfono, correo ni ubicación, no usamos cookies y no hay publicidad ni herramientas que sigan lo que haces.",
  conAlertasTitulo: "Si activas las alertas",
  conAlertas: "Para poder mandarte la notificación guardamos solo esto:",
  guardamos: [
    "La dirección de notificaciones de tu celular. La crea el servicio de notificaciones de tu navegador (de Google, Apple, Mozilla o Microsoft) y no dice quién eres.",
    "Dos llaves que sirven para cifrar el aviso, para que solo tu celular pueda leerlo.",
    "La fecha en que activaste las alertas.",
  ],
  paraQue:
    "Lo usamos solo para mandarte el aviso cuando venga mal tiempo fuerte. No lo vendemos ni lo compartimos con nadie.",
  comoLlega:
    "Para que llegue, el aviso pasa por ese mismo servicio de notificaciones, cifrado: solo tu celular puede leerlo.",
  cuantoTiempo:
    "Se guarda en una base de datos en Railway (el servicio donde vive la página) mientras tengas las alertas activadas.",
  bajaTitulo: "Cómo darte de baja",
  baja: [
    "En la página, toca «Desactivar alertas». Tus datos se borran en ese momento.",
    "O quita el permiso de notificaciones en los ajustes del celular, o desinstala la app. En ese caso se borran la próxima vez que intentemos mandar un aviso, cuando el servicio de notificaciones nos diga que ya no existe la suscripción.",
  ],
  tecnicosTitulo: "Datos técnicos",
  tecnicos:
    "El servicio donde vive la página (Railway) puede guardar por un tiempo registros técnicos de las visitas, como la dirección IP, para funcionar y protegerse de ataques. Nosotros no los usamos para nada más.",
  fuentesTitulo: "De dónde salen los datos del tiempo",
  fuentes:
    "El pronóstico viene de Open-Meteo y las mediciones del muelle, del Servicio Mareográfico Nacional (UNAM). Para consultarlos no mandamos ningún dato tuyo.",
  contactoTitulo: "Contacto",
  contacto: "Si tienes dudas o quieres que borremos tus datos, escríbenos a",
  volver: "Volver a la página",
};

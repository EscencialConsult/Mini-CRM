// Prueba la lógica de la pantalla de difusiones (sin red ni base de datos):
//   node scripts/probar-difusiones.mjs
import assert from "node:assert/strict";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const raiz = join(import.meta.dirname, "..");
const L = await import(
  pathToFileURL(
    join(raiz, "src", "components", "crm", "difusiones", "logica.ts"),
  ).href
);

const casos = [
  [
    "normalizarNombre ignora mayúsculas, tildes y espacios dobles",
    () => {
      assert.equal(
        L.normalizarNombre("  Acepta   WHATSAPP "),
        "acepta whatsapp",
      );
      assert.equal(L.normalizarNombre("Sí Acepta"), "si acepta");
      assert.equal(L.normalizarNombre(L.ETIQUETA_ACEPTA), "acepta whatsapp");
    },
  ],
  [
    "campoSugerido: nombre, apellido, empresa y el resto como texto",
    () => {
      assert.equal(L.campoSugerido("nombre").campo, "nombre");
      assert.equal(L.campoSugerido("nombre_cliente").campo, "nombre");
      assert.equal(L.campoSugerido("apellido").campo, "apellido");
      assert.equal(L.campoSugerido("empresa").campo, "razon_social");
      assert.equal(L.campoSugerido("descuento").campo, "texto");
    },
  ],
  [
    "armarParametros con campos del cliente",
    () => {
      const r = L.armarParametros(["nombre"], {
        nombre: { campo: "nombre", texto: "" },
      });
      assert.deepEqual(r, {
        parametros: [{ parameter_name: "nombre", campo: "nombre" }],
      });
    },
  ],
  [
    "armarParametros usa la sugerencia si no se configuró",
    () => {
      assert.deepEqual(L.armarParametros(["nombre"], {}), {
        parametros: [{ parameter_name: "nombre", campo: "nombre" }],
      });
    },
  ],
  [
    "un texto fijo vacío es un error; con texto, se manda recortado",
    () => {
      const vacio = L.armarParametros(["oferta"], {
        oferta: { campo: "texto", texto: "  " },
      });
      assert.match(vacio.error, /oferta/);
      const ok = L.armarParametros(["oferta"], {
        oferta: { campo: "texto", texto: " 20% off " },
      });
      assert.deepEqual(ok, {
        parametros: [{ parameter_name: "oferta", texto: "20% off" }],
      });
    },
  ],
  [
    "una plantilla sin variables no pide nada",
    () => {
      assert.deepEqual(L.armarParametros([], {}), { parametros: [] });
    },
  ],
  [
    "vistaPrevia reemplaza las variables conocidas y deja las otras",
    () => {
      assert.equal(
        L.vistaPrevia("Hola {{nombre}}, tenés {{ oferta }} y {{otra}}", {
          nombre: "Ana",
          oferta: "20%",
        }),
        "Hola Ana, tenés 20% y {{otra}}",
      );
    },
  ],
  [
    "resumenExcluidos ordena por cantidad y traduce el motivo",
    () => {
      assert.deepEqual(
        L.resumenExcluidos({
          pidio_baja: 1,
          sin_consentimiento: 5,
          sin_telefono: 0,
        }),
        [
          "5 · no tiene la etiqueta «Acepta WhatsApp»",
          "1 · pidió no recibir más mensajes",
        ],
      );
      assert.deepEqual(L.resumenExcluidos(null), []);
    },
  ],
  [
    "un motivo desconocido se muestra tal cual",
    () => {
      assert.deepEqual(L.resumenExcluidos({ raro: 2 }), ["2 · raro"]);
    },
  ],
  [
    "solo se puede detener lo que está enviando",
    () => {
      assert.equal(L.puedeDetener("enviando"), true);
      for (const e of ["borrador", "completada", "detenida", "fallida"])
        assert.equal(L.puedeDetener(e), false, e);
    },
  ],
  [
    "estaEnCurso: borrador y enviando siguen; el resto terminó",
    () => {
      assert.equal(L.estaEnCurso("enviando"), true);
      assert.equal(L.estaEnCurso("completada"), false);
    },
  ],
  [
    "resumenMetricas omite ceros y respeta el singular",
    () => {
      assert.equal(
        L.resumenMetricas({
          enviados: 120,
          entregados: 1,
          leidos: 0,
          fallidos: 2,
          omitidos_por_baja: 1,
        }),
        "120 enviados · 1 entregado · 2 fallaron · 1 omitido por baja",
      );
      assert.equal(L.resumenMetricas(null), "");
    },
  ],
  [
    "todas las claves de estado tienen etiqueta y tono",
    () => {
      for (const e of [
        "borrador",
        "enviando",
        "completada",
        "detenida",
        "fallida",
      ]) {
        assert.ok(
          L.ESTADOS_DIFUSION[e].etiqueta && L.ESTADOS_DIFUSION[e].tono,
          e,
        );
      }
    },
  ],
  [
    "marcar consentimiento: suma la etiqueta y conserva las que había",
    () => {
      assert.deepEqual(L.etiquetasConConsentimiento([3, 4], 1, 2), [3, 4, 1]);
      assert.deepEqual(L.etiquetasConConsentimiento(null, 1, 2), [1]);
    },
  ],
  [
    "marcar consentimiento: nunca pisa una baja ni repite la etiqueta",
    () => {
      assert.equal(L.etiquetasConConsentimiento([2, 3], 1, 2), null);
      assert.equal(L.etiquetasConConsentimiento([1, 3], 1, 2), null);
      assert.equal(L.etiquetasConConsentimiento([2, 1], 1, 2), null);
    },
  ],
  [
    "marcar consentimiento sin etiqueta de baja en la cuenta",
    () => {
      assert.deepEqual(L.etiquetasConConsentimiento([5], 1, null), [5, 1]);
    },
  ],
  [
    "textoMotivoCorte traduce los motivos conocidos",
    () => {
      assert.equal(L.textoMotivoCorte("manual"), "La detuviste vos");
      assert.match(L.textoMotivoCorte("meta_payment_eligibility"), /pago/);
      assert.match(L.textoMotivoCorte("meta_spam_restriction"), /spam/);
      assert.equal(L.textoMotivoCorte("algo_raro"), "Se cortó el envío");
      assert.equal(L.textoMotivoCorte(null), "");
    },
  ],
  [
    "limpiarError saca el prefijo técnico",
    () => {
      assert.equal(
        L.limpiarError("kapso_422: Kapso rechazó los datos"),
        "Kapso rechazó los datos",
      );
      assert.equal(L.limpiarError("Sin prefijo"), "Sin prefijo");
      assert.equal(L.limpiarError(null), "");
    },
  ],
  [
    "nombrePorDefecto",
    () => {
      assert.equal(
        L.nombrePorDefecto(new Date(2026, 11, 3)),
        "Difusión del 3/12",
      );
    },
  ],
  [
    "ritmo: cuánto falta para poder enviar y la cuenta regresiva",
    () => {
      const ahora = Date.parse("2026-12-02T14:20:00Z");
      assert.equal(L.msParaPoderEnviar(null, ahora), 0);
      assert.equal(L.msParaPoderEnviar("no es fecha", ahora), 0);
      assert.equal(L.msParaPoderEnviar("2026-12-02T14:10:00Z", ahora), 0);
      assert.equal(
        L.msParaPoderEnviar("2026-12-02T14:35:00Z", ahora),
        15 * 60 * 1000,
      );
      assert.equal(L.cuentaRegresiva(15 * 60 * 1000), "15:00");
      assert.equal(L.cuentaRegresiva(65_400), "1:06");
      assert.equal(L.cuentaRegresiva(200), "0:01");
      assert.equal(L.cuentaRegresiva(0), "0:00");
    },
  ],
  [
    "ritmo: el tope diario explica por qué no se puede enviar",
    () => {
      assert.equal(L.motivoTopeDiario(40, null), null);
      assert.equal(L.motivoTopeDiario(40, 250), null);
      assert.equal(L.motivoTopeDiario(40, 40), null);
      assert.match(L.motivoTopeDiario(41, 40), /quedan 40 envíos/);
      assert.match(L.motivoTopeDiario(1, 0), /Mañana/);
      assert.equal(L.TOPE_POR_DIFUSION, 50);
      assert.equal(L.TOPE_DIARIO, 250);
    },
  ],
  [
    "problemaDeConexion: los problemas que no se arreglan reintentando",
    () => {
      const billing = L.problemaDeConexion({
        status: 402,
        body: { code: "kapso_billing", message: "Mensaje del servidor." },
      });
      assert.equal(billing.titulo, "Kapso tiene los envíos pausados");
      assert.equal(billing.texto, "Mensaje del servidor.");
      // Cualquier 402 es la facturación, aunque no traiga code
      assert.match(L.problemaDeConexion({ status: 402 }).texto, /facturación/);
      assert.equal(
        L.problemaDeConexion({ status: 409, body: { code: "no_number" } })
          .titulo,
        "No hay número conectado",
      );
      assert.ok(
        L.problemaDeConexion({
          status: 503,
          body: { code: "kapso_waba_access" },
        }),
      );
      // Lo temporal se reintenta: no es un estado propio
      assert.equal(
        L.problemaDeConexion({ status: 503, body: { code: "kapso_429" } }),
        null,
      );
      assert.equal(L.problemaDeConexion(new Error("x")), null);
      assert.equal(L.problemaDeConexion(null), null);
    },
  ],
];

let fallos = 0;
for (const [nombre, fn] of casos) {
  try {
    fn();
    console.log("ok  ", nombre);
  } catch (e) {
    fallos++;
    console.error("FALLA", nombre, "\n   ", e.message);
  }
}
if (fallos) process.exit(1);
console.log(`\n${casos.length} casos en verde`);

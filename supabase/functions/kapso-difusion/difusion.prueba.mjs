// Prueba del filtro de consentimiento y los teléfonos. Corre con Node 24 (sin Deno):
//   node supabase/functions/kapso-difusion/difusion.prueba.mjs
import assert from "node:assert/strict";
import {
  armarMensaje, consumoDiario, denegacionDifusiones, esResultadoIncierto, contarConConsentimiento, estadoLocal, leerParametros, muestrasDeMensajes,
  normalizarNombre, ordenarPlantillas, resumirPlantilla, seleccionarDestinatarios, telefonoParaKapso,
  validarParametrosDePlantilla, variablesDeTexto, resolverEstado, telefonosDeBaja,
  bloqueoDeEnvio, claveDeTurno, codigoDeErrorKapso, esErrorDeAdministrador, estadoEnvios, horaArgentina, mensajeEspera,
  ocupaIntervalo, proximaDisponible, traducirErrorKapso, MENSAJE_TURNO_OCUPADO, disponibleTrasTurnoOcupado,
} from "./difusion.ts";

const ACEPTA = 1;
const BAJA = 2;
const c = (id, extra = {}) => ({
  id, tipo: "persona", nombre: "Ana", apellido: "Pérez", razon_social: null,
  telefono: "11 5555-1234", estado: "activo", etiquetas: [ACEPTA], ...extra,
});
const sel = (ids, clientes, params = [], telefonosEnBaja = new Set()) =>
  seleccionarDestinatarios(ids, clientes, ACEPTA, [BAJA], params, telefonosEnBaja);
const motivos = (r) => Object.fromEntries(r.excluidos.map((e) => [e.cliente_id, e.motivo]));

const tel = (t) => telefonoParaKapso(t).telefono ?? telefonoParaKapso(t).estado;
assert.equal(tel("11 5555-1234"), "+5491155551234");
assert.equal(tel("+54 9 11 5555-1234"), "+5491155551234");
assert.equal(tel("011 15 5555-1234"), "+5491155551234");
assert.equal(tel("+591 7 1234567"), "+59171234567");
assert.equal(tel("123"), "invalido");
assert.equal(tel("+54 11 55"), "invalido");
assert.equal(tel(null), "invalido");

let r = sel([1, 2, 3, 4, 5, 6, 7, 8, 1], [
  c(1),
  c(2, { etiquetas: [] }),                       // sin consentimiento
  c(3, { etiquetas: [ACEPTA, BAJA] }),           // consintió pero pidió la baja: manda la baja
  c(4, { estado: "inactivo" }),
  c(5, { telefono: "  " }),
  c(6, { telefono: "abc" }),
  c(7, { telefono: "+54 9 11 5555 1234" }),      // mismo número que el 1
  // 8 no existe en la cuenta
]);
assert.deepEqual(r.destinatarios.map((d) => d.cliente_id), [1]);
assert.deepEqual(motivos(r), {
  2: "sin_consentimiento", 3: "pidio_baja", 4: "inactivo", 5: "sin_telefono",
  6: "telefono_invalido", 7: "telefono_repetido", 8: "no_encontrado",
});

// Un id repetido en el pedido no duplica el envío ni la exclusión
r = sel([1, 1], [c(1)]);
assert.equal(r.destinatarios.length, 1);
assert.equal(r.excluidos.length, 0);

// Variables: nombre de pila, empresa → razón social, texto fijo, y vacío excluye
const params = [{ parameter_name: "nombre", campo: "nombre" }, { parameter_name: "oferta", texto: "20%\nOFF" }];
r = sel([1, 2], [c(1), c(2, { tipo: "empresa", nombre: null, apellido: null, razon_social: "Pinturas SA", telefono: "11 4444-0000" })], params);
assert.deepEqual(r.destinatarios[0].components[0].parameters, [
  { type: "text", parameter_name: "nombre", text: "Ana" },
  { type: "text", parameter_name: "oferta", text: "20% OFF" },
]);
assert.equal(r.destinatarios[1].components[0].parameters[0].text, "Pinturas SA");
r = sel([1], [c(1, { nombre: " " })], params);
assert.equal(motivos(r)[1], "parametro_vacio");

// Sin variables, el destinatario va sin components
assert.deepEqual(sel([1], [c(1)]).destinatarios[0].components, []);

// Sin etiqueta de baja en la cuenta (null) nadie se excluye por baja
assert.equal(seleccionarDestinatarios([1], [c(1, { etiquetas: [ACEPTA, 99] })], ACEPTA, [], []).destinatarios.length, 1);

assert.equal(normalizarNombre("  Acepta   WHATSAPP "), normalizarNombre("acepta whatsapp"));
assert.equal(normalizarNombre("Acéptá"), "acepta");

assert.deepEqual(leerParametros(undefined), { parametros: [] });
assert.ok("error" in leerParametros([{ parameter_name: "Nombre", campo: "nombre" }]));
assert.ok("error" in leerParametros([{ parameter_name: "x", campo: "telefono" }]));
assert.ok("error" in leerParametros([{ parameter_name: "x", campo: "nombre" }, { parameter_name: "x", texto: "a" }]));
assert.ok("error" in leerParametros([{ parameter_name: "x" }]));
assert.deepEqual(leerParametros([{ parameter_name: "x", texto: " hola " }]), { parametros: [{ parameter_name: "x", texto: "hola" }] });

// ---- Plantillas ----
const cruda = (extra = {}, componentes) => ({
  id: "784203120908608", name: "promo_semana", language: "es_AR", status: "APPROVED", category: "MARKETING",
  parameter_format: "NAMED",
  components: componentes ?? [
    { type: "BODY", text: "Hola {{nombre}}, tenés {{descuento}} en {{ nombre }}. ¡Gracias {{nombre}}!" },
    { type: "FOOTER", text: "Respondé BAJA para no recibir más" },
    { type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "BAJA" }, { type: "URL", text: "Ver", url: "https://x.com/promo" }, { type: "PHONE_NUMBER", text: "Llamar", phone_number: "+5411" }] },
  ],
  ...extra,
});
let p = resumirPlantilla(cruda());
assert.deepEqual(variablesDeTexto("{{b}} {{a}} {{b}}"), ["b", "a"]);
assert.deepEqual([p.id, p.nombre, p.idioma, p.categoria, p.formato, p.compatible], ["784203120908608", "promo_semana", "es_AR", "MARKETING", "NAMED", true]);
assert.deepEqual(p.variables, ["nombre", "descuento"]);
assert.equal(p.motivo_incompatible, undefined);
assert.ok(p.cuerpo.startsWith("Hola {{nombre}}"));

const motivoDe = (extra, comps) => resumirPlantilla(cruda(extra, comps));
assert.equal(motivoDe({ status: "PENDING" }), null);
assert.equal(motivoDe({ id: "" }), null);
assert.equal(resumirPlantilla(null), null);
assert.equal(motivoDe({ category: "AUTHENTICATION" }).compatible, false);
// posicional: por el contenido, aunque no declare parameter_format
p = motivoDe({ parameter_format: undefined }, [{ type: "BODY", text: "Hola {{1}}, código {{2}}" }]);
assert.equal(p.formato, "POSITIONAL");
assert.equal(p.compatible, false);
assert.match(p.motivo_incompatible, /numeradas/);
// sin variables: sirve (formato NAMED por omisión)
p = motivoDe({}, [{ type: "BODY", text: "Hola, abrimos el sábado" }]);
assert.deepEqual([p.compatible, p.formato, p.variables], [true, "NAMED", []]);
// encabezados y botones
assert.equal(motivoDe({}, [{ type: "HEADER", format: "IMAGE" }, { type: "BODY", text: "x" }]).compatible, false);
assert.equal(motivoDe({}, [{ type: "HEADER", format: "TEXT", text: "Hola {{nombre}}" }, { type: "BODY", text: "x" }]).compatible, false);
assert.equal(motivoDe({}, [{ type: "HEADER", format: "TEXT", text: "Oferta" }, { type: "BODY", text: "x" }]).compatible, true);
assert.equal(motivoDe({}, [{ type: "BODY", text: "x" }, { type: "BUTTONS", buttons: [{ type: "URL", url: "https://x.com/{{1}}" }] }]).compatible, false);
assert.equal(motivoDe({}, [{ type: "BODY", text: "x" }, { type: "BUTTONS", buttons: [{ type: "COPY_CODE" }] }]).compatible, false);
assert.equal(motivoDe({}, [{ type: "BODY", text: "x" }, { type: "CAROUSEL" }]).compatible, false);
assert.equal(motivoDe({}, [{ type: "FOOTER", text: "solo pie" }]).compatible, false); // sin cuerpo
assert.deepEqual(
  ordenarPlantillas([resumirPlantilla(cruda({ id: "2", name: "zeta" })), resumirPlantilla(cruda({ id: "3", category: "AUTHENTICATION", name: "alfa" })), resumirPlantilla(cruda({ id: "1", name: "beta" }))]).map((x) => x.nombre),
  ["beta", "zeta", "alfa"],
);

// Parámetros contra variables
const pa = [{ parameter_name: "nombre", campo: "nombre" }, { parameter_name: "descuento", texto: "20%" }];
assert.equal(validarParametrosDePlantilla(["nombre", "descuento"], pa), null);
assert.match(validarParametrosDePlantilla(["nombre", "descuento", "fecha"], pa), /fecha/);
assert.match(validarParametrosDePlantilla(["nombre"], pa), /descuento/);
assert.equal(validarParametrosDePlantilla([], []), null);

// Muestras: variables reemplazadas, hasta 3, y la variable repetida se reemplaza todas las veces
const dest = [1, 2, 3, 4].map((i) => ({
  cliente_id: i, phone_number: "+54911555500" + i,
  components: [{ type: "body", parameters: [{ type: "text", parameter_name: "nombre", text: "Ana" + i }, { type: "text", parameter_name: "descuento", text: "20%" }] }],
}));
assert.equal(armarMensaje("Hola {{nombre}}, {{ descuento }} en {{nombre}}", dest[0]), "Hola Ana1, 20% en Ana1");
assert.equal(armarMensaje("Hola {{otra}}", dest[0]), "Hola {{otra}}");
const muestras = muestrasDeMensajes("Hola {{nombre}}", dest);
assert.equal(muestras.length, 3);
assert.deepEqual(muestras[1], { cliente_id: 2, mensaje: "Hola Ana2" });
assert.ok(muestras.every((m) => !("telefono" in m)), "las muestras no llevan teléfono");

// Permiso: cuenta con el módulo + administrador, o vendedor con el módulo cedido
const cuentaCon = ["clientes", "difusiones"];
const cuentaSin = ["clientes"];
const admin = { rol: "administrador", activo: true, modulos: [] };
const vendedorCon = { rol: "vendedor", activo: true, modulos: ["clientes", "difusiones"] };
const vendedorSin = { rol: "vendedor", activo: true, modulos: ["clientes"] };
assert.equal(denegacionDifusiones(admin, cuentaCon), null, "el administrador las tiene sin que se las cedan");
assert.equal(denegacionDifusiones(vendedorCon, cuentaCon), null, "un vendedor con el módulo cedido puede");
assert.equal(denegacionDifusiones(vendedorSin, cuentaCon), "not_allowed", "un vendedor sin el módulo no puede");
assert.equal(denegacionDifusiones({ rol: "vendedor", activo: true, modulos: null }, cuentaCon), "not_allowed");
assert.equal(
  denegacionDifusiones({ rol: "vendedor", activo: true, modulos: ["difusiones"] }, cuentaCon),
  "not_allowed",
  "con las difusiones cedidas pero sin el módulo de clientes no puede (leería clientes que no ve)",
);
assert.equal(denegacionDifusiones(admin, cuentaSin), "module_missing", "sin el módulo en la cuenta ni el administrador");
assert.equal(denegacionDifusiones(vendedorCon, cuentaSin), "module_missing", "cedido pero la cuenta no lo tiene");
assert.equal(denegacionDifusiones({ ...admin, activo: false }, cuentaCon), "not_allowed");
assert.equal(denegacionDifusiones({ ...vendedorCon, activo: false }, cuentaCon), "not_allowed");

// Un fallo de Kapso que no deja saber si el pedido se hizo (red cortada o 5xx) vs uno que sí se sabe
assert.equal(esResultadoIncierto("kapso_network"), true);
for (const c of ["kapso_500", "kapso_502", "kapso_503", "kapso_504"]) assert.equal(esResultadoIncierto(c), true, c);
for (const c of ["kapso_401", "kapso_404", "kapso_422", "kapso_429", "none_added", "invalid_params", undefined]) {
  assert.equal(esResultadoIncierto(c), false, String(c));
}

// Consentimiento entre los pedidos
assert.equal(contarConConsentimiento([c(1), c(2, { etiquetas: [] }), c(3, { etiquetas: [ACEPTA, BAJA] })], ACEPTA), 2);

// Estado de Kapso → estado local
assert.equal(estadoLocal("draft"), "borrador");
for (const k of ["scheduled", "sending", "copying"]) assert.equal(estadoLocal(k), "enviando", k);
assert.equal(estadoLocal("completed"), "completada");
assert.equal(estadoLocal("stopped"), "detenida");
assert.equal(estadoLocal("failed"), "fallida");
assert.equal(estadoLocal("raro"), null);
assert.equal(estadoLocal(undefined), null);

// Tope diario: lo confirmado cuenta tal cual; lo pendiente, pedidos − excluidos
assert.equal(consumoDiario([]), 0);
assert.equal(consumoDiario([{ total_agregados: 100, total_pedidos: 500, total_excluidos: 0 }]), 100);
assert.equal(consumoDiario([{ total_agregados: null, total_pedidos: 50, total_excluidos: 10 }]), 40);
assert.equal(consumoDiario([{ total_agregados: 0, total_pedidos: 50, total_excluidos: 10 }]), 0);
assert.equal(consumoDiario([{ total_agregados: null, total_pedidos: 5, total_excluidos: 9 }]), 0);
assert.equal(consumoDiario([{ total_agregados: 20, total_pedidos: 1, total_excluidos: 0 }, { total_agregados: null, total_pedidos: 30, total_excluidos: 5 }]), 45);

// ---- La baja alcanza a todas las fichas del mismo teléfono ----
// A pidió la baja (tiene la etiqueta); B es otra ficha de la misma persona, escrita distinto, con consentimiento
{
  const A = c(1, { etiquetas: [ACEPTA, BAJA], telefono: "11 5555-1234" });
  const B = c(2, { telefono: "+54 9 11 5555-1234" });
  const C = c(3, { telefono: "11 4444-0000" });
  const bajas = telefonosDeBaja([A, { telefono: null }, { telefono: "abc" }]);
  assert.deepEqual([...bajas], ["+5491155551234"], "solo entran los teléfonos válidos");
  // Sin el conjunto de teléfonos (el error anterior), B recibía marketing
  assert.deepEqual(sel([2, 3], [B, C]).destinatarios.map((d) => d.cliente_id), [2, 3]);
  const r = sel([1, 2, 3], [A, B, C], [], bajas);
  assert.deepEqual(r.destinatarios.map((d) => d.cliente_id), [3]);
  assert.deepEqual(Object.fromEntries(r.excluidos.map((e) => [e.cliente_id, e.motivo])), { 1: "pidio_baja", 2: "pidio_baja" });
  // La ficha de la persona que se dio de baja NO está entre las pedidas: igual se excluye
  const soloB = sel([2, 3], [B, C], [], bajas);
  assert.deepEqual(soloB.destinatarios.map((d) => d.cliente_id), [3]);
  assert.equal(soloB.excluidos[0].motivo, "pidio_baja");
  // Varias etiquetas de baja (nombres parecidos): cualquiera excluye
  const D = c(4, { etiquetas: [ACEPTA, 77] });
  assert.equal(seleccionarDestinatarios([4], [D], ACEPTA, [BAJA, 77], [], new Set()).destinatarios.length, 0);
  assert.equal(seleccionarDestinatarios([4], [D], ACEPTA, [BAJA], [], new Set()).destinatarios.length, 1);
}

// ---- Estado de la difusión: nada se degrada ----
{
  const AHORA = "2026-12-03T12:00:00.000Z";
  const ya = "2026-12-01T10:00:00.000Z";
  // Un draft en Kapso no pisa una difusión nuestra fallida o detenida (ni su error)
  for (const estado of ["fallida", "detenida"]) {
    const r = resolverEstado({ estado, terminada_en: ya }, "draft", AHORA);
    assert.deepEqual(r, { estado, cambios: {} }, estado);
  }
  // Un estado desconocido no cambia nada
  assert.deepEqual(resolverEstado({ estado: "enviando", terminada_en: null }, "raro", AHORA), { estado: "enviando", cambios: {} });
  // Una difusión «enviando» cuyo envío nunca empezó (draft en Kapso) vuelve a borrador y se limpia la nota de «no se pudo confirmar»
  assert.deepEqual(resolverEstado({ estado: "enviando", terminada_en: null }, "draft", AHORA), {
    estado: "borrador",
    cambios: { estado: "borrador", error: null },
  });
  // Sending / scheduled → enviando, con la nota limpia y sin fecha de fin
  assert.deepEqual(resolverEstado({ estado: "borrador", terminada_en: null }, "sending", AHORA).cambios, { estado: "enviando", error: null });
  // Terminal: terminada_en se fija solo si falta
  assert.deepEqual(resolverEstado({ estado: "enviando", terminada_en: null }, "completed", AHORA).cambios, {
    estado: "completada",
    error: null,
    terminada_en: AHORA,
  });
  assert.deepEqual(resolverEstado({ estado: "completada", terminada_en: ya }, "completed", AHORA).cambios, { estado: "completada", error: null });
  // Un fallo no borra su error y también fija el fin una sola vez
  assert.deepEqual(resolverEstado({ estado: "enviando", terminada_en: null }, "failed", AHORA).cambios, { estado: "fallida", terminada_en: AHORA });
  assert.deepEqual(resolverEstado({ estado: "fallida", terminada_en: ya }, "failed", AHORA).cambios, { estado: "fallida" });
  assert.equal(resolverEstado({ estado: "enviando", terminada_en: null }, "stopped", AHORA).estado, "detenida");
}


// ---- Ritmo de envío: intervalo de 15 min y tope diario ----
{
  const CFG = { intervaloMin: 15, maximoDia: 250, maximoEnvio: 50 };
  const fila = (creada_en, extra = {}) => ({
    creada_en, estado: "enviando", iniciada_en: creada_en, total_agregados: 10, total_pedidos: 10, total_excluidos: 0, ...extra,
  });
  // 15:00 UTC = 12:00 en Argentina
  const ahora = new Date("2026-12-02T15:00:00.000Z");

  // Sin difusiones: se puede ya
  assert.equal(proximaDisponible([], 15, ahora), null);
  // Hace 5 min: la próxima a los 15 de la última (12:10 en Argentina)
  let p = proximaDisponible([fila("2026-12-02T14:55:00.000Z")], 15, ahora);
  assert.equal(p.toISOString(), "2026-12-02T15:10:00.000Z");
  assert.equal(horaArgentina(p), "12:10");
  // Borde exacto: a los 15 min justos ya se puede; un milisegundo antes, no
  assert.equal(proximaDisponible([fila("2026-12-02T14:45:00.000Z")], 15, ahora), null);
  p = proximaDisponible([fila("2026-12-02T14:45:00.001Z")], 15, ahora);
  assert.equal(p.toISOString(), "2026-12-02T15:01:00.000Z", "se redondea al minuto siguiente: a esa hora tiene que andar");
  // Toma la última, sin importar el orden, y acepta el formato de Postgres (microsegundos y +00:00)
  p = proximaDisponible([fila("2026-12-02T14:40:00+00:00"), fila("2026-12-02T14:52:30.123456+00:00")], 15, ahora);
  assert.equal(p.toISOString(), "2026-12-02T15:08:00.000Z");
  // Las fallidas o detenidas que nunca salieron no ocupan el intervalo; borrador y enviando sí
  assert.equal(ocupaIntervalo({ estado: "fallida", iniciada_en: null }), false);
  assert.equal(ocupaIntervalo({ estado: "detenida", iniciada_en: null }), false);
  assert.equal(ocupaIntervalo({ estado: "fallida", iniciada_en: "2026-12-02T14:58:00Z" }), true, "falló después de salir");
  assert.equal(ocupaIntervalo({ estado: "borrador", iniciada_en: null }), true);
  assert.equal(ocupaIntervalo({ estado: "completada", iniciada_en: "2026-12-02T14:58:00Z" }), true);
  assert.equal(proximaDisponible([fila("2026-12-02T14:58:00Z", { estado: "fallida", iniciada_en: null })], 15, ahora), null);
  // Intervalo apagado o inválido: nunca frena
  assert.equal(proximaDisponible([fila("2026-12-02T14:59:00Z")], 0, ahora), null);

  // Mensaje para quien envía
  assert.equal(
    mensajeEspera(15, new Date("2026-12-02T15:10:00Z"), ahora),
    "Para cuidar el número, se manda una difusión cada 15 minutos. La próxima se puede enviar a las 12:10.",
  );
  // Pasada la medianoche de Argentina se agrega el día (02:50 UTC del 3 = 23:50 del 2 en Argentina)
  assert.equal(
    mensajeEspera(15, new Date("2026-12-03T03:05:00Z"), new Date("2026-12-03T02:50:00Z")),
    "Para cuidar el número, se manda una difusión cada 15 minutos. La próxima se puede enviar a las 00:05 del 03/12.",
  );
  assert.match(mensajeEspera(1, new Date("2026-12-02T15:01:00Z"), ahora), /cada 1 minuto\./);

  // estado_envios y bloqueo (lo que usa también el simulacro)
  const filas = [fila("2026-12-02T14:55:00Z", { total_agregados: 40 }), fila("2026-12-02T03:00:00Z", { total_agregados: 200 })];
  const e = estadoEnvios(filas, CFG, ahora);
  assert.deepEqual(e, {
    intervalo_min: 15,
    proxima_disponible_en: "2026-12-02T15:10:00.000Z",
    mensaje_espera: "Para cuidar el número, se manda una difusión cada 15 minutos. La próxima se puede enviar a las 12:10.",
    tope_por_envio: 50,
    tope_diario: 250,
    usados_24h: 240,
    restantes_24h: 10,
  });
  assert.deepEqual(bloqueoDeEnvio(e, 5), { code: "too_soon", message: e.mensaje_espera, disponible_en: "2026-12-02T15:10:00.000Z" });
  // Pasado el intervalo, el tope diario: 10 entran, 11 no
  const libre = estadoEnvios(filas, CFG, new Date("2026-12-02T15:10:00Z"));
  assert.equal(libre.proxima_disponible_en, null);
  assert.equal(bloqueoDeEnvio(libre, 10), null);
  const tope = bloqueoDeEnvio(libre, 11);
  assert.equal(tope.code, "daily_limit");
  assert.match(tope.message, /hasta 250 mensajes cada 24 horas.*quedan 10/);
  // Los restantes nunca son negativos
  assert.equal(estadoEnvios([fila("2026-12-02T03:00:00Z", { total_agregados: 300 })], CFG, ahora).restantes_24h, 0);

  // Clave del turno: cambia con cada difusión registrada
  assert.equal(claveDeTurno(7, null), "difusion_turno:7:0");
  assert.equal(claveDeTurno(7, 42), "difusion_turno:7:42");
}

// ---- Errores de Kapso: siempre una frase entendible ----
{
  const facturacion = traducirErrorKapso(402, {
    error: "Paid WhatsApp sends are paused until the billing issue is resolved",
    code: "waba_access_lost",
  });
  assert.deepEqual(facturacion, {
    status: 402,
    code: "kapso_billing",
    message: "Kapso tiene pausados los envíos por un problema de facturación. Avisale al administrador.",
  });
  assert.equal(esErrorDeAdministrador(facturacion.code), true, "el simulacro no lo oculta");
  // Sin cuerpo o con otro texto, el 402 sigue siendo facturación
  assert.equal(traducirErrorKapso(402, {}).code, "kapso_billing");
  assert.equal(traducirErrorKapso(403, { code: "waba_access_lost" }).code, "kapso_waba_access");
  // Se conservan los códigos que usan esResultadoIncierto y «detener»
  assert.equal(traducirErrorKapso(422, {}).code, "kapso_422");
  assert.equal(esResultadoIncierto(traducirErrorKapso(503, {}).code), true);
  assert.equal(esResultadoIncierto(traducirErrorKapso(402, {}).code), false, "un 402 no mandó nada: se puede reintentar");
  assert.equal(esErrorDeAdministrador("kapso_429"), false);
  // Ningún estado deja el mensaje genérico de antes, y ninguno repite el texto de Kapso
  for (const status of [400, 401, 402, 403, 404, 409, 410, 418, 422, 429, 500, 502, 504]) {
    const t = traducirErrorKapso(status, { error: "Recipient +5491122334455 invalid" });
    assert.ok(!/\+549|Recipient|no pudo completar el pedido/.test(t.message), `${status}: ${t.message}`);
    assert.ok(t.message.length > 20, `${status}`);
  }
  assert.equal(traducirErrorKapso(429, {}).status, 503);
  // El código para el registro: solo si tiene forma de código
  assert.equal(codigoDeErrorKapso({ error: { code: 131047, message: "+5491122334455" } }), "131047");
  assert.equal(codigoDeErrorKapso({ code: "waba_access_lost" }), "waba_access_lost");
  assert.equal(codigoDeErrorKapso({ error: "texto con +54 9 11" }), undefined);
  assert.equal(codigoDeErrorKapso(null), undefined);
}


// ---- Revisión: fallidas sin iniciar, turno ocupado, forma de código y 5xx ----
{
  // 5 reintentos de 50 con Kapso en 402 (fallidas sin iniciar) no consumen nada del tope
  const fallida = { estado: "fallida", iniciada_en: null, total_agregados: null, total_pedidos: 50, total_excluidos: 0 };
  assert.equal(consumoDiario([fallida, fallida, fallida, fallida, fallida]), 0);
  // Aunque haya quedado con agregados anotados (falló el disparo): no salió nada
  assert.equal(consumoDiario([{ ...fallida, total_agregados: 40 }]), 0);
  // Fallida DESPUÉS de iniciarse: salió, cuenta
  assert.equal(consumoDiario([{ ...fallida, iniciada_en: "2026-12-02T14:00:00Z", total_agregados: 40 }]), 40);
  // Borrador o enviando sin confirmar: conservador, cuenta lo que se iba a mandar
  assert.equal(consumoDiario([{ ...fallida, estado: "enviando" }]), 50);
  assert.equal(consumoDiario([{ ...fallida, estado: "borrador" }]), 50);
  // Filas sin estado (formato viejo de FilaConsumo): como antes
  assert.equal(consumoDiario([{ total_agregados: null, total_pedidos: 10, total_excluidos: 3 }]), 7);
  // En estado_envios, las 5 fallidas dejan el día entero libre
  const e = estadoEnvios(
    Array.from({ length: 5 }, () => ({ ...fallida, creada_en: "2026-12-02T14:59:00Z" })),
    { intervaloMin: 15, maximoDia: 250, maximoEnvio: 50 },
    new Date("2026-12-02T15:00:00Z"),
  );
  assert.equal(e.restantes_24h, 250);
  assert.equal(e.proxima_disponible_en, null);

  // Turno tomado por otro envío simultáneo: un minuto, no el intervalo entero
  assert.equal(MENSAJE_TURNO_OCUPADO, "Hay otro envío de la empresa en curso: probá en un minuto");
  assert.equal(disponibleTrasTurnoOcupado(new Date("2026-12-02T15:00:30.000Z")).toISOString(), "2026-12-02T15:01:30.000Z");

  // Forma de código: números de hasta 7 dígitos o texto con alguna letra; nunca algo con forma de teléfono
  assert.equal(codigoDeErrorKapso({ code: 1234567 }), "1234567");
  assert.equal(codigoDeErrorKapso({ code: 12345678 }), undefined);
  assert.equal(codigoDeErrorKapso({ code: "5491122334455" }), undefined);
  assert.equal(codigoDeErrorKapso({ error: { code: 5491122334455 } }), undefined);
  assert.equal(codigoDeErrorKapso({ code: "wa_5491122334455" }), undefined, "texto con letras pero con un teléfono adentro");
  assert.equal(codigoDeErrorKapso({ code: "rate_limit.v2" }), "rate_limit.v2");
  assert.equal(codigoDeErrorKapso({ code: "--__" }), undefined, "sin letras ni dígitos no es código");

  // billing/payment en un 5xx sigue siendo incierto; en un 4xx es facturación
  const cinco = traducirErrorKapso(503, { code: "billing_service_unavailable" });
  assert.equal(cinco.code, "kapso_503");
  assert.equal(esResultadoIncierto(cinco.code), true);
  assert.equal(traducirErrorKapso(403, { code: "payment_required" }).code, "kapso_billing");
}

console.log("difusion.prueba.mjs: ok");

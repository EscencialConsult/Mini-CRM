// Prueba del filtro de consentimiento y los teléfonos. Corre con Node 24 (sin Deno):
//   node supabase/functions/kapso-difusion/difusion.prueba.mjs
import assert from "node:assert/strict";
import {
  armarMensaje, consumoDiario, denegacionDifusiones, esResultadoIncierto, contarConConsentimiento, estadoLocal, leerParametros, muestrasDeMensajes,
  normalizarNombre, ordenarPlantillas, resumirPlantilla, seleccionarDestinatarios, telefonoParaKapso,
  validarParametrosDePlantilla, variablesDeTexto, resolverEstado, telefonosDeBaja,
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

console.log("difusion.prueba.mjs: ok");

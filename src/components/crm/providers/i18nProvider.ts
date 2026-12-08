import spanishMessages from "@blackbox-vision/ra-language-spanish";
import polyglotI18nProvider from "ra-i18n-polyglot";
import { mergeTranslations } from "ra-core";

import { mensajesLandings } from "../landings/mensajes";

const crmMessages = {
  ra: {
    auth: {
      sign_in_error: "Correo o contraseña incorrectos",
      auth_check_error: "Iniciá sesión para continuar",
      email: "Correo electrónico",
    },
    notification: {
      http_error: "Error de comunicación con el servidor",
      offline: "Sin conexión: no se pudieron cargar los datos",
    },
    // Lo que el paquete en español no trae (se veía el código o el texto en inglés)
    action: {
      reset: "Restablecer",
      search_columns: "Buscar columnas",
      select_all_button: "Seleccionar todo",
    },
    page: {
      access_denied: "Sin acceso",
      authentication_error: "No pudimos verificar tu sesión",
    },
    message: {
      access_denied: "No tenés permiso para ver esta pantalla.",
      authentication_error: "Volvé a ingresar para continuar.",
      select_all_limit_reached:
        "Son demasiados: se seleccionaron solo los primeros %{max}.",
      placeholder_data_warning: "Sin conexión: los datos pueden estar viejos.",
    },
    navigation: {
      clear_filters: "Quitar filtros",
      no_filtered_results: "No hay resultados con estos filtros.",
    },
    validation: { unique: "Ya existe" },
    guesser: {
      empty: {
        title: "No hay datos para mostrar",
        message: "Revisá la conexión.",
      },
    },
  },
  resources: {
    clientes: { name: "Cliente |||| Clientes" },
    oportunidades: { name: "Oportunidad |||| Oportunidades" },
    actividades: { name: "Tarea |||| Tareas" },
    usuarios: { name: "Usuario |||| Usuarios" },
    auditoria: { name: "Registro |||| Auditoría" },
    landings: mensajesLandings,
  },
  crm: {
    common: {
      copy_error: "No se pudo copiar al portapapeles",
      load_error: "No se pudieron cargar los datos",
    },
  },
};

const catalogo = mergeTranslations(spanishMessages, crmMessages);

export const i18nProvider = polyglotI18nProvider(
  () => catalogo,
  "es",
  [{ locale: "es", name: "Español" }],
  { allowMissing: true },
);

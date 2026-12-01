import { cuentaVigente } from "./prueba";
import type { Rol } from "./types";

/**
 * Partes del CRM que el administrador habilita por usuario. Mismo orden y
 * valores que el CHECK `usuarios_modulos_validos` y la Edge Function `users`.
 * Usuarios no es un módulo: es siempre del administrador.
 */
export type Modulo =
  | "panel"
  | "clientes"
  | "importacion"
  | "oportunidades"
  | "pedidos"
  | "actividades"
  | "productos"
  | "ventas"
  | "landings"
  | "etiquetas"
  | "auditoria"
  | "asistente"
  | "asistente_altas"
  | "difusiones";

export interface DefinicionModulo {
  id: Modulo;
  nombre: string;
  descripcion: string;
  /** Pantalla propia; los complementos (como el asistente) no tienen. */
  ruta?: string;
}

export const MODULOS: readonly DefinicionModulo[] = [
  {
    id: "panel",
    nombre: "Panel",
    descripcion: "Indicadores y seguimiento (de los módulos que tenga).",
    ruta: "/",
  },
  {
    id: "clientes",
    nombre: "Clientes",
    descripcion: "Crear, editar y ver la ficha de clientes.",
    ruta: "/clientes",
  },
  {
    id: "importacion",
    nombre: "Carga masiva",
    descripcion:
      "Subir clientes y prospectos desde un archivo CSV (botón en Clientes). Requiere Clientes.",
  },
  {
    id: "oportunidades",
    nombre: "Tablero",
    descripcion: "Oportunidades por etapa y listado.",
    ruta: "/oportunidades",
  },
  {
    id: "pedidos",
    nombre: "Pedidos",
    descripcion:
      "Pedidos de WhatsApp y de la landing: seguimiento y cambio de estado.",
    ruta: "/pedidos",
  },
  {
    id: "actividades",
    nombre: "Tareas",
    descripcion: "Llamadas, reuniones, notas y tareas.",
    ruta: "/actividades",
  },
  {
    id: "productos",
    nombre: "Productos",
    descripcion: "Catálogo de productos: precios, altas y bajas.",
    ruta: "/productos",
  },
  {
    id: "ventas",
    nombre: "Ventas",
    descripcion: "Ventas ganadas, reportes y ranking de vendedores.",
    ruta: "/ventas",
  },
  {
    id: "landings",
    nombre: "Landings",
    descripcion: "Crear, publicar y ver resultados de landings.",
    ruta: "/landings",
  },
  {
    id: "etiquetas",
    nombre: "Etiquetas",
    descripcion: "Catálogo de etiquetas: renombrar, recolorear y borrar.",
    ruta: "/etiquetas",
  },
  {
    id: "auditoria",
    nombre: "Auditoría",
    descripcion: "Historial de cambios de todo el CRM.",
    ruta: "/auditoria",
  },
  {
    id: "asistente",
    nombre: "Asistente",
    descripcion:
      "Consultas en lenguaje común sobre clientes, oportunidades y productos.",
  },
  {
    id: "asistente_altas",
    nombre: "Asistente: altas",
    descripcion:
      "Además de consultar, el asistente propone cargar prospectos y los registra al confirmar. Requiere Asistente.",
  },
  {
    id: "difusiones",
    nombre: "Difusiones",
    descripcion:
      "Enviar un mensaje de WhatsApp a muchos clientes a la vez, con plantillas aprobadas. Solo para administradores; necesita un número de WhatsApp conectado. Requiere Clientes.",
    ruta: "/difusiones",
  },
];

export const MODULOS_POR_DEFECTO: Modulo[] = [
  "panel",
  "clientes",
  "oportunidades",
  "actividades",
];

/**
 * Módulos que complementan a otro: sin el principal no sirven. Al quitar el
 * principal se quitan también; al marcar uno se marca el principal.
 */
export const REQUIERE_MODULO: Partial<Record<Modulo, Modulo>> = {
  asistente_altas: "asistente",
  importacion: "clientes",
  difusiones: "clientes",
};

/** Módulos que no van marcados al crear una cuenta (son un extra del plan). */
export const MODULOS_OPCIONALES: readonly Modulo[] = [
  "asistente",
  "asistente_altas",
];

/**
 * Módulos que solo usa un administrador: no se le pueden dar a un vendedor (la
 * base y las funciones lo rechazan). El administrador los tiene si la cuenta los
 * contrató: no se le ceden uno por uno.
 */
export const MODULOS_SOLO_ADMINISTRADOR: readonly Modulo[] = ["difusiones"];

export const nombreModulo = (id: string): string =>
  MODULOS.find((modulo) => modulo.id === id)?.nombre ?? id;

export interface PerfilConModulos {
  rol: Rol;
  modulos: readonly Modulo[];
  /** Dueño del sistema: administra las cuentas. */
  plataforma?: boolean;
  /** Plan de la cuenta. Sin él (perfil viejo) no se limita nada: la base manda. */
  cuenta?: {
    activa: boolean;
    /** Si la prueba gratis ya venció, la cuenta no se puede usar. */
    prueba_hasta?: string | null;
    modulos: readonly Modulo[];
  };
}

/**
 * Se usa si la cuenta lo tiene Y el usuario lo tiene: el administrador, todos
 * los de su cuenta menos los extras (asistente), que se ceden a cada persona;
 * el resto, los que le asignaron. Una cuenta suspendida, o con la prueba gratis
 * vencida, no usa ninguno.
 */
export const tieneModulo = (
  perfil: PerfilConModulos | undefined,
  modulo: Modulo,
): boolean =>
  !!perfil &&
  (perfil.cuenta === undefined ||
    (cuentaVigente(perfil.cuenta) && perfil.cuenta.modulos.includes(modulo))) &&
  // Lo que es solo del administrador no lo usa un vendedor, aunque su lista (vieja) lo traiga
  (perfil.rol === "administrador" ||
    !MODULOS_SOLO_ADMINISTRADOR.includes(modulo)) &&
  (perfil.modulos.includes(modulo) ||
    (perfil.rol === "administrador" && !MODULOS_OPCIONALES.includes(modulo)));

/** Primera pantalla que puede abrir: donde aterriza si no tiene el Panel. */
export const rutaInicial = (perfil: PerfilConModulos): string | undefined =>
  MODULOS.find((modulo) => modulo.ruta && tieneModulo(perfil, modulo.id))?.ruta;

import { REQUIERE_MODULO, type Modulo } from "../domain/modulos";

export interface PlanComercial {
  id: string;
  nombre: string;
  modulos: Modulo[];
  /** Máximo de usuarios activos de la cuenta. */
  maxUsuarios: number;
  /** Precio mensual de referencia, en pesos (0 = gratis). */
  precio: number;
  /** Qué suma respecto del plan anterior, en una línea. */
  resumen: string;
}

/** Cada usuario de más se suma subiendo el máximo de la cuenta. */
export const PRECIO_USUARIO_EXTRA = 30000;

const PRUEBA: Modulo[] = ["panel", "clientes", "oportunidades", "actividades"];
const ESENCIAL: Modulo[] = [
  ...PRUEBA,
  "productos",
  "ventas",
  "etiquetas",
  "importacion",
];
const PROFESIONAL: Modulo[] = [...ESENCIAL, "landings", "pedidos"];
const ACOMPANADO: Modulo[] = [...PROFESIONAL, "auditoria", "asistente"];

/** Los planes de la propuesta comercial: lo que se tilda en cada cuenta. */
export const PLANES: readonly PlanComercial[] = [
  {
    id: "prueba",
    nombre: "Prueba",
    modulos: PRUEBA,
    maxUsuarios: 2,
    precio: 0,
    resumen: "Clientes, tablero, tareas y panel",
  },
  {
    id: "esencial",
    nombre: "Esencial",
    modulos: ESENCIAL,
    maxUsuarios: 3,
    precio: 110000,
    resumen: "Suma productos, ventas, etiquetas y carga masiva",
  },
  {
    id: "profesional",
    nombre: "Profesional",
    modulos: PROFESIONAL,
    maxUsuarios: 5,
    precio: 180000,
    resumen: "Suma landings y pedidos",
  },
  {
    id: "acompanado",
    nombre: "Acompañado",
    modulos: ACOMPANADO,
    maxUsuarios: 10,
    precio: 250000,
    resumen: "Suma auditoría y asistente",
  },
];

/**
 * Módulos que se contratan aparte de cualquier plan (el asistente con altas, el stock y las
 * difusiones): la cuenta sigue siendo del plan aunque los tenga.
 */
export const COMPLEMENTOS: readonly Modulo[] = [
  "asistente_altas",
  "stock",
  "difusiones",
  "objetivos",
];

/** Los complementos que se conservan al cambiar de plan: solo los que el plan nuevo permite (requisitos). */
export const complementosPara = (
  modulos: readonly Modulo[] | undefined,
  plan: PlanComercial,
): Modulo[] =>
  COMPLEMENTOS.filter((c) => {
    if (!modulos?.includes(c)) return false;
    const requiere = REQUIERE_MODULO[c];
    return !requiere || plan.modulos.includes(requiere);
  });

/**
 * El plan que describen estos módulos y este máximo, si coincide con uno: los
 * módulos de un plan, más (a lo sumo) los complementos, que se contratan aparte.
 */
export const planDe = (
  modulos: readonly Modulo[] | undefined,
  maxUsuarios: unknown,
): PlanComercial | undefined =>
  PLANES.find(
    (plan) =>
      Number(maxUsuarios) === plan.maxUsuarios &&
      plan.modulos.every((modulo) => modulos?.includes(modulo)) &&
      (modulos ?? []).every(
        (modulo) =>
          plan.modulos.includes(modulo) || COMPLEMENTOS.includes(modulo),
      ),
  );

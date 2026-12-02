// Respuesta automática por empresa y con horario (tabla `whatsapp_mensajes`, una fila por cuenta).
// Lógica pura: sin Deno ni imports, para probarla con Node 24 (`node supabase/functions/kapso-webhook/respuesta.prueba.mjs`).
//
// Regla de oro: nada de esto puede romper el procesamiento. Una fila ilegible, una zona horaria inexistente o un
// horario mal armado se tratan como «sin configuración»: se contesta con el texto por defecto.

export type Motivo =
  | "sin_fila" //     no hay configuración (o no se pudo leer): comportamiento de siempre
  | "fila_invalida" //  la fila está corrupta: comportamiento de siempre
  | "apagada" //       la empresa apagó la respuesta automática
  | "sin_horario" //   responde siempre (usa_horario = false)
  | "dentro" //        con horario, dentro de un tramo
  | "fuera"; //        con horario, fuera de todos los tramos

export interface Respuesta {
  responder: boolean;
  texto: string;
  motivo: Motivo;
}

export const ZONA_POR_DEFECTO = "America/Argentina/Buenos_Aires";
/** Límite de un texto de WhatsApp. */
export const TEXTO_MAXIMO = 4096;

const DIAS = ["dom", "lun", "mar", "mie", "jue", "vie", "sab"] as const;
export type Dia = (typeof DIAS)[number];
const DIA_DE_INGLES: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

const MINUTOS_POR_DIA = 24 * 60;

/** «HH:MM» (también «H:MM») → minutos desde la medianoche. «24:00» vale como el fin del día. */
export const leerHora = (valor: unknown): number | null => {
  if (typeof valor !== "string") return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(valor.trim());
  if (!m) return null;
  const horas = Number(m[1]);
  const minutos = Number(m[2]);
  if (minutos > 59) return null;
  if (horas === 24 && minutos === 0) return MINUTOS_POR_DIA;
  return horas <= 23 ? horas * 60 + minutos : null;
};

/** El día de la semana y los minutos desde la medianoche en esa zona; null si la zona no existe. */
export const horaLocal = (ahora: Date, zona: string): { dia: number; minutos: number } | null => {
  if (Number.isNaN(ahora.getTime())) return null;
  try {
    const partes = new Intl.DateTimeFormat("en-US", {
      timeZone: zona,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(ahora);
    const valor = (tipo: string) => partes.find((p) => p.type === tipo)?.value ?? "";
    const dia = DIA_DE_INGLES[valor("weekday")];
    if (valor("hour") === "" || valor("minute") === "") return null;
    const horas = Number(valor("hour")) % 24;
    const minutos = Number(valor("minute"));
    if (dia === undefined || !Number.isInteger(horas) || !Number.isInteger(minutos)) return null;
    return { dia, minutos: horas * 60 + minutos };
  } catch {
    // RangeError: zona horaria desconocida
    return null;
  }
};

type Tramo = [number, number];

/** Los tramos de un día como minutos; null si algo está mal armado (ausente o vacío = cerrado). */
const tramosDelDia = (horarios: Record<string, unknown>, dia: Dia): Tramo[] | null => {
  const crudo = horarios[dia];
  if (crudo === undefined || crudo === null) return [];
  if (!Array.isArray(crudo)) return null;
  const tramos: Tramo[] = [];
  for (const par of crudo) {
    if (!Array.isArray(par) || par.length !== 2) return null;
    const inicio = leerHora(par[0]);
    const fin = leerHora(par[1]);
    if (inicio === null || fin === null) return null;
    // Un tramo vacío (inicio = fin) no abre nada
    if (inicio !== fin) tramos.push([inicio, fin]);
  }
  return tramos;
};

/**
 * ¿Está abierto en ese día y minuto? null si el horario está corrupto.
 * El inicio cuenta y el fin no (13:00 ya está cerrado). Un tramo que cruza la medianoche («22:00»–«02:00»)
 * vale hasta la madrugada del día siguiente.
 */
export const estaAbierto = (horarios: unknown, dia: number, minutos: number): boolean | null => {
  if (!horarios || typeof horarios !== "object" || Array.isArray(horarios)) return null;
  const h = horarios as Record<string, unknown>;

  const hoy = tramosDelDia(h, DIAS[dia]);
  const ayer = tramosDelDia(h, DIAS[(dia + 6) % 7]);
  // Se revisa todo el horario aunque un día no haga falta: un día corrupto invalida la fila entera
  for (const d of DIAS) if (tramosDelDia(h, d) === null) return null;
  if (hoy === null || ayer === null) return null;

  for (const [inicio, fin] of hoy) {
    if (inicio < fin ? minutos >= inicio && minutos < fin : minutos >= inicio) return true;
  }
  // Lo que viene de la noche anterior
  for (const [inicio, fin] of ayer) {
    if (inicio > fin && minutos < fin) return true;
  }
  return false;
};

const textoDe = (valor: unknown): string => (typeof valor === "string" ? valor.trim().slice(0, TEXTO_MAXIMO) : "");

/**
 * Qué contestar a un mensaje entrante según la configuración de la empresa.
 * `fila`: lo que devolvió la base (cualquier cosa: se valida acá). `porDefecto`: el texto de siempre
 * (secreto KAPSO_MENSAJE_BIENVENIDA o el fijo).
 */
export const elegirRespuesta = (fila: unknown, ahora: Date, porDefecto: string): Respuesta => {
  const de = (motivo: Motivo, texto = porDefecto): Respuesta => ({ responder: true, texto, motivo });

  if (fila === null || fila === undefined) return de("sin_fila");
  if (typeof fila !== "object" || Array.isArray(fila)) return de("fila_invalida");
  const f = fila as Record<string, unknown>;

  if (f.activo === false) return { responder: false, texto: "", motivo: "apagada" };
  if (f.activo !== true) return de("fila_invalida");

  const bienvenida = textoDe(f.bienvenida) || porDefecto;
  if (f.usa_horario !== true) {
    // Cualquier valor que no sea un true explícito es «sin horario»; solo uno de otro tipo es sospechoso
    return f.usa_horario === false || f.usa_horario === null || f.usa_horario === undefined
      ? de("sin_horario", bienvenida)
      : de("fila_invalida");
  }

  // Sin zona (null o vacía) = la de siempre; una zona que no es un texto es una fila corrupta
  if (f.zona_horaria !== null && f.zona_horaria !== undefined && typeof f.zona_horaria !== "string") {
    return de("fila_invalida");
  }
  const zona = (f.zona_horaria as string | null | undefined)?.trim() || ZONA_POR_DEFECTO;
  const local = horaLocal(ahora, zona);
  if (!local) return de("fila_invalida");
  const abierto = estaAbierto(f.horarios, local.dia, local.minutos);
  if (abierto === null) return de("fila_invalida");

  if (abierto) return de("dentro", bienvenida);
  return de("fuera", textoDe(f.fuera_de_horario) || bienvenida);
};

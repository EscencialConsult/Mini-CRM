import { MessageCircle, Plus, Upload } from "lucide-react";
import { useGetList } from "ra-core";
import { useState } from "react";
import { Link } from "react-router";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { ImportarClientesDialog } from "./importacion/ImportarClientesDialog";
import { ESTADOS_CLIENTE, TIPOS_CLIENTE, nombreDe } from "../domain/options";
import {
  enlaceWhatsApp,
  etiquetaDocumento,
  formatDocumento,
  formatFecha,
  formatMoneda,
  hoyIso,
} from "../domain/format";
import {
  DIAS_SIN_COMPRAR,
  NUNCA_COMPRO,
  hoyArgentina,
  textoUltimaCompra,
} from "../domain/ultimaCompra";
import { useCanales } from "../canales/useCanales";
import type { Cliente, Landing } from "../domain/types";
import { EtiquetasCliente } from "../etiquetas/EtiquetaChip";
import { useEtiquetas } from "../etiquetas/useEtiquetas";
import {
  useCrmIdentity,
  useEsAdministrador,
  useModulos,
} from "../providers/authProvider";
import { EstadoClienteBadge } from "../shared/badges";
import { CrmList, type ColumnaLista } from "../shared/CrmList";
import { FilterSelect } from "../shared/ListControls";
import { useUsuarios } from "../shared/useUsuarios";
import { ExportarContactos } from "./ExportarContactos";

const ProximoContacto = ({ cliente }: { cliente: Cliente }) => {
  if (!cliente.proximo_contacto)
    return <span className="text-muted-foreground">—</span>;
  const vencido =
    cliente.estado === "activo" && cliente.proximo_contacto < hoyIso();
  return (
    <span className={cn(vencido && "font-medium text-destructive")}>
      {formatFecha(cliente.proximo_contacto)}
      {vencido && " · vencido"}
    </span>
  );
};

const UltimaCompra = ({ cliente }: { cliente: Cliente }) => {
  if (!cliente.ultima_compra)
    return <span className="text-muted-foreground">Nunca</span>;
  return (
    <span className="block">
      {textoUltimaCompra(cliente.ultima_compra, hoyArgentina())}
      <span className="block text-xs text-muted-foreground">
        {formatFecha(cliente.ultima_compra)}
      </span>
    </span>
  );
};

/** Abre el chat de WhatsApp del cliente (sin tocar la fila); nada se envía solo. */
const BotonWhatsapp = ({ cliente }: { cliente: Cliente }) => {
  const enlace = enlaceWhatsApp(cliente.telefono);
  if (!enlace) return <span className="text-muted-foreground">—</span>;
  return (
    <Button
      asChild
      variant="outline"
      size="sm"
      className="min-h-10 min-w-10"
      onClick={(evento) => evento.stopPropagation()}
    >
      <a
        href={enlace}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={`Escribir por WhatsApp a ${cliente.nombre_completo}`}
      >
        <MessageCircle aria-hidden className="text-whatsapp" />
        <span className="max-md:sr-only">Escribir</span>
      </a>
    </Button>
  );
};

const OPCIONES_SIN_COMPRAR = [
  { id: NUNCA_COMPRO, name: "Nunca compró" },
  ...DIAS_SIN_COMPRAR.map((dias) => ({
    id: String(dias),
    name: `Sin comprar hace más de ${dias} días`,
  })),
];

const columnas: ColumnaLista<Cliente>[] = [
  {
    id: "nombre",
    encabezado: "Cliente",
    orden: "nombre_completo",
    celda: (cliente) => (
      <span className="block">
        {cliente.nombre_completo}
        {cliente.documento && (
          <span className="block text-xs font-normal text-muted-foreground">
            {etiquetaDocumento(cliente.documento)}{" "}
            {formatDocumento(cliente.documento)}
          </span>
        )}
      </span>
    ),
  },
  {
    id: "etiquetas",
    encabezado: "Etiquetas",
    etiquetaTarjeta: "Etiquetas",
    celda: (cliente) =>
      cliente.etiquetas?.length ? (
        <EtiquetasCliente ids={cliente.etiquetas} maximo={2} />
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
  },
  {
    id: "tipo",
    encabezado: "Tipo",
    orden: "tipo",
    etiquetaTarjeta: "Tipo",
    celda: (cliente) => nombreDe(TIPOS_CLIENTE, cliente.tipo),
  },
  {
    id: "contacto",
    encabezado: "Contacto",
    etiquetaTarjeta: "Contacto",
    celda: (cliente) =>
      cliente.telefono || cliente.email ? (
        <span className="block wrap-anywhere md:truncate">
          {cliente.telefono}
          {cliente.telefono && cliente.email && (
            <span className="block text-xs text-muted-foreground">
              {cliente.email}
            </span>
          )}
          {!cliente.telefono && cliente.email}
        </span>
      ) : (
        <span className="text-muted-foreground">—</span>
      ),
  },
  {
    id: "ultima_compra",
    encabezado: "Última compra",
    orden: "ultima_compra",
    etiquetaTarjeta: "Última compra",
    celda: (cliente) => <UltimaCompra cliente={cliente} />,
  },
  {
    id: "contactar",
    encabezado: "Escribir",
    celda: (cliente) => <BotonWhatsapp cliente={cliente} />,
  },
  {
    id: "estado",
    encabezado: "Estado",
    orden: "estado",
    etiquetaTarjeta: "Estado",
    celda: (cliente) => <EstadoClienteBadge estado={cliente.estado} />,
  },
  {
    id: "canal",
    encabezado: "Canal",
    orden: "canal_nombre",
    etiquetaTarjeta: "Canal",
    celda: (cliente) =>
      cliente.canal_nombre ?? <span className="text-muted-foreground">—</span>,
  },
  {
    id: "asignado",
    encabezado: "Vendedor",
    orden: "asignado_nombre",
    etiquetaTarjeta: "Vendedor",
    celda: (cliente) =>
      cliente.asignado_nombre ?? (
        <span className="text-muted-foreground">Sin asignar</span>
      ),
  },
  {
    id: "proximo_contacto",
    encabezado: "Próx. contacto",
    orden: "proximo_contacto",
    etiquetaTarjeta: "Próximo contacto",
    celda: (cliente) => <ProximoContacto cliente={cliente} />,
  },
  {
    id: "oportunidades",
    encabezado: "Oport. abiertas",
    orden: "oportunidades_abiertas",
    alinear: "derecha",
    etiquetaTarjeta: "Oportunidades abiertas",
    celda: (cliente) =>
      cliente.oportunidades_abiertas ? (
        <span>
          {cliente.oportunidades_abiertas}
          <span className="block text-xs text-muted-foreground">
            {formatMoneda(cliente.importe_abierto)}
          </span>
        </span>
      ) : (
        <span className="text-muted-foreground">0</span>
      ),
  },
];

const CINCO_MINUTOS = 5 * 60 * 1000;

/** Landings para filtrar por origen: solo id y nombre, pedidas una vez. */
const useOpcionesLanding = () => {
  const { data = [] } = useGetList<Landing>(
    "landings",
    {
      pagination: { page: 1, perPage: 200 },
      sort: { field: "nombre", order: "ASC" },
      meta: { columns: ["id", "nombre"] },
    },
    { staleTime: CINCO_MINUTOS },
  );
  return data.map((landing) => ({
    id: String(landing.id),
    name: landing.nombre,
  }));
};

export const ClienteList = () => {
  const [importando, setImportando] = useState(false);
  const { identity } = useCrmIdentity();
  const { tiene } = useModulos();
  const esAdmin = useEsAdministrador();
  const { opcionesTodas } = useUsuarios();
  const opcionesLanding = useOpcionesLanding();
  const { etiquetas } = useEtiquetas();
  const { opcionesFiltro: opcionesCanal } = useCanales();
  const opcionesEtiqueta = etiquetas.map((etiqueta) => ({
    id: String(etiqueta.id),
    name: etiqueta.nombre,
  }));

  const opcionesVendedor = opcionesTodas.map((opcion) =>
    opcion.id === identity?.id
      ? { ...opcion, name: `${opcion.name} (yo)` }
      : opcion,
  );

  return (
    <CrmList<Cliente>
      resource="clientes"
      titulo="Clientes"
      sort={{ field: "nombre_completo", order: "ASC" }}
      buscar="Buscar por nombre, documento, email, teléfono o etiqueta"
      filtros={
        <>
          <FilterSelect
            source="estado"
            etiqueta="Estado"
            opciones={ESTADOS_CLIENTE}
          />
          <FilterSelect
            source="tipo"
            etiqueta="Tipo"
            opciones={TIPOS_CLIENTE}
          />
          <FilterSelect
            source="asignado_a"
            etiqueta="Vendedor"
            opciones={opcionesVendedor}
          />
          <FilterSelect
            source="sin_comprar"
            etiqueta="Última compra"
            opciones={OPCIONES_SIN_COMPRAR}
            todas="Todas"
          />
          {opcionesCanal.length > 0 && (
            <FilterSelect
              source="canal_id"
              etiqueta="Canal"
              opciones={opcionesCanal}
              todas="Todos"
              convertir={Number}
            />
          )}
          {opcionesEtiqueta.length > 0 && (
            <FilterSelect
              source="etiquetas"
              etiqueta="Etiqueta"
              opciones={opcionesEtiqueta}
              todas="Todas"
              convertir={Number}
            />
          )}
          {opcionesLanding.length > 0 && (
            <FilterSelect
              source="landing_id"
              etiqueta="Landing"
              opciones={opcionesLanding}
              todas="Todas"
              convertir={Number}
            />
          )}
        </>
      }
      acciones={
        <>
          {/* Los datos ya se ven en pantalla; llevarse la lista entera es del administrador */}
          {esAdmin && <ExportarContactos />}
          {tiene("importacion") && (
            <Button
              variant="outline"
              className="min-h-10"
              onClick={() => setImportando(true)}
            >
              <Upload />
              Cargar desde archivo
            </Button>
          )}
          <Button asChild>
            <Link to="/clientes/create">
              <Plus />
              Nuevo cliente
            </Link>
          </Button>
          {importando && tiene("importacion") && (
            <ImportarClientesDialog onClose={() => setImportando(false)} />
          )}
        </>
      }
      // Sin Tablero no ve oportunidades: la columna quedaría siempre en 0
      columnas={
        tiene("oportunidades")
          ? columnas
          : columnas.filter((columna) => columna.id !== "oportunidades")
      }
      accionesTarjeta={(cliente) =>
        enlaceWhatsApp(cliente.telefono) ? (
          <BotonWhatsapp cliente={cliente} />
        ) : null
      }
      tituloFila={(cliente) => cliente.nombre_completo}
      hrefDe={(cliente) => `/clientes/${cliente.id}`}
      vacio="Todavía no hay clientes. Creá el primero con “Nuevo cliente”."
    />
  );
};

import { User } from "lucide-react";
import { useUserMenu } from "ra-core";
import { useState } from "react";
import { Link, matchPath, useLocation } from "react-router";

import { ThemeModeToggle } from "@/components/admin/theme-mode-toggle";
import { UserMenu } from "@/components/admin/user-menu";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";

import logo from "@/assets/logo.webp";

import type { Modulo } from "../domain/modulos";
import { nombreDe, ROLES } from "../domain/options";
import {
  useCrmIdentity,
  useEsAdministrador,
  useEsPlataforma,
  useModulos,
} from "../providers/authProvider";
import { useConteoSolicitudes } from "../cuentas/useSolicitudes";
import { useBandejas } from "../whatsapp/bandeja";
import { useConteoParaReponer } from "../stock/useStockPorProducto";
import {
  IconoActividades,
  IconoAuditoria,
  IconoCanales,
  IconoChats,
  IconoClientes,
  IconoCuentas,
  IconoEtiquetas,
  IconoInicio,
  IconoDifusiones,
  IconoLandings,
  IconoStock,
  IconoObjetivos,
  IconoWhatsapp,
  IconoOportunidades,
  IconoPedidos,
  IconoProductos,
  IconoUsuarios,
  IconoVentas,
  type IconoMarca,
} from "./IconosMarca";
import { PerfilDialog } from "./PerfilDialog";
import { RemindersBell } from "./RemindersBell";
import { useRecordatorios } from "./useRecordatorios";
import { Wordmark } from "./Wordmark";
import { LogoConNombre } from "../marca/EditorMarca";
import { urlDeLogo, useLogoDeCuenta } from "../marca/marca";

interface ItemNavegacion {
  /** Sin módulo: solo el administrador (Usuarios, Canales). */
  modulo?: Modulo;
  /** Solo el dueño del sistema (Cuentas). */
  soloPlataforma?: boolean;
  to: string;
  etiqueta: string;
  Icono: IconoMarca;
  activo: boolean;
  /** Cantidad pendiente (punto rojo / globo). */
  aviso?: number;
}

const PerfilMenuItem = ({ onAbrir }: { onAbrir: () => void }) => {
  const menu = useUserMenu();
  return (
    <DropdownMenuItem
      className="cursor-pointer"
      onSelect={() => {
        menu?.onClose();
        onAbrir();
      }}
    >
      <User />
      Mi perfil
    </DropdownMenuItem>
  );
};

export const AppSidebar = () => {
  const { pathname } = useLocation();
  const { identity } = useCrmIdentity();
  const { conteo } = useRecordatorios();
  const { toggleSidebar } = useSidebar();
  const [perfilAbierto, setPerfilAbierto] = useState(false);
  const { tiene } = useModulos();
  const esAdministrador = useEsAdministrador();
  const esPlataforma = useEsPlataforma();
  const solicitudesPendientes = useConteoSolicitudes(esPlataforma);
  const paraReponer = useConteoParaReponer(tiene("stock"));
  const hayChats = !!useBandejas().data?.length;
  const visible = (item: ItemNavegacion) =>
    item.soloPlataforma
      ? esPlataforma
      : item.modulo
        ? tiene(item.modulo)
        : esAdministrador;

  const estaEn = (ruta: string) => !!matchPath(`${ruta}/*`, pathname);

  const principales = (
    [
      {
        modulo: "panel",
        to: "/",
        etiqueta: "Panel",
        Icono: IconoInicio,
        activo: pathname === "/",
      },
      {
        modulo: "clientes",
        to: "/clientes",
        etiqueta: "Clientes",
        Icono: IconoClientes,
        activo: estaEn("/clientes"),
      },
      ...(hayChats
        ? [
            {
              to: "/chats",
              etiqueta: "Chats",
              Icono: IconoChats,
              activo: estaEn("/chats"),
            },
          ]
        : []),
      {
        modulo: "oportunidades",
        to: "/oportunidades",
        etiqueta: "Tablero",
        Icono: IconoOportunidades,
        activo: estaEn("/oportunidades"),
      },
      {
        modulo: "pedidos",
        to: "/pedidos",
        etiqueta: "Pedidos",
        Icono: IconoPedidos,
        activo: estaEn("/pedidos"),
      },
      {
        modulo: "stock",
        to: "/stock",
        etiqueta: "Stock",
        Icono: IconoStock,
        activo: estaEn("/stock"),
        aviso: paraReponer,
      },
      {
        modulo: "ventas",
        to: "/ventas",
        etiqueta: "Ventas",
        Icono: IconoVentas,
        activo: estaEn("/ventas"),
      },
      {
        modulo: "objetivos",
        to: "/objetivos",
        etiqueta: "Objetivos",
        Icono: IconoObjetivos,
        activo: estaEn("/objetivos"),
      },
      {
        modulo: "actividades",
        to: "/actividades",
        etiqueta: "Tareas",
        Icono: IconoActividades,
        activo: estaEn("/actividades"),
        aviso: conteo.actividades_vencidas,
      },
      {
        modulo: "landings",
        to: "/landings",
        etiqueta: "Landings",
        Icono: IconoLandings,
        activo: estaEn("/landings"),
      },
      {
        modulo: "difusiones",
        to: "/difusiones",
        etiqueta: "Difusiones",
        Icono: IconoDifusiones,
        activo: estaEn("/difusiones"),
      },
    ] satisfies ItemNavegacion[]
  ).filter(visible);
  const plataforma = (
    [
      {
        soloPlataforma: true,
        to: "/cuentas",
        etiqueta: "Cuentas",
        Icono: IconoCuentas,
        activo: estaEn("/cuentas"),
        aviso: solicitudesPendientes,
      },
    ] satisfies ItemNavegacion[]
  ).filter(visible);
  const administracion = (
    [
      {
        to: "/usuarios",
        etiqueta: "Usuarios",
        Icono: IconoUsuarios,
        activo: estaEn("/usuarios"),
      },
      {
        modulo: "productos",
        to: "/productos",
        etiqueta: "Productos",
        Icono: IconoProductos,
        activo: estaEn("/productos"),
      },
      {
        to: "/whatsapp",
        etiqueta: "WhatsApp",
        Icono: IconoWhatsapp,
        activo: estaEn("/whatsapp"),
      },
      {
        to: "/canales",
        etiqueta: "Canales",
        Icono: IconoCanales,
        activo: estaEn("/canales"),
      },
      {
        modulo: "etiquetas",
        to: "/etiquetas",
        etiqueta: "Etiquetas",
        Icono: IconoEtiquetas,
        activo: estaEn("/etiquetas"),
      },
      {
        modulo: "auditoria",
        to: "/auditoria",
        etiqueta: "Auditoría",
        Icono: IconoAuditoria,
        activo: estaEn("/auditoria"),
      },
    ] satisfies ItemNavegacion[]
  ).filter(visible);

  // Con logo propio de la cuenta, el menú muestra el de la empresa en lugar del de Dealflow
  const logoCuenta = useLogoDeCuenta();
  const urlLogoCuenta = urlDeLogo(logoCuenta.ruta);
  const logoMarca = urlLogoCuenta ? (
    <img
      className="size-10 shrink-0 rounded-md object-contain"
      src={urlLogoCuenta}
      alt=""
    />
  ) : (
    <img className="size-10 shrink-0" src={logo} alt="" />
  );

  const renderGrupo = (
    items: ItemNavegacion[],
    etiquetaGrupo: string,
    tituloVisible = false,
  ) => {
    const idTitulo = `titulo-grupo-${etiquetaGrupo.toLowerCase()}`;
    return (
      items.length > 0 && (
        <SidebarGroup className="px-3 py-1.5 group-data-[collapsible=icon]:px-2">
          {tituloVisible && (
            <SidebarGroupLabel
              id={idTitulo}
              className="px-3 text-xs font-semibold uppercase tracking-wide"
            >
              {etiquetaGrupo}
            </SidebarGroupLabel>
          )}
          <SidebarGroupContent>
            <SidebarMenu
              className="gap-1"
              aria-label={tituloVisible ? undefined : etiquetaGrupo}
              aria-labelledby={tituloVisible ? idTitulo : undefined}
            >
              {items.map(({ to, etiqueta, Icono, activo, aviso }) => (
                <SidebarMenuItem key={to}>
                  <SidebarMenuButton
                    asChild
                    isActive={activo}
                    tooltip={etiqueta}
                    className="relative h-9 gap-3 px-3 text-sm font-medium [transition:translate_.08s_ease-out,width_.2s_linear,height_.2s_linear,padding_.2s_linear] motion-reduce:transition-none hover:translate-x-[3px] data-[active=true]:translate-x-1 data-[active=true]:bg-primary data-[active=true]:font-semibold data-[active=true]:text-primary-foreground data-[active=true]:shadow-[0_3px_0_color-mix(in_oklab,var(--primary),black_32%)] data-[active=true]:hover:bg-primary data-[active=true]:hover:text-primary-foreground data-[active=true]:active:bg-primary data-[active=true]:active:text-primary-foreground pulsado:translate-y-[3px] pulsado:shadow-none! group-data-[collapsible=icon]:translate-x-0! group-data-[collapsible=icon]:mx-auto group-data-[collapsible=icon]:size-11! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:gap-0 group-data-[collapsible=icon]:rounded-xl group-data-[collapsible=icon]:p-0! [&>svg]:size-5"
                  >
                    <Link to={to} aria-current={activo ? "page" : undefined}>
                      <Icono />
                      <span className="group-data-[collapsible=icon]:hidden">
                        {etiqueta}
                      </span>
                      {!!aviso && (
                        <span
                          aria-hidden
                          className="absolute right-2 top-2 hidden size-2.5 rounded-full bg-destructive ring-2 ring-sidebar group-data-[collapsible=icon]:block"
                        />
                      )}
                    </Link>
                  </SidebarMenuButton>
                  {!!aviso && (
                    <SidebarMenuBadge className="rounded-full bg-destructive text-white! dark:text-background!">
                      {aviso}
                    </SidebarMenuBadge>
                  )}
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      )
    );
  };

  return (
    <>
      <Sidebar collapsible="icon">
        <SidebarHeader className="flex-row items-center justify-between px-4 py-5 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-2">
          <Link
            to="/"
            className="flex min-w-0 items-center gap-3 text-sidebar-foreground no-underline group-data-[collapsible=icon]:hidden"
          >
            {urlLogoCuenta ? (
              // Un logo ancho (con el nombre escrito) se muestra solo; uno cuadrado, con el nombre al lado
              <LogoConNombre src={urlLogoCuenta} nombre={logoCuenta.nombre} />
            ) : (
              <>
                {logoMarca}
                <Wordmark className="truncate text-2xl" />
              </>
            )}
          </Link>
          <SidebarTrigger
            className="size-9 shrink-0 text-sidebar-foreground/70 group-data-[collapsible=icon]:hidden"
            aria-label="Plegar o desplegar el menú"
          />
          {/* Plegado: el logo vuelve a desplegar el menú */}
          <button
            type="button"
            onClick={toggleSidebar}
            aria-label="Desplegar el menú"
            className="hidden size-11 cursor-pointer items-center justify-center rounded-md hover:bg-sidebar-accent group-data-[collapsible=icon]:flex"
          >
            {logoMarca}
          </button>
        </SidebarHeader>

        <SidebarContent
          className="gap-0 [scrollbar-width:thin]"
          aria-label="Navegación principal"
        >
          {renderGrupo(plataforma, "Plataforma", true)}
          {renderGrupo(principales, "Secciones")}
          {renderGrupo(administracion, "Administración")}
        </SidebarContent>

        <SidebarFooter className="gap-1 p-3 group-data-[collapsible=icon]:px-2">
          <div className="flex flex-wrap items-center gap-1 group-data-[collapsible=icon]:flex-col-reverse group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:gap-2 group-data-[collapsible=icon]:border-t group-data-[collapsible=icon]:pt-3 group-data-[collapsible=icon]:[&_button]:size-12 group-data-[collapsible=icon]:[&_button]:rounded-xl group-data-[collapsible=icon]:[&_svg]:size-5">
            <div className="order-1 flex w-full items-center justify-end border-b pb-1 group-data-[collapsible=icon]:order-none group-data-[collapsible=icon]:w-auto group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:gap-2 group-data-[collapsible=icon]:border-b-0 group-data-[collapsible=icon]:pb-0">
              <RemindersBell />
              <ThemeModeToggle />
            </div>
            <div className="order-2 group-data-[collapsible=icon]:order-none">
              <UserMenu>
                <PerfilMenuItem onAbrir={() => setPerfilAbierto(true)} />
              </UserMenu>
            </div>
            {/* Quién sos y con qué rol, sin abrir el menú */}
            <div className="order-3 ml-1 min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
              <p className="truncate text-sm font-medium leading-tight">
                {identity?.fullName}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {identity?.plataforma && identity.rol === "administrador"
                  ? "Administrador de la plataforma"
                  : nombreDe(ROLES, identity?.rol)}
              </p>
              {identity &&
                (identity.cuenta?.nombre ? (
                  <p
                    className="line-clamp-2 break-words text-xs text-muted-foreground"
                    title={identity.cuenta.nombre}
                  >
                    {identity.cuenta.nombre}
                  </p>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Empresa no disponible
                  </p>
                ))}
            </div>
          </div>
        </SidebarFooter>
      </Sidebar>
      {perfilAbierto && (
        <PerfilDialog onClose={() => setPerfilAbierto(false)} />
      )}
    </>
  );
};

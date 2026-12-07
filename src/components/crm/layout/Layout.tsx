import { useLocation } from "react-router";
import { Suspense, type ReactNode } from "react";
import { ErrorBoundary } from "react-error-boundary";

import { Notification } from "@/components/admin/notification";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/components/ui/sidebar";

import { construirReporte } from "../shared/errors/errorReport";
import { ErrorDetalle } from "../shared/errors/ErrorDetalle";
import { GlobalErrorListener } from "../shared/errors/GlobalErrorListener";
import { AsistenteFlotante } from "../asistente/AsistenteFlotante";
import { MarcaDeCuenta } from "../marca/MarcaDeCuenta";
import { cuentaVigente } from "../domain/prueba";
import { useCrmIdentity } from "../providers/authProvider";
import { useAhora } from "../shared/useAhora";
import { AppSidebar } from "./AppSidebar";
import { CambioClaveObligatorio } from "./CambioClaveObligatorio";
import { Cargando } from "../shared/Cargando";

/** Una cuenta suspendida no ve nada: se le explica en vez de mostrar pantallas vacías. */
const CuentaSuspendida = ({ nombre }: { nombre: string }) => (
  <div role="alert" className="rounded-xl border bg-card p-6">
    <h1 className="text-lg font-semibold">Cuenta suspendida</h1>
    <p className="mt-2 text-sm text-muted-foreground">
      La cuenta «{nombre}» está suspendida y por ahora no se puede usar. Tus
      datos están a salvo. Comunicate con quien te dio el acceso para
      reactivarla.
    </p>
  </div>
);

/** La prueba gratis venció: la base ya bloquea la cuenta, acá se le explica a la persona. */
const PruebaTerminada = ({ nombre }: { nombre: string }) => (
  <div role="alert" className="rounded-xl border bg-card p-6">
    <h1 className="text-lg font-semibold">Tu prueba gratis terminó</h1>
    <p className="mt-2 text-sm text-muted-foreground">
      La prueba gratis de «{nombre}» terminó. Tus datos están a salvo: no se
      borró nada. Si querés seguir, comunicate con quien te dio el acceso y
      elegí un plan.
    </p>
  </div>
);

const Contenido = ({ children }: { children: ReactNode }) => {
  const { identity } = useCrmIdentity();
  const ahora = useAhora();
  const cuenta = identity?.cuenta;
  if (cuenta && !identity.plataforma) {
    if (!cuenta.activa) return <CuentaSuspendida nombre={cuenta.nombre} />;
    if (!cuentaVigente(cuenta, ahora)) {
      return <PruebaTerminada nombre={cuenta.nombre} />;
    }
  }
  return <>{children}</>;
};

export const Layout = ({ children }: { children: ReactNode }) => {
  // Solo la sección: alta y ficha se abren sobre el listado sin volver a montarlo
  const seccion = useLocation().pathname.split("/")[1];
  return (
    <SidebarProvider>
      <MarcaDeCuenta />
      <a
        href="#contenido-principal"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:shadow"
      >
        Saltar al contenido
      </a>
      <AppSidebar />
      <SidebarInset>
        <div className="flex h-10 items-center px-2 md:hidden">
          <SidebarTrigger aria-label="Abrir el menú" />
        </div>
        <main
          id="contenido-principal"
          // Abajo queda lugar para el botón flotante del asistente: no tapa la paginación
          className="mx-auto w-full max-w-screen-xl p-4 pb-24"
        >
          {/* Un error de pantalla no tumba el menú: se muestra acá con su detalle */}
          <ErrorBoundary
            fallbackRender={({ error }) => (
              <div className="rounded-xl border bg-card p-6">
                <ErrorDetalle
                  reporte={construirReporte(error, {
                    pantalla: window.location.hash || window.location.pathname,
                  })}
                />
              </div>
            )}
          >
            <Suspense key={seccion} fallback={<Cargando />}>
              <Contenido>{children}</Contenido>
            </Suspense>
          </ErrorBoundary>
        </main>
      </SidebarInset>
      <Notification />
      <GlobalErrorListener />
      <AsistenteFlotante />
      <CambioClaveObligatorio />
    </SidebarProvider>
  );
};

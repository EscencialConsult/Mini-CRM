import { useState } from "react";

import { useTheme } from "@/components/admin/use-theme";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

import { Cargando } from "../shared/Cargando";
import { useBandejas } from "./bandeja";

/** Los chats de WhatsApp de la empresa: la bandeja de Kapso dentro del CRM. */
export const ChatsPage = () => {
  const { data, isPending, isError, refetch } = useBandejas();
  const { theme } = useTheme();
  const [elegida, setElegida] = useState<number | null>(null);

  if (isPending) return <Cargando />;
  const actual = data?.find((b) => b.id === elegida) ?? data?.[0];
  const modo = theme === "system" ? "" : `&mode=${theme}`;

  return (
    <div className="space-y-3">
      <div>
        <h1 className="font-titulo text-2xl font-semibold">Chats</h1>
        <p className="text-sm text-muted-foreground">
          {actual?.numero ? `WhatsApp ${actual.numero}. ` : ""}Se puede
          contestar hasta 24 horas después del último mensaje de cada persona.
        </p>
      </div>

      {isError ? (
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center gap-3">
            No se pudieron cargar los chats.
            <Button
              type="button"
              variant="outline"
              className="min-h-10"
              onClick={() => refetch()}
            >
              Reintentar
            </Button>
          </AlertDescription>
        </Alert>
      ) : !actual ? (
        <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
          Tu empresa todavía no tiene los chats activados. Pedíselos a quien te
          dio el acceso.
        </p>
      ) : (
        <>
          {data.length > 1 && (
            <div
              role="group"
              aria-label="Número de WhatsApp"
              className="flex flex-wrap gap-2"
            >
              {data.map((b) => (
                <Button
                  key={b.id}
                  type="button"
                  className="min-h-10"
                  variant={b.id === actual.id ? "default" : "outline"}
                  aria-pressed={b.id === actual.id}
                  onClick={() => setElegida(b.id)}
                >
                  {b.numero || `Número ${b.id}`}
                </Button>
              ))}
            </div>
          )}
          {/* Sin allow-top-navigation: la página de afuera no puede sacar a nadie del CRM */}
          <iframe
            key={actual.id}
            src={`${actual.url}?language=es${modo}`}
            title="Chats de WhatsApp"
            sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads"
            allow="clipboard-write; microphone https://inbox.kapso.ai"
            className="h-[calc(100dvh-14rem)] min-h-[28rem] w-full rounded-lg border bg-card md:h-[calc(100dvh-12rem)]"
          />
        </>
      )}
    </div>
  );
};

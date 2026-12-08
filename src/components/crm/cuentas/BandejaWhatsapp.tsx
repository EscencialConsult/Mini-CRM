import { useNotify } from "ra-core";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import { useCrmDataProvider } from "../providers/dataProvider";

/**
 * El link de la bandeja de Kapso de un número: con él, el administrador de la empresa ve la pantalla «Chats».
 * Se puede cargar, cambiar o quitar, pero no volver a leer.
 */
export const BandejaWhatsapp = ({
  numeroId,
  cargada,
  onCambio,
}: {
  numeroId: number;
  cargada: boolean;
  onCambio: () => unknown;
}) => {
  const dataProvider = useCrmDataProvider();
  const notify = useNotify();
  const [url, setUrl] = useState("");
  const [editando, setEditando] = useState(false);
  const [trabajando, setTrabajando] = useState(false);
  const id = `wa-bandeja-${numeroId}`;

  const guardar = async (valor: string) => {
    setTrabajando(true);
    try {
      await dataProvider.rpc("whatsapp_bandeja_guardar", {
        p_numero_id: numeroId,
        p_url: valor,
      });
      notify(valor ? "Chats activados para esta empresa" : "Chats quitados", {
        type: "success",
      });
      setUrl("");
      setEditando(false);
      await onCambio();
    } catch (causa) {
      notify(
        causa instanceof Error ? causa.message : "No se pudo guardar el link",
        { type: "error" },
      );
    } finally {
      setTrabajando(false);
    }
  };

  if (cargada && !editando) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2">
        <p className="text-sm">Chats en el CRM: activados</p>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            className="min-h-10"
            disabled={trabajando}
            onClick={() => setEditando(true)}
          >
            Cambiar link
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="min-h-10"
            disabled={trabajando}
            onClick={() => guardar("")}
          >
            Quitar chats
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2 border-t pt-2">
      <Label htmlFor={id}>Link de la bandeja (chats en el CRM)</Label>
      <div className="flex flex-wrap gap-2">
        <Input
          id={id}
          type="password"
          autoComplete="off"
          className="min-w-0 flex-1"
          value={url}
          placeholder="https://inbox.kapso.ai/embed/…"
          onChange={(e) => setUrl(e.target.value)}
          onKeyDown={(e) => {
            // La sección vive dentro del formulario de la cuenta: Enter guarda el link, no la cuenta
            if (e.key !== "Enter") return;
            e.preventDefault();
            if (url.trim()) guardar(url.trim());
          }}
        />
        <Button
          type="button"
          className="min-h-10"
          disabled={!url.trim() || trabajando}
          onClick={() => guardar(url.trim())}
        >
          {trabajando ? "Guardando…" : "Guardar link"}
        </Button>
        {editando && (
          <Button
            type="button"
            variant="ghost"
            className="min-h-10"
            disabled={trabajando}
            onClick={() => setEditando(false)}
          >
            Cancelar
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Es el «embed URL» que entrega Kapso al crear una bandeja para este
        número. Funciona como una clave: quien lo tenga puede leer y contestar
        los mensajes.
      </p>
    </div>
  );
};

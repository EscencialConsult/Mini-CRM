import { useQuery } from "@tanstack/react-query";
import { useNotify, useRecordContext, useRefresh } from "ra-core";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

import type { Cuenta } from "../domain/types";
import { useCrmDataProvider } from "../providers/dataProvider";
import { Pill } from "../shared/badges";
import { BandejaWhatsapp } from "./BandejaWhatsapp";
import { limpiarIdNumero, validarVinculo } from "./whatsappNumeros";

const mensajeDe = (error: unknown): string =>
  error instanceof Error ? error.message : "No se pudo completar la operación";

/**
 * El número de WhatsApp de la empresa: con esto, lo que le escriban a ese número llega a ESTA cuenta
 * (cliente y mensaje incluidos). Sin número vinculado, los mensajes caen en la cuenta principal.
 */
export const SeccionWhatsapp = () => {
  const cuenta = useRecordContext<Cuenta>();
  const dataProvider = useCrmDataProvider();
  const notify = useNotify();
  const refresh = useRefresh();
  const [idKapso, setIdKapso] = useState("");
  const [visible, setVisible] = useState("");
  const [trabajando, setTrabajando] = useState(false);
  const [confirmando, setConfirmando] = useState<number | null>(null);
  const bandejas = useQuery({
    queryKey: ["cuentas", "bandejas", cuenta?.id],
    queryFn: () =>
      dataProvider.rpc<number[]>("whatsapp_bandejas_cargadas", {
        p_cuenta_id: cuenta?.id,
      }),
    enabled: !!cuenta,
  });

  if (!cuenta) return null;
  const numeros = cuenta.whatsapp_numeros ?? [];
  const activos = numeros.filter((n) => n.activo);
  const inactivos = numeros.filter((n) => !n.activo);
  const error = validarVinculo(idKapso, visible);

  const vincular = async () => {
    if (error) return;
    setTrabajando(true);
    try {
      await dataProvider.vincularWhatsapp(
        cuenta.id,
        limpiarIdNumero(idKapso),
        visible.trim() || undefined,
      );
      notify("Número vinculado: los mensajes que reciba llegan a esta cuenta", {
        type: "success",
      });
      setIdKapso("");
      setVisible("");
      refresh();
    } catch (causa) {
      notify(mensajeDe(causa), { type: "error" });
    } finally {
      setTrabajando(false);
    }
  };

  const quitar = async (numeroId: number) => {
    setTrabajando(true);
    try {
      await dataProvider.quitarWhatsapp(cuenta.id, numeroId);
      notify("Número desvinculado", { type: "success" });
      setConfirmando(null);
      refresh();
    } catch (causa) {
      notify(mensajeDe(causa), { type: "error" });
    } finally {
      setTrabajando(false);
    }
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Cada empresa necesita su propio número de WhatsApp conectado en Kapso.
        Al vincularlo, lo que los clientes le escriban llega a esta cuenta; sin
        número vinculado, los mensajes caen en la cuenta principal.
      </p>

      {activos.length > 0 ? (
        <ul className="space-y-2">
          {activos.map((n) => (
            <li
              key={n.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3"
            >
              <div className="min-w-0 text-sm">
                <p className="font-medium">{n.numero || "Número sin nombre"}</p>
                <p className="text-xs text-muted-foreground">
                  Identificador de Kapso: {n.kapso_numero_id}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Pill tono="exito">Vinculado</Pill>
                {confirmando === n.id ? (
                  <>
                    <Button
                      type="button"
                      className="min-h-10"
                      variant="destructive"
                      disabled={trabajando}
                      onClick={() => quitar(n.id)}
                    >
                      Sí, desvincular
                    </Button>
                    <Button
                      type="button"
                      className="min-h-10"
                      variant="ghost"
                      disabled={trabajando}
                      onClick={() => setConfirmando(null)}
                    >
                      No
                    </Button>
                  </>
                ) : (
                  <Button
                    type="button"
                    className="min-h-10"
                    variant="outline"
                    disabled={trabajando}
                    onClick={() => setConfirmando(n.id)}
                  >
                    Desvincular
                  </Button>
                )}
              </div>
              {bandejas.data && (
                <div className="w-full">
                  <BandejaWhatsapp
                    numeroId={n.id}
                    cargada={bandejas.data.includes(n.id)}
                    onCambio={() => bandejas.refetch()}
                  />
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">
          Esta empresa todavía no tiene un número vinculado.
        </p>
      )}

      <div className="space-y-3 rounded-lg border bg-muted/30 p-4">
        <p className="text-sm font-medium">Vincular un número</p>
        <div className="space-y-2">
          <Label htmlFor="wa-id-kapso">Identificador del número en Kapso</Label>
          <Input
            id="wa-id-kapso"
            inputMode="numeric"
            value={idKapso}
            placeholder="Ej.: 597907523413541"
            onChange={(e) => setIdKapso(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            En Kapso: «Connected numbers» → el número → «Phone number ID».
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="wa-visible">
            Teléfono (opcional, para reconocerlo)
          </Label>
          <Input
            id="wa-visible"
            value={visible}
            maxLength={40}
            placeholder="+54 9 11 5555-1234"
            onChange={(e) => setVisible(e.target.value)}
          />
        </div>
        {error && (idKapso.trim() !== "" || visible.trim() !== "") && (
          <p className="text-sm text-destructive">{error}</p>
        )}
        <Button
          type="button"
          className="min-h-10"
          disabled={!!error || trabajando}
          onClick={vincular}
        >
          {trabajando ? "Guardando…" : "Vincular a esta cuenta"}
        </Button>
      </div>

      {inactivos.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Desvinculados antes:{" "}
          {inactivos
            .map((n) => n.numero || n.kapso_numero_id || `#${n.id}`)
            .join(", ")}
          . Si volvés a vincular uno de esos identificadores, se reactiva.
        </p>
      )}
    </div>
  );
};

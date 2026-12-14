import { Bike, ChefHat } from "lucide-react";
import { useNotify, useUpdateMany } from "ra-core";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

import { plural } from "../domain/format";
import type { Pedido } from "../domain/types";
import { useCrmIdentity } from "../providers/authProvider";
import { useRefrescarDatos } from "../shared/useRefrescarDatos";
import type { OpcionUsuario } from "../shared/useUsuarios";
import { useUsuarios } from "../shared/useUsuarios";

type Campo = "armado_por" | "repartidor_id";

const ROTULOS: Record<
  Campo,
  { boton: string; pregunta: string; aviso: string }
> = {
  armado_por: {
    boton: "Asignar armado",
    pregunta: "¿Quién arma estos pedidos?",
    aviso: "armado",
  },
  repartidor_id: {
    boton: "Asignar reparto",
    pregunta: "¿Quién reparte estos pedidos?",
    aviso: "reparto",
  },
};

/**
 * Cubrir a alguien que faltó: asigna quién arma o quién reparte a todos los
 * pedidos seleccionados en un solo pedido a la base. Los entregados y cancelados
 * también se pueden reasignar (la base solo congela sus datos de entrega).
 */
export const AccionesSeleccionPedidos = ({
  seleccionados,
  limpiar,
}: {
  seleccionados: Pedido[];
  limpiar: () => void;
}) => {
  const notify = useNotify();
  const refrescar = useRefrescarDatos();
  const { identity } = useCrmIdentity();
  const { opcionesActivas } = useUsuarios();
  const [actualizarVarios] = useUpdateMany();
  const [enCurso, setEnCurso] = useState<Campo | null>(null);

  const asignar = async (campo: Campo, persona: OpcionUsuario | null) => {
    setEnCurso(campo);
    try {
      await actualizarVarios(
        "pedidos",
        {
          ids: seleccionados.map((pedido) => pedido.id),
          data: { [campo]: persona?.id ?? null },
        },
        { mutationMode: "pessimistic", returnPromise: true },
      );
      const cantidad = plural(seleccionados.length, "pedido", "pedidos");
      notify(
        persona
          ? `${cantidad}: ${ROTULOS[campo].aviso} a cargo de ${persona.name}`
          : `${cantidad} sin ${ROTULOS[campo].aviso} asignado`,
        { type: "success" },
      );
      limpiar();
      void refrescar();
    } catch (error) {
      notify(
        error instanceof Error && error.message
          ? error.message
          : "No se pudieron reasignar los pedidos",
        { type: "error" },
      );
    } finally {
      setEnCurso(null);
    }
  };

  const menu = (campo: Campo, Icono: typeof Bike) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="outline"
          loading={enCurso === campo}
          disabled={enCurso !== null}
        >
          <Icono />
          {ROTULOS[campo].boton}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-72 overflow-y-auto">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          {ROTULOS[campo].pregunta}
        </DropdownMenuLabel>
        {opcionesActivas.map((opcion) => (
          <DropdownMenuItem
            key={opcion.id}
            onSelect={() => void asignar(campo, opcion)}
          >
            {opcion.id === identity?.id ? `${opcion.name} (yo)` : opcion.name}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => void asignar(campo, null)}>
          Dejar sin asignar
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  return (
    <>
      {menu("armado_por", ChefHat)}
      {menu("repartidor_id", Bike)}
    </>
  );
};

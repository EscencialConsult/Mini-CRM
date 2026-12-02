import { useNotify, useRecordContext, useRefresh } from "ra-core";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";

import type { Cuenta } from "../domain/types";
import { EditorMarca } from "../marca/EditorMarca";
import {
  BORRADOR_VACIO,
  colorInvalido,
  guardarMarca,
  hayCambiosDeMarca,
  type BorradorMarca,
} from "../marca/guardarMarca";
import { urlDeLogo } from "../marca/marca";
import { invalidarPerfil } from "../providers/authProvider";
import { useCrmDataProvider } from "../providers/dataProvider";

const mensajeDe = (error: unknown): string =>
  error instanceof Error && error.message
    ? error.message
    : "No se pudo guardar la marca";

/**
 * Logo y color de la empresa en su ficha (solo la plataforma): el CRM de esa cuenta se ve con su
 * identidad. En el alta se cargan con el mismo editor (paso 5).
 */
export const SeccionMarca = () => {
  const cuenta = useRecordContext<Cuenta>();
  const dataProvider = useCrmDataProvider();
  const notify = useNotify();
  const refresh = useRefresh();
  const [borrador, setBorrador] = useState<BorradorMarca>(BORRADOR_VACIO);
  const [problema, setProblema] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  // Frena un doble clic antes de que React vuelva a dibujar (subiría dos logos)
  const enCurso = useRef(false);

  const colorGuardado = cuenta?.marca_color ?? "";

  // Lo guardado pasa al editor cuando cambia la cuenta (o después de guardar)
  useEffect(() => {
    setBorrador({ ...BORRADOR_VACIO, color: colorGuardado });
  }, [colorGuardado, cuenta?.marca_logo]);

  if (!cuenta) return null;

  const guardar = async () => {
    if (colorInvalido(borrador) || enCurso.current) return;
    enCurso.current = true;
    setGuardando(true);
    setProblema(null);
    try {
      await guardarMarca(
        (funcion, args) => dataProvider.rpc(funcion, args),
        cuenta.id,
        borrador,
        cuenta.marca_logo,
      );
      setBorrador((actual) => ({
        ...actual,
        archivo: null,
        quitarLogo: false,
      }));
      // Si es la propia cuenta de la plataforma, el menú se actualiza enseguida
      invalidarPerfil();
      refresh();
      notify(
        "Marca guardada: la empresa la ve la próxima vez que abra el CRM",
        {
          type: "success",
        },
      );
    } catch (causa) {
      setProblema(mensajeDe(causa));
    } finally {
      enCurso.current = false;
      setGuardando(false);
    }
  };

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">
        Con su logo y su color, la empresa ve el CRM como propio: el logo va en
        el menú, en su perfil y en la pestaña del navegador; el color, en los
        botones y los enlaces, y el fondo y el menú toman un tono que combina.
        Sus landings nuevas arrancan con estos colores.
      </p>
      <EditorMarca
        valor={borrador}
        onChange={(valor) => {
          setProblema(null);
          setBorrador(valor);
        }}
        nombre={cuenta.nombre}
        logoGuardado={urlDeLogo(cuenta.marca_logo)}
        deshabilitado={guardando}
      />
      {problema && <p className="text-sm text-destructive">{problema}</p>}
      <Button
        type="button"
        className="min-h-10"
        onClick={guardar}
        disabled={
          !hayCambiosDeMarca(borrador, colorGuardado) ||
          colorInvalido(borrador) ||
          guardando
        }
      >
        {guardando ? "Guardando…" : "Guardar la marca"}
      </Button>
    </div>
  );
};

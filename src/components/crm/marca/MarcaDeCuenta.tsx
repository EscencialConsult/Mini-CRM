import { useEffect } from "react";

import { useCrmIdentity } from "../providers/authProvider";
import { cssDeMarca, normalizarHex } from "./colores";
import { urlDeLogo } from "./marca";

const TITULO_DEALFLOW = "Dealflow";

/**
 * Aplica la marca de la cuenta a todo el CRM: el color pisa las variables del tema (botones,
 * enlaces, ítem activo del menú) y la pestaña del navegador muestra el nombre y el logo de la
 * empresa. Sin marca guardada, queda la de Dealflow.
 */
export const MarcaDeCuenta = () => {
  const { identity } = useCrmIdentity();
  const cuenta = identity?.cuenta;
  const color = normalizarHex(cuenta?.marca_color);
  const logo = urlDeLogo(cuenta?.marca_logo);
  const conMarca = !!cuenta && (!!color || !!logo);
  const nombre = cuenta?.nombre;

  // El logo propio lo usa también la pantalla de carga (shared/Cargando)
  useEffect(() => {
    if (!logo) return;
    document.documentElement.dataset.logoCuenta = logo;
    return () => {
      delete document.documentElement.dataset.logoCuenta;
    };
  }, [logo]);

  // Pestaña del navegador: «El Turquito · CRM» y su logo como ícono
  useEffect(() => {
    if (!conMarca || !nombre) return;
    const anterior = document.title;
    document.title = `${nombre} · CRM`;
    const iconos = [
      ...document.querySelectorAll<HTMLLinkElement>(
        'link[rel="icon"], link[rel="shortcut icon"]',
      ),
    ];
    const originales = iconos.map((icono) => icono.href);
    if (logo) {
      for (const icono of iconos) icono.href = logo;
    }
    return () => {
      document.title = anterior || TITULO_DEALFLOW;
      iconos.forEach((icono, i) => {
        icono.href = originales[i];
      });
    };
  }, [conMarca, nombre, logo]);

  if (!color) return null;
  // cssDeMarca solo arma variables con colores #rrggbb ya validados: no hay texto libre adentro
  return <style data-marca-cuenta>{cssDeMarca(color)}</style>;
};

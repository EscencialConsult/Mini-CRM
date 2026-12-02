import { useCrmIdentity } from "../providers/authProvider";
import { cssDeMarca, normalizarHex } from "./colores";

/**
 * Aplica el color de la cuenta a todo el CRM (botones, enlaces, ítem activo del menú) pisando las
 * variables del tema. Sin color guardado, queda el de Dealflow.
 */
export const MarcaDeCuenta = () => {
  const { identity } = useCrmIdentity();
  const color = normalizarHex(identity?.cuenta?.marca_color);
  if (!color) return null;
  // cssDeMarca solo arma variables con colores #rrggbb ya validados: no hay texto libre adentro
  return <style data-marca-cuenta>{cssDeMarca(color)}</style>;
};

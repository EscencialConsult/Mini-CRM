import { useModulos } from "../providers/authProvider";
import { ClienteRapidoCrear } from "./ClienteRapidoCrear";

/**
 * Las props de «+ Crear cliente» para el selector de cliente (AutocompleteInput) de oportunidades, tareas y
 * pedidos. Solo con el módulo Clientes: la base (política clientes_insert) rechaza el alta a quien no lo tiene,
 * aunque tenga Pedidos, Tablero o Tareas.
 */
export const useCrearClienteRapido = () => {
  const { tiene } = useModulos();
  if (!tiene("clientes")) return {};
  return {
    create: <ClienteRapidoCrear />,
    createItemLabel: (texto: string) => `+ Crear cliente "${texto}"`,
    createLabel: "+ Crear cliente nuevo",
  };
};

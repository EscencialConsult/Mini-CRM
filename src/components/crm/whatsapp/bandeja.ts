import { useQuery } from "@tanstack/react-query";

import { useCrmIdentity, useEsAdministrador } from "../providers/authProvider";
import { useCrmDataProvider } from "../providers/dataProvider";

/** La bandeja de Kapso de un número: se lee y se contesta desde la pantalla «Chats». */
export interface Bandeja {
  id: number;
  numero: string | null;
  url: string;
}

/** Las bandejas de mi cuenta. Solo las recibe su administrador; el link es una clave, no se guarda. */
export const useBandejas = () => {
  const dataProvider = useCrmDataProvider();
  const { identity } = useCrmIdentity();
  const esAdministrador = useEsAdministrador();
  return useQuery({
    queryKey: ["whatsapp", "bandejas", identity?.id],
    queryFn: () => dataProvider.rpc<Bandeja[]>("whatsapp_bandejas"),
    enabled: !!identity && esAdministrador,
    staleTime: 5 * 60 * 1000,
  });
};

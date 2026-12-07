import { useTimeout } from "ra-core";

import { Cargando } from "@/components/crm/shared/Cargando";

/**
 * Loading indicator used for slow element or page loads.
 * Works as a fallback for React Suspense boundaries.
 *
 * @see {@link https://marmelab.com/shadcn-admin-kit/docs/loading/ Loading documentation}
 */
export const Loading = ({ delay = 200 }: LoadingProps) => {
  const yaPaso = useTimeout(delay);
  return yaPaso ? <Cargando className="h-full min-h-svh" /> : null;
};

export interface LoadingProps {
  loadingPrimary?: string;
  loadingSecondary?: string;
  delay?: number;
}

"use client";

import { createContext, useContext, type ReactNode } from "react";

const TariffsConfigContext = createContext<boolean>(false);

export function TariffsConfigProvider({
  enabled,
  children,
}: {
  readonly enabled: boolean;
  readonly children: ReactNode;
}) {
  return (
    <TariffsConfigContext.Provider value={enabled}>
      {children}
    </TariffsConfigContext.Provider>
  );
}

export function useTariffsEnabled(): boolean {
  return useContext(TariffsConfigContext);
}

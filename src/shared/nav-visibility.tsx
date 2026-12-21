"use client";

import { createContext, useContext, type ReactNode } from "react";

/** Condiciones que el servidor calcula para mostrar entradas del menú que no dependen del rol. */
export type NavVisibility = Readonly<{ collectibleOrders: boolean }>;

const NavVisibilityContext = createContext<NavVisibility>({
  collectibleOrders: false,
});

export function NavVisibilityProvider({
  value,
  children,
}: {
  value: NavVisibility;
  children: ReactNode;
}) {
  return (
    <NavVisibilityContext.Provider value={value}>
      {children}
    </NavVisibilityContext.Provider>
  );
}

export const useNavVisibility = () => useContext(NavVisibilityContext);

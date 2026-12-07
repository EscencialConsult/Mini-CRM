import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import "./index.css";
import "./juego";
import App from "./App.tsx";

// Tras un deploy, un chunk viejo puede dejar de existir: una recarga trae el HTML nuevo.
// La marca en sessionStorage evita un bucle de recargas.
// Se guarda la hora: si pasó más de un minuto (otro deploy con la pestaña abierta), vale recargar otra vez.
window.addEventListener("vite:preloadError", () => {
  const clave = "chunk-reload";
  try {
    const ultima = Number(sessionStorage.getItem(clave) ?? 0);
    if (Date.now() - ultima > 60_000) {
      sessionStorage.setItem(clave, String(Date.now()));
      window.location.reload();
    }
  } catch {
    // Sin sessionStorage (modo privado estricto): se recarga una vez igual
    window.location.reload();
  }
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

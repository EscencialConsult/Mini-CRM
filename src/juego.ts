/**
 * La mitad del estilo «videojuego» que el CSS solo no consigue: `:active` dura lo
 * que dura el dedo o el botón apretado y en un clic rápido casi no se ve. Acá se
 * marca `data-pulsado` durante 90 ms desde que se toca, así el control siempre
 * llega abajo (variante `pulsado:` de index.css). La acción no se retrasa.
 */
const PULSABLES =
  'button, a[href], summary, label, [role="button"], [role="tab"], [data-pulsable]';
const DURACION = 90;

const relojes = new WeakMap<Element, number>();

const hundir = (elemento: Element | null) => {
  if (!(elemento instanceof HTMLElement)) return;
  if (elemento.matches(':disabled, [aria-disabled="true"]')) return;
  window.clearTimeout(relojes.get(elemento));
  // Atributo y no clase: React no lo pisa si vuelve a dibujar el control
  elemento.dataset.pulsado = "";
  relojes.set(
    elemento,
    window.setTimeout(() => delete elemento.dataset.pulsado, DURACION),
  );
};

// En captura: funciona aunque algún componente detenga el evento
window.addEventListener(
  "pointerdown",
  (evento) => {
    if (evento.button === 0 && evento.target instanceof Element) {
      hundir(evento.target.closest(PULSABLES));
    }
  },
  true,
);

window.addEventListener(
  "keydown",
  (evento) => {
    if (evento.repeat || (evento.key !== "Enter" && evento.key !== " ")) return;
    if (evento.target instanceof Element && evento.target.matches(PULSABLES)) {
      hundir(evento.target);
    }
  },
  true,
);

/**
 * «¡Hecho!» que sube desde el control al completar algo. Recibe la posición
 * tomada al hacer clic, porque el control puede desaparecer al guardarse.
 */
export const hecho = (caja: DOMRect, texto = "¡Hecho!") => {
  const aviso = document.createElement("span");
  aviso.className = "destello";
  aviso.setAttribute("aria-hidden", "true");
  aviso.textContent = texto;
  aviso.style.left = `${caja.left}px`;
  aviso.style.top = `${caja.top - 18}px`;
  document.body.appendChild(aviso);
  window.setTimeout(() => aviso.remove(), 850);
};

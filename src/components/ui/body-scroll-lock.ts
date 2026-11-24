let activeLocks = 0;
let savedOverflow = "";

/**
 * Bloquea el scroll del body usando un contador de referencias para evitar
 * corromper `document.body.style.overflow` cuando coexisten modales apilados.
 */
export function lockBodyScroll(): () => void {
  if (typeof document === "undefined") return () => {};
  if (activeLocks === 0) {
    savedOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
  }
  activeLocks += 1;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    activeLocks = Math.max(0, activeLocks - 1);
    if (activeLocks === 0) {
      document.body.style.overflow = savedOverflow;
    }
  };
}

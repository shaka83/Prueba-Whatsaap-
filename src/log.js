import { config } from "./config.js";

const NIVELES = { error: 0, warn: 1, info: 2, debug: 3 };
const umbral = NIVELES[config.nivelLog] ?? NIVELES.info;

function emitir(nivel, mensaje, extra) {
  if (NIVELES[nivel] > umbral) return;
  const linea = `${new Date().toISOString()} [${nivel.toUpperCase()}] ${mensaje}`;
  const salida = nivel === "error" || nivel === "warn" ? console.error : console.log;
  if (extra === undefined) salida(linea);
  else salida(linea, extra);
}

export const log = {
  error: (mensaje, extra) => emitir("error", mensaje, extra),
  warn: (mensaje, extra) => emitir("warn", mensaje, extra),
  info: (mensaje, extra) => emitir("info", mensaje, extra),
  debug: (mensaje, extra) => emitir("debug", mensaje, extra),
};

/** Oculta el grueso de un número de teléfono antes de escribirlo en un log. */
export function ofuscarTelefono(telefono) {
  if (!telefono || telefono.length < 4) return "***";
  return `***${telefono.slice(-4)}`;
}

import { db } from "./index.js";
import { config } from "../config.js";

const sentencias = {
  insertarMensaje: db.prepare(`
    INSERT INTO mensajes (telefono, rol, contenido, creado_en)
    VALUES (@telefono, @rol, @contenido, @creadoEn)
  `),

  ultimosMensajes: db.prepare(`
    SELECT rol, contenido FROM mensajes
    WHERE telefono = @telefono
    ORDER BY id DESC
    LIMIT @limite
  `),

  borrarHistorial: db.prepare(`DELETE FROM mensajes WHERE telefono = ?`),

  yaProcesado: db.prepare(`SELECT 1 FROM mensajes_procesados WHERE wa_id = ?`),
  marcarProcesado: db.prepare(`
    INSERT OR IGNORE INTO mensajes_procesados (wa_id, creado_en) VALUES (?, ?)
  `),
  limpiarProcesados: db.prepare(`DELETE FROM mensajes_procesados WHERE creado_en < ?`),

  estado: db.prepare(`SELECT * FROM conversaciones WHERE telefono = ?`),
  fijarEstado: db.prepare(`
    INSERT INTO conversaciones (telefono, atiende_humano, motivo, actualizada_en)
    VALUES (@telefono, @atiendeHumano, @motivo, @actualizadaEn)
    ON CONFLICT (telefono) DO UPDATE SET
      atiende_humano = excluded.atiende_humano,
      motivo         = excluded.motivo,
      actualizada_en = excluded.actualizada_en
  `),
};

/**
 * Devuelve el historial en el formato de `messages` de la API, del más antiguo
 * al más reciente. El contenido se guarda como JSON porque un turno del
 * asistente puede llevar bloques `tool_use` además de texto.
 */
export function historial(telefono, limite = config.historialMaximoMensajes) {
  const filas = sentencias.ultimosMensajes.all({ telefono, limite });
  const mensajes = filas.reverse().map((fila) => ({
    role: fila.rol,
    content: JSON.parse(fila.contenido),
  }));

  // La API rechaza un historial que empiece por el asistente: si el recorte
  // dejó un turno de asistente al principio, lo descartamos.
  while (mensajes.length > 0 && mensajes[0].role !== "user") mensajes.shift();
  return mensajes;
}

export function guardarMensaje(telefono, rol, contenido) {
  sentencias.insertarMensaje.run({
    telefono,
    rol,
    contenido: JSON.stringify(contenido),
    creadoEn: new Date().toISOString(),
  });
}

export function borrarHistorial(telefono) {
  sentencias.borrarHistorial.run(telefono);
}

/** WhatsApp reintenta las entregas: sin esta comprobación el agente responde dos veces. */
export function yaProcesado(waId) {
  return sentencias.yaProcesado.get(waId) !== undefined;
}

export function marcarProcesado(waId) {
  sentencias.marcarProcesado.run(waId, new Date().toISOString());
}

export function limpiarProcesadosAntiguos(dias = 7) {
  const limite = new Date(Date.now() - dias * 24 * 60 * 60 * 1000).toISOString();
  sentencias.limpiarProcesados.run(limite);
}

export function estadoConversacion(telefono) {
  return sentencias.estado.get(telefono) ?? { telefono, atiende_humano: 0, motivo: null };
}

export function derivarAHumano(telefono, motivo) {
  sentencias.fijarEstado.run({
    telefono,
    atiendeHumano: 1,
    motivo: motivo ?? null,
    actualizadaEn: new Date().toISOString(),
  });
}

export function devolverAlAgente(telefono) {
  sentencias.fijarEstado.run({
    telefono,
    atiendeHumano: 0,
    motivo: null,
    actualizadaEn: new Date().toISOString(),
  });
}

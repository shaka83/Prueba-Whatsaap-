import crypto from "node:crypto";
import { db } from "./index.js";

/** Código corto y legible que el cliente puede repetir por WhatsApp sin equivocarse. */
function generarCodigo() {
  const alfabeto = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // sin I, O, 0, 1
  let codigo = "";
  for (const byte of crypto.randomBytes(6)) codigo += alfabeto[byte % alfabeto.length];
  return `${codigo.slice(0, 3)}-${codigo.slice(3)}`;
}

const sentencias = {
  insertar: db.prepare(`
    INSERT INTO citas (codigo, telefono, nombre, servicio_id, profesional_id,
                       inicio_utc, fin_utc, estado, notas, creada_en)
    VALUES (@codigo, @telefono, @nombre, @servicioId, @profesionalId,
            @inicioUtc, @finUtc, 'confirmada', @notas, @creadaEn)
  `),

  solapadas: db.prepare(`
    SELECT * FROM citas
    WHERE estado = 'confirmada'
      AND inicio_utc < @finUtc
      AND fin_utc   > @inicioUtc
  `),

  enRango: db.prepare(`
    SELECT * FROM citas
    WHERE estado = 'confirmada'
      AND inicio_utc < @hastaUtc
      AND fin_utc   > @desdeUtc
    ORDER BY inicio_utc
  `),

  porCodigo: db.prepare(`SELECT * FROM citas WHERE codigo = ?`),

  porTelefono: db.prepare(`
    SELECT * FROM citas
    WHERE telefono = @telefono
      AND estado = 'confirmada'
      AND inicio_utc >= @desdeUtc
    ORDER BY inicio_utc
  `),

  cancelar: db.prepare(`UPDATE citas SET estado = 'cancelada' WHERE codigo = ? AND estado = 'confirmada'`),

  mover: db.prepare(`
    UPDATE citas
    SET inicio_utc = @inicioUtc, fin_utc = @finUtc, profesional_id = @profesionalId,
        recordatorio_enviado = 0
    WHERE codigo = @codigo AND estado = 'confirmada'
  `),

  pendientesRecordatorio: db.prepare(`
    SELECT * FROM citas
    WHERE estado = 'confirmada'
      AND recordatorio_enviado = 0
      AND inicio_utc > @ahoraUtc
      AND inicio_utc <= @limiteUtc
    ORDER BY inicio_utc
  `),

  marcarRecordada: db.prepare(`UPDATE citas SET recordatorio_enviado = 1 WHERE id = ?`),
};

export function citasEnRango(desdeUtc, hastaUtc) {
  return sentencias.enRango.all({ desdeUtc, hastaUtc });
}

export function citaPorCodigo(codigo) {
  return sentencias.porCodigo.get(codigo.trim().toUpperCase()) ?? null;
}

export function citasDeCliente(telefono, desdeUtc) {
  return sentencias.porTelefono.all({ telefono, desdeUtc });
}

/**
 * Reserva un bloque comprobando el solapamiento dentro de la misma transacción,
 * de modo que dos conversaciones simultáneas no puedan quedarse con la misma hora.
 * Devuelve la cita creada, o null si el profesional acaba de ocuparse.
 */
export const reservar = db.transaction(({ telefono, nombre, servicioId, profesionalId, inicioUtc, finUtc, notas }) => {
  const ocupado = sentencias.solapadas
    .all({ inicioUtc, finUtc })
    .some((cita) => cita.profesional_id === profesionalId);
  if (ocupado) return null;

  const codigo = generarCodigo();
  sentencias.insertar.run({
    codigo,
    telefono,
    nombre,
    servicioId,
    profesionalId,
    inicioUtc,
    finUtc,
    notas: notas ?? null,
    creadaEn: new Date().toISOString(),
  });
  return sentencias.porCodigo.get(codigo);
});

export const cancelar = db.transaction((codigo) => {
  return sentencias.cancelar.run(codigo.trim().toUpperCase()).changes > 0;
});

/** Mueve una cita existente, comprobando el nuevo hueco en la misma transacción. */
export const mover = db.transaction(({ codigo, inicioUtc, finUtc, profesionalId }) => {
  const normalizado = codigo.trim().toUpperCase();
  const ocupado = sentencias.solapadas
    .all({ inicioUtc, finUtc })
    .some((cita) => cita.profesional_id === profesionalId && cita.codigo !== normalizado);
  if (ocupado) return null;

  const cambios = sentencias.mover.run({ codigo: normalizado, inicioUtc, finUtc, profesionalId }).changes;
  return cambios > 0 ? sentencias.porCodigo.get(normalizado) : null;
});

export function citasPendientesDeRecordatorio(ahoraUtc, limiteUtc) {
  return sentencias.pendientesRecordatorio.all({ ahoraUtc, limiteUtc });
}

export function marcarRecordatorioEnviado(id) {
  sentencias.marcarRecordada.run(id);
}

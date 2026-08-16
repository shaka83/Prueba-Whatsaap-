import { DateTime, Interval } from "luxon";

/** Luxon numera los días 1..7 empezando en lunes. */
const DIAS_SEMANA = ["lunes", "martes", "miercoles", "jueves", "viernes", "sabado", "domingo"];

export function servicioPorId(negocio, servicioId) {
  return negocio.servicios.find((s) => s.id === servicioId) ?? null;
}

export function profesionalPorId(negocio, profesionalId) {
  return negocio.profesionales.find((p) => p.id === profesionalId) ?? null;
}

export function profesionalesDeServicio(negocio, servicioId) {
  return negocio.profesionales.filter((p) => (p.servicios ?? []).includes(servicioId));
}

export function ahora(negocio) {
  return DateTime.now().setZone(negocio.zonaHoraria);
}

/**
 * Convierte una fecha/hora local del negocio (ej. "2026-08-20T15:00") a un
 * DateTime en la zona del negocio. Devuelve null si no se puede interpretar.
 */
export function interpretarLocal(negocio, texto) {
  if (typeof texto !== "string") return null;
  const fecha = DateTime.fromISO(texto.trim(), { zone: negocio.zonaHoraria, setZone: true });
  if (!fecha.isValid) return null;
  return fecha.setZone(negocio.zonaHoraria);
}

export function aUtc(fecha) {
  return fecha.toUTC().toISO({ suppressMilliseconds: true });
}

export function desdeUtc(negocio, isoUtc) {
  return DateTime.fromISO(isoUtc, { zone: "utc" }).setZone(negocio.zonaHoraria);
}

export function esFeriado(negocio, fecha) {
  return (negocio.feriados ?? []).includes(fecha.toISODate());
}

function construirBloques(horario, fecha) {
  const nombreDia = DIAS_SEMANA[fecha.weekday - 1];
  const bloques = horario?.[nombreDia] ?? [];

  return bloques.map(([apertura, cierre]) => {
    const [ha, ma] = apertura.split(":").map(Number);
    const [hc, mc] = cierre.split(":").map(Number);
    return Interval.fromDateTimes(
      fecha.set({ hour: ha, minute: ma, second: 0, millisecond: 0 }),
      fecha.set({ hour: hc, minute: mc, second: 0, millisecond: 0 }),
    );
  });
}

/** Bloques de trabajo de un día concreto, como intervalos de Luxon. */
export function bloquesDeTrabajo(negocio, fecha) {
  if (esFeriado(negocio, fecha)) return [];
  return construirBloques(negocio.horario, fecha);
}

/**
 * Bloques de trabajo de un profesional concreto en un día. Si el profesional
 * tiene su propio `horario` (útil cuando cada uno atiende días y horas
 * distintas, como en un centro con varios especialistas), se usa ese en vez
 * del horario general del negocio. Un feriado bloquea a todos por igual.
 */
export function bloquesDeTrabajoDe(negocio, profesional, fecha) {
  if (esFeriado(negocio, fecha)) return [];
  return construirBloques(profesional?.horario ?? negocio.horario, fecha);
}

/**
 * Huecos libres de un día para un servicio.
 *
 * `citas` son las reservas confirmadas que puedan solapar ese día, tal como
 * salen de la base de datos (con `inicio_utc`, `fin_utc`, `profesional_id`).
 * Se pasan como argumento en lugar de consultarlas aquí para que esta función
 * sea pura y comprobable con tests.
 */
export function huecosDelDia(negocio, fecha, servicioId, citas, momentoActual, profesionalPreferido = null) {
  const servicio = servicioPorId(negocio, servicioId);
  if (!servicio) return [];

  let candidatos = profesionalesDeServicio(negocio, servicioId);
  if (profesionalPreferido) {
    candidatos = candidatos.filter((p) => p.id === profesionalPreferido);
  }
  if (candidatos.length === 0) return [];

  const dia = fecha.startOf("day");
  const duracion = { minutes: servicio.duracionMinutos };
  const paso = { minutes: negocio.intervaloMinutos };
  const noAntesDe = momentoActual.plus({ hours: negocio.anticipacionMinimaHoras });
  const noDespuesDe = momentoActual.plus({ days: negocio.diasMaximosAdelanto }).endOf("day");

  // Precalcula, por profesional, los intervalos ya ocupados.
  const ocupados = new Map(candidatos.map((p) => [p.id, []]));
  for (const cita of citas) {
    if (!ocupados.has(cita.profesional_id)) continue;
    ocupados.get(cita.profesional_id).push(
      Interval.fromDateTimes(
        DateTime.fromISO(cita.inicio_utc, { zone: "utc" }),
        DateTime.fromISO(cita.fin_utc, { zone: "utc" }),
      ),
    );
  }

  // Cada profesional puede tener su propia grilla de horario (ver
  // bloquesDeTrabajoDe), así que se recorre uno por uno y los huecos con el
  // mismo inicio exacto se agrupan: si dos profesionales coinciden a la misma
  // hora, el cliente ve un solo horario con ambas opciones.
  const porInicio = new Map();

  for (const profesional of candidatos) {
    for (const bloque of bloquesDeTrabajoDe(negocio, profesional, dia)) {
      let inicio = bloque.start;

      while (inicio.plus(duracion) <= bloque.end) {
        const propuesto = Interval.fromDateTimes(inicio, inicio.plus(duracion));

        const dentroDeVentana = inicio >= noAntesDe && inicio <= noDespuesDe;
        const libre = !ocupados.get(profesional.id).some((ocupado) => ocupado.overlaps(propuesto));

        if (dentroDeVentana && libre) {
          const clave = inicio.toMillis();
          if (!porInicio.has(clave)) {
            porInicio.set(clave, { inicio, fin: propuesto.end, profesionales: [] });
          }
          porInicio.get(clave).profesionales.push({ id: profesional.id, nombre: profesional.nombre });
        }

        inicio = inicio.plus(paso);
      }
    }
  }

  return [...porInicio.values()].sort((a, b) => a.inicio.toMillis() - b.inicio.toMillis());
}

/** Recorre varios días y devuelve como mucho `limite` huecos. */
export function buscarHuecos(negocio, { servicioId, desde, hasta, citas, momentoActual, profesionalId = null, limite = 12 }) {
  const resultados = [];
  let dia = desde.startOf("day");
  const ultimoDia = hasta.startOf("day");

  while (dia <= ultimoDia && resultados.length < limite) {
    const delDia = huecosDelDia(negocio, dia, servicioId, citas, momentoActual, profesionalId);
    for (const hueco of delDia) {
      resultados.push(hueco);
      if (resultados.length >= limite) break;
    }
    dia = dia.plus({ days: 1 });
  }

  return resultados;
}

/**
 * Comprueba si un inicio concreto es reservable y devuelve quién lo puede atender.
 * Es la validación que corre justo antes de escribir en la base de datos.
 */
export function verificarHueco(negocio, { servicioId, inicio, citas, momentoActual, profesionalId = null }) {
  const servicio = servicioPorId(negocio, servicioId);
  if (!servicio) return { ok: false, motivo: "servicio_desconocido" };

  if (profesionalId && !profesionalPorId(negocio, profesionalId)) {
    return { ok: false, motivo: "profesional_desconocido" };
  }

  if (inicio < momentoActual) return { ok: false, motivo: "en_el_pasado" };
  if (inicio < momentoActual.plus({ hours: negocio.anticipacionMinimaHoras })) {
    return { ok: false, motivo: "demasiado_pronto" };
  }
  if (inicio > momentoActual.plus({ days: negocio.diasMaximosAdelanto })) {
    return { ok: false, motivo: "demasiado_lejos" };
  }

  const huecos = huecosDelDia(negocio, inicio, servicioId, citas, momentoActual, profesionalId);
  const exacto = huecos.find((h) => h.inicio.toMillis() === inicio.toMillis());
  if (!exacto) return { ok: false, motivo: "no_disponible" };

  return { ok: true, hueco: exacto, servicio };
}

/** "jueves 21 de agosto a las 15:30" — para que el agente no invente formatos. */
export function formatearLargo(fecha) {
  return fecha.setLocale("es").toFormat("cccc d 'de' LLLL 'a las' HH:mm");
}

export function formatearCorto(fecha) {
  return fecha.setLocale("es").toFormat("ccc d LLL HH:mm");
}

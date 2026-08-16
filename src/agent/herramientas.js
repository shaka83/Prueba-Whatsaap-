import { negocio } from "../config.js";
import * as citasRepo from "../db/citas.js";
import { derivarAHumano } from "../db/conversaciones.js";
import {
  aUtc,
  ahora,
  buscarHuecos,
  desdeUtc,
  formatearCorto,
  formatearLargo,
  interpretarLocal,
  profesionalPorId,
  servicioPorId,
  verificarHueco,
} from "../agenda/disponibilidad.js";

/** Esquemas que ve el modelo. Las descripciones dicen *cuándo* llamar, no solo qué hace. */
export const esquemas = [
  {
    name: "buscar_disponibilidad",
    description:
      "Consulta las horas realmente libres para un servicio. Llámala siempre antes de ofrecer o confirmar una hora al cliente, incluso si ya consultaste hace unos mensajes: la agenda cambia. Si el cliente no dio fecha, no pases 'desde' ni 'hasta' y se buscarán los próximos días.",
    input_schema: {
      type: "object",
      properties: {
        servicio_id: {
          type: "string",
          description: `El id del servicio. Valores válidos: ${negocio.servicios.map((s) => s.id).join(", ")}.`,
        },
        desde: {
          type: "string",
          description:
            "Fecha o fecha y hora desde la que buscar, en hora local del negocio (YYYY-MM-DD o YYYY-MM-DDTHH:MM). Si el cliente dijo 'el jueves', pon ese jueves.",
        },
        hasta: {
          type: "string",
          description: "Fecha límite de la búsqueda (YYYY-MM-DD). Por defecto, una semana después de 'desde'.",
        },
        profesional_id: {
          type: "string",
          description: `Solo si el cliente pidió a alguien en concreto. Valores válidos: ${negocio.profesionales.map((p) => p.id).join(", ")}.`,
        },
      },
      required: ["servicio_id"],
    },
  },
  {
    name: "agendar_cita",
    description:
      "Reserva la cita en la agenda. Llámala solo cuando tengas confirmados el servicio, la fecha y hora exactas, y el nombre del cliente. Devuelve el código de la reserva, que debes darle al cliente.",
    input_schema: {
      type: "object",
      properties: {
        servicio_id: { type: "string", description: "El id del servicio a reservar." },
        inicio: {
          type: "string",
          description: "Fecha y hora de inicio en hora local del negocio, formato YYYY-MM-DDTHH:MM.",
        },
        nombre: { type: "string", description: "Nombre con el que el cliente quiere que quede la reserva." },
        profesional_id: {
          type: "string",
          description: "Solo si el cliente pidió a alguien en concreto. Si no, se asigna automáticamente.",
        },
        notas: {
          type: "string",
          description: "Detalle relevante que el cliente haya mencionado (ej. 'viene con su hijo'). Opcional.",
        },
      },
      required: ["servicio_id", "inicio", "nombre"],
    },
  },
  {
    name: "mis_citas",
    description:
      "Lista las próximas citas confirmadas de este cliente. Úsala cuando pregunte qué tiene agendado, o cuando quiera cancelar o cambiar una cita y no te haya dado el código.",
    input_schema: { type: "object", properties: {} },
  },
  {
    name: "cancelar_cita",
    description:
      "Cancela una cita de este cliente. Confirma con él antes de llamarla: cancelar no se puede deshacer.",
    input_schema: {
      type: "object",
      properties: { codigo: { type: "string", description: "Código de la cita, por ejemplo ABC-123." } },
      required: ["codigo"],
    },
  },
  {
    name: "reprogramar_cita",
    description:
      "Mueve una cita existente de este cliente a otra hora. Comprueba antes con buscar_disponibilidad que la hora nueva esté libre.",
    input_schema: {
      type: "object",
      properties: {
        codigo: { type: "string", description: "Código de la cita a mover." },
        nuevo_inicio: {
          type: "string",
          description: "Nueva fecha y hora en hora local del negocio, formato YYYY-MM-DDTHH:MM.",
        },
      },
      required: ["codigo", "nuevo_inicio"],
    },
  },
  {
    name: "derivar_a_humano",
    description:
      "Marca la conversación para que la atienda una persona del negocio, y deja de responder automáticamente. Úsala ante un reclamo, una petición que no puedas resolver con las otras herramientas, o si el cliente pide hablar con alguien. Después de llamarla, dile al cliente que un compañero le escribirá.",
    input_schema: {
      type: "object",
      properties: {
        motivo: { type: "string", description: "Por qué hace falta una persona, en una frase." },
      },
      required: ["motivo"],
    },
  },
];

/** Citas confirmadas que puedan solapar el rango indicado. */
function citasDelRango(inicio, fin) {
  return citasRepo.citasEnRango(aUtc(inicio.startOf("day")), aUtc(fin.endOf("day")));
}

function describirCita(cita) {
  const inicio = desdeUtc(negocio, cita.inicio_utc);
  const servicio = servicioPorId(negocio, cita.servicio_id);
  const profesional = profesionalPorId(negocio, cita.profesional_id);
  return {
    codigo: cita.codigo,
    servicio: servicio?.nombre ?? cita.servicio_id,
    cuando: formatearLargo(inicio),
    inicio_iso: inicio.toISO(),
    profesional: profesional?.nombre ?? cita.profesional_id,
    nombre_cliente: cita.nombre,
    notas: cita.notas ?? undefined,
  };
}

const MOTIVOS = {
  servicio_desconocido: "Ese servicio no existe en el catálogo.",
  profesional_desconocido: "Ese profesional no existe.",
  en_el_pasado: "Esa fecha y hora ya pasaron.",
  demasiado_pronto: `Hay que reservar con al menos ${negocio.anticipacionMinimaHoras} horas de anticipación.`,
  demasiado_lejos: `Solo se puede reservar con hasta ${negocio.diasMaximosAdelanto} días de anticipación.`,
  no_disponible: "Esa hora no está disponible: puede estar fuera de horario, ser feriado, o estar ya ocupada.",
};

/**
 * Construye los ejecutores atados a un teléfono concreto.
 *
 * El teléfono viene del webhook, nunca de lo que diga el modelo: así una cita
 * solo puede consultarse, moverse o cancelarse desde el número que la creó.
 */
export function crearEjecutores(telefono) {
  const ejecutores = {
    buscar_disponibilidad(entrada) {
      const servicio = servicioPorId(negocio, entrada.servicio_id);
      if (!servicio) {
        return { error: `No existe el servicio '${entrada.servicio_id}'.`, servicios_validos: negocio.servicios.map((s) => s.id) };
      }

      const momento = ahora(negocio);
      const desde = entrada.desde ? interpretarLocal(negocio, entrada.desde) : momento;
      if (!desde) return { error: "No entendí la fecha 'desde'. Usa YYYY-MM-DD o YYYY-MM-DDTHH:MM." };

      const hasta = entrada.hasta ? interpretarLocal(negocio, entrada.hasta) : desde.plus({ days: 7 });
      if (!hasta) return { error: "No entendí la fecha 'hasta'. Usa YYYY-MM-DD." };
      if (hasta < desde) return { error: "'hasta' es anterior a 'desde'." };

      const tope = momento.plus({ days: negocio.diasMaximosAdelanto });
      const finBusqueda = hasta > tope ? tope : hasta;

      const huecos = buscarHuecos(negocio, {
        servicioId: entrada.servicio_id,
        desde: desde < momento ? momento : desde,
        hasta: finBusqueda,
        citas: citasDelRango(desde, finBusqueda),
        momentoActual: momento,
        profesionalId: entrada.profesional_id ?? null,
        limite: 12,
      });

      if (huecos.length === 0) {
        return {
          servicio: servicio.nombre,
          horas_libres: [],
          nota: "No hay huecos en ese rango. Prueba con un rango de fechas más amplio antes de decirle al cliente que no hay nada.",
        };
      }

      return {
        servicio: servicio.nombre,
        duracion_minutos: servicio.duracionMinutos,
        horas_libres: huecos.map((h) => ({
          inicio: h.inicio.toFormat("yyyy-LL-dd'T'HH:mm"),
          cuando: formatearCorto(h.inicio),
          profesionales: h.profesionales.map((p) => p.nombre),
        })),
      };
    },

    agendar_cita(entrada) {
      const momento = ahora(negocio);
      const inicio = interpretarLocal(negocio, entrada.inicio);
      if (!inicio) return { error: "No entendí la fecha de inicio. Usa YYYY-MM-DDTHH:MM en hora local." };

      const nombre = (entrada.nombre ?? "").trim();
      if (nombre.length < 2) return { error: "Falta el nombre del cliente." };

      const verificacion = verificarHueco(negocio, {
        servicioId: entrada.servicio_id,
        inicio,
        citas: citasDelRango(inicio, inicio),
        momentoActual: momento,
        profesionalId: entrada.profesional_id ?? null,
      });

      if (!verificacion.ok) {
        return { error: MOTIVOS[verificacion.motivo] ?? "No se puede reservar esa hora.", motivo: verificacion.motivo };
      }

      const profesional = verificacion.hueco.profesionales[0];
      const fin = inicio.plus({ minutes: verificacion.servicio.duracionMinutos });

      const cita = citasRepo.reservar({
        telefono,
        nombre,
        servicioId: entrada.servicio_id,
        profesionalId: profesional.id,
        inicioUtc: aUtc(inicio),
        finUtc: aUtc(fin),
        notas: entrada.notas ?? null,
      });

      if (!cita) {
        return { error: "Justo ahora alguien tomó esa hora. Consulta la disponibilidad de nuevo y ofrece otra." };
      }

      return { reservada: true, ...describirCita(cita) };
    },

    mis_citas() {
      const citas = citasRepo.citasDeCliente(telefono, aUtc(ahora(negocio)));
      if (citas.length === 0) return { citas: [], nota: "Este cliente no tiene citas próximas." };
      return { citas: citas.map(describirCita) };
    },

    cancelar_cita(entrada) {
      const cita = citasRepo.citaPorCodigo(entrada.codigo ?? "");
      if (!cita || cita.telefono !== telefono) {
        return { error: "No encuentro una cita con ese código a nombre de este número." };
      }
      if (cita.estado !== "confirmada") return { error: "Esa cita ya estaba cancelada." };

      const ok = citasRepo.cancelar(cita.codigo);
      if (!ok) return { error: "No se pudo cancelar. Vuelve a intentarlo." };
      return { cancelada: true, codigo: cita.codigo, cuando: formatearLargo(desdeUtc(negocio, cita.inicio_utc)) };
    },

    reprogramar_cita(entrada) {
      const cita = citasRepo.citaPorCodigo(entrada.codigo ?? "");
      if (!cita || cita.telefono !== telefono) {
        return { error: "No encuentro una cita con ese código a nombre de este número." };
      }
      if (cita.estado !== "confirmada") return { error: "Esa cita está cancelada; habría que crear una nueva." };

      const momento = ahora(negocio);
      const nuevoInicio = interpretarLocal(negocio, entrada.nuevo_inicio);
      if (!nuevoInicio) return { error: "No entendí la nueva fecha. Usa YYYY-MM-DDTHH:MM en hora local." };

      const verificacion = verificarHueco(negocio, {
        servicioId: cita.servicio_id,
        inicio: nuevoInicio,
        citas: citasDelRango(nuevoInicio, nuevoInicio).filter((c) => c.codigo !== cita.codigo),
        momentoActual: momento,
      });

      if (!verificacion.ok) {
        return { error: MOTIVOS[verificacion.motivo] ?? "No se puede mover a esa hora.", motivo: verificacion.motivo };
      }

      const profesional = verificacion.hueco.profesionales[0];
      const fin = nuevoInicio.plus({ minutes: verificacion.servicio.duracionMinutos });

      const movida = citasRepo.mover({
        codigo: cita.codigo,
        inicioUtc: aUtc(nuevoInicio),
        finUtc: aUtc(fin),
        profesionalId: profesional.id,
      });

      if (!movida) return { error: "Justo ahora alguien tomó esa hora. Ofrece otra." };
      return { reprogramada: true, ...describirCita(movida) };
    },

    derivar_a_humano(entrada) {
      derivarAHumano(telefono, entrada.motivo ?? null);
      return {
        derivada: true,
        nota: "La conversación queda marcada para atención humana. Despídete indicando que un compañero escribirá pronto.",
      };
    },
  };

  return ejecutores;
}

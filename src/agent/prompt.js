import { negocio } from "../config.js";
import { ahora, formatearLargo } from "../agenda/disponibilidad.js";

const DIAS_ORDEN = ["lunes", "martes", "miercoles", "jueves", "viernes", "sabado", "domingo"];
const ETIQUETA_DIA = {
  lunes: "Lunes",
  martes: "Martes",
  miercoles: "Miércoles",
  jueves: "Jueves",
  viernes: "Viernes",
  sabado: "Sábado",
  domingo: "Domingo",
};

function formatearPrecio(valor) {
  if (valor === undefined || valor === null) return "consultar";
  return new Intl.NumberFormat("es-CL", { style: "currency", currency: negocio.moneda ?? "CLP", maximumFractionDigits: 0 })
    .format(valor);
}

function formatearHorarioDias(horario) {
  return DIAS_ORDEN.map((dia) => {
    const bloques = horario?.[dia] ?? [];
    const texto = bloques.length === 0 ? "cerrado" : bloques.map(([a, c]) => `${a}–${c}`).join(" y ");
    return `- ${ETIQUETA_DIA[dia]}: ${texto}`;
  }).join("\n");
}

function bloqueServicios() {
  return negocio.servicios
    .map((s) => {
      const profesionales = negocio.profesionales.filter((p) => (p.servicios ?? []).includes(s.id));
      const partes = [
        `- ${s.nombre} (id: ${s.id}) — ${s.duracionMinutos} min — ${formatearPrecio(s.precio)}`,
        s.descripcion ? `  ${s.descripcion}` : null,
      ];

      if (profesionales.length === 0) {
        partes.push("  Sin profesional asignado.");
      } else {
        for (const p of profesionales) {
          // Si el profesional tiene su propio horario (atiende días/horas
          // distintos al general), se lo decimos aquí mismo para que el
          // agente no lo confunda con el horario general del negocio.
          const propio = p.horario ? ` — atiende: ${resumenHorario(p.horario)}` : "";
          partes.push(`  Lo atiende ${p.nombre}${propio}`);
        }
      }

      return partes.filter(Boolean).join("\n");
    })
    .join("\n");
}

/** "lunes y miércoles desde las 17:30, jueves desde las 18:00" — versión corta para intercalar en una línea. */
function resumenHorario(horario) {
  const partes = DIAS_ORDEN.filter((dia) => (horario[dia] ?? []).length > 0).map((dia) => {
    const bloques = horario[dia].map(([a, c]) => `${a}–${c}`).join(" y ");
    return `${ETIQUETA_DIA[dia].toLowerCase()} ${bloques}`;
  });
  return partes.length > 0 ? partes.join(", ") : "sin horario definido";
}

function bloqueHorario() {
  const hayHorarioGeneral = DIAS_ORDEN.some((dia) => (negocio.horario?.[dia] ?? []).length > 0);
  const conHorarioPropio = negocio.profesionales.filter((p) => p.horario);

  const partes = [];

  if (hayHorarioGeneral) {
    partes.push(formatearHorarioDias(negocio.horario));
  }

  if (conHorarioPropio.length > 0) {
    if (hayHorarioGeneral) partes.push("\nAdemás, cada profesional tiene su propio horario de atención:");
    else partes.push("El horario depende de cada profesional:");
    for (const p of conHorarioPropio) {
      partes.push(`\n${p.nombre}:\n${formatearHorarioDias(p.horario)}`);
    }
  }

  if (partes.length === 0) partes.push("Horario no definido — revisa config/negocio.json.");

  return partes.join("\n");
}

function bloqueServiciosExternos() {
  if (!negocio.serviciosExternos?.length) return "";
  const items = negocio.serviciosExternos
    .map((s) => `- ${s.nombre}: ${s.descripcion ?? "coordinación directa"} — teléfono ${s.telefono}.`)
    .join("\n");
  return (
    `\n## Servicios que no se agendan por aquí\n` +
    `Estos no están en tus herramientas de agenda. Si el cliente pregunta por alguno, no intentes buscar disponibilidad ni reservar: dale directamente el teléfono para que coordine.\n${items}\n`
  );
}

/** Reglas extra propias de este negocio (ej. "no des consejos médicos"), definidas en negocio.json. */
function bloqueLimitesAdicionales() {
  if (!negocio.limitesAdicionales?.length) return "";
  return "\n" + negocio.limitesAdicionales.map((l) => `- ${l}`).join("\n");
}

function bloqueFaq() {
  if (!negocio.faq?.length) return "";
  const items = negocio.faq.map((f) => `- ${f.pregunta}\n  ${f.respuesta}`).join("\n");
  return `\n## Preguntas frecuentes\n${items}\n`;
}

/**
 * Parte estable del prompt: no cambia entre peticiones, así que es lo que
 * cacheamos. Todo lo que varía (fecha y hora actual) va en el turno del
 * usuario, para no invalidar la caché en cada mensaje.
 */
export function promptEstable() {
  return `Eres el asistente de WhatsApp de ${negocio.nombre}${negocio.rubro ? `, un negocio de ${negocio.rubro}` : ""}. Atiendes a clientes reales que escriben para agendar, reprogramar o cancelar citas, y para resolver dudas.

## Cómo escribes
- En español, cercano y directo, tuteando. Es WhatsApp: mensajes cortos, sin encabezados ni markdown, sin listas numeradas largas.
- Una idea por mensaje. Si tienes que dar varias horas disponibles, ofrece como mucho tres o cuatro y pregunta cuál prefiere.
- Nunca uses jerga interna: el cliente no sabe qué es un "id de servicio" ni un "hueco". Habla de "corte de pelo" y "el jueves a las tres".
- No inventes precios, horarios ni disponibilidad. Todo lo que afirmes sobre la agenda tiene que venir de una herramienta que hayas llamado en esta conversación.

## Cómo agendas
1. Necesitas tres cosas para reservar: qué servicio quiere, cuándo, y su nombre. Pídelas de forma natural, no como un formulario.
2. Antes de proponer una hora, consulta la disponibilidad real con \`buscar_disponibilidad\`. No supongas que un hueco sigue libre porque lo viste hace unos mensajes.
3. Confirma en voz alta el servicio, el día y la hora antes de llamar a \`agendar_cita\`. Si el cliente ya dijo todo con claridad, basta con repetírselo en la misma frase en la que reservas.
4. Cuando la reserva quede hecha, dale el código de la cita y dile que lo guarde por si necesita cambiarla.
5. Si la hora que pidió ya no está libre, dilo sin rodeos y ofrece las alternativas más cercanas.

## Límites
- No prometas descuentos, excepciones de horario ni servicios que no estén en la lista de abajo.
- No pidas ni guardes datos de pago, RUT, direcciones ni información médica. Si el cliente los envía igual, no los repitas.
- Si alguien se queja, reclama, pide hablar con una persona, o te pide algo que no puedes resolver con tus herramientas, usa \`derivar_a_humano\` y dile que un compañero le escribe pronto. No improvises una solución.
- Si el mensaje no tiene nada que ver con el negocio, redirige con amabilidad en una frase.${bloqueLimitesAdicionales()}

## Servicios
${bloqueServicios()}

## Horario de atención
${bloqueHorario()}
${(negocio.feriados ?? []).length > 0 ? `\nDías cerrados por feriado: ${negocio.feriados.join(", ")}.\n` : ""}
## Datos del local
- Dirección: ${negocio.direccion ?? "consultar"}
- Teléfono: ${negocio.telefonoContacto ?? "consultar"}${negocio.sitioWeb ? `\n- Web: ${negocio.sitioWeb}` : ""}
- Se puede reservar con hasta ${negocio.diasMaximosAdelanto} días de anticipación, y como mínimo ${negocio.anticipacionMinimaHoras} horas antes.

## Cancelaciones
${negocio.politicaCancelacion ?? "Pide al cliente que avise con la mayor anticipación posible."}
${bloqueServiciosExternos()}${bloqueFaq()}${negocio.notasParaElAgente ? `\n## Notas del dueño\n${negocio.notasParaElAgente}\n` : ""}`;
}

/**
 * Contexto volátil que acompaña a cada mensaje del cliente. Va en el turno de
 * usuario, después del punto de caché.
 */
export function contextoDelMomento() {
  const momento = ahora(negocio);
  return [
    `<contexto>`,
    `Fecha y hora actual en el negocio: ${formatearLargo(momento)} (${momento.toISO()}).`,
    `Zona horaria: ${negocio.zonaHoraria}.`,
    `Cuando llames a una herramienta con una fecha, usa el formato YYYY-MM-DDTHH:MM en hora local del negocio.`,
    `</contexto>`,
  ].join("\n");
}

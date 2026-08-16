import Anthropic from "@anthropic-ai/sdk";
import { config } from "../config.js";
import { log, ofuscarTelefono } from "../log.js";
import { guardarMensaje, historial } from "../db/conversaciones.js";
import { contextoDelMomento, promptEstable } from "./prompt.js";
import { crearEjecutores, esquemas } from "./herramientas.js";

const cliente = new Anthropic({ apiKey: config.claude.apiKey });

// La parte estable del prompt no cambia entre peticiones, así que la
// calculamos una vez y la marcamos para caché: en una conversación de varios
// mensajes se lee en lugar de reprocesarse.
const sistema = [
  { type: "text", text: promptEstable(), cache_control: { type: "ephemeral" } },
];

function textoDeLaRespuesta(bloques) {
  return bloques
    .filter((b) => b.type === "text")
    .map((b) => b.text.trim())
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Procesa un mensaje del cliente y devuelve lo que hay que responderle.
 *
 * Es un bucle de uso de herramientas escrito a mano: pedimos una respuesta,
 * ejecutamos las herramientas que pida, le devolvemos los resultados, y
 * repetimos hasta que deje de pedir herramientas.
 */
export async function responder(telefono, textoUsuario) {
  const ejecutores = crearEjecutores(telefono);

  const turnoUsuario = [
    { type: "text", text: contextoDelMomento() },
    { type: "text", text: textoUsuario },
  ];

  const mensajes = [...historial(telefono), { role: "user", content: turnoUsuario }];
  guardarMensaje(telefono, "user", turnoUsuario);

  let derivadaAHumano = false;

  for (let vuelta = 0; vuelta < config.claude.maxVueltasHerramientas; vuelta++) {
    const respuesta = await cliente.messages.create({
      model: config.claude.modelo,
      max_tokens: config.claude.maxTokens,
      output_config: { effort: config.claude.esfuerzo },
      system: sistema,
      tools: esquemas,
      messages: mensajes,
    });

    log.debug(
      `[${ofuscarTelefono(telefono)}] vuelta ${vuelta} · stop=${respuesta.stop_reason} · ` +
        `in=${respuesta.usage.input_tokens} out=${respuesta.usage.output_tokens} ` +
        `cache_lectura=${respuesta.usage.cache_read_input_tokens ?? 0}`,
    );

    if (respuesta.stop_reason === "refusal") {
      log.warn(`[${ofuscarTelefono(telefono)}] el modelo declinó responder`);
      return {
        texto: "Perdona, con eso no te puedo ayudar por aquí. Si quieres, escríbeme para agendar una hora.",
        derivadaAHumano: false,
      };
    }

    mensajes.push({ role: "assistant", content: respuesta.content });
    guardarMensaje(telefono, "assistant", respuesta.content);

    const llamadas = respuesta.content.filter((b) => b.type === "tool_use");

    if (llamadas.length === 0) {
      const texto = textoDeLaRespuesta(respuesta.content);
      return {
        texto: texto || "Perdona, se me cruzaron los cables. ¿Me lo repites?",
        derivadaAHumano,
      };
    }

    const resultados = [];
    for (const llamada of llamadas) {
      const ejecutor = ejecutores[llamada.name];
      let salida;

      if (!ejecutor) {
        log.error(`[${ofuscarTelefono(telefono)}] herramienta desconocida: ${llamada.name}`);
        salida = { error: `La herramienta '${llamada.name}' no existe.` };
      } else {
        try {
          salida = ejecutor(llamada.input ?? {});
          if (llamada.name === "derivar_a_humano" && salida?.derivada) derivadaAHumano = true;
        } catch (err) {
          log.error(`[${ofuscarTelefono(telefono)}] fallo en ${llamada.name}: ${err.message}`);
          salida = { error: "Hubo un problema técnico con esa consulta. Discúlpate y ofrece intentarlo de nuevo." };
        }
      }

      log.debug(`[${ofuscarTelefono(telefono)}] ${llamada.name} →`, salida);

      resultados.push({
        type: "tool_result",
        tool_use_id: llamada.id,
        content: JSON.stringify(salida),
        is_error: Boolean(salida?.error),
      });
    }

    mensajes.push({ role: "user", content: resultados });
    guardarMensaje(telefono, "user", resultados);
  }

  log.warn(`[${ofuscarTelefono(telefono)}] se agotaron las vueltas de herramientas`);
  return {
    texto: "Perdona, se me está complicando resolver esto. Le paso tu mensaje a un compañero para que te escriba.",
    derivadaAHumano: true,
  };
}

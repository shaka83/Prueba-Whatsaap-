import crypto from "node:crypto";
import express from "express";
import { config } from "../config.js";
import { log, ofuscarTelefono } from "../log.js";
import { responder } from "../agent/agente.js";
import { enviarTexto, marcarLeido } from "./cliente.js";
import { estadoConversacion, marcarProcesado, yaProcesado } from "../db/conversaciones.js";

export const router = express.Router();

/**
 * Meta firma cada entrega con HMAC-SHA256 sobre el cuerpo crudo. Sin esta
 * comprobación, cualquiera que conozca la URL puede inyectar mensajes falsos.
 */
export function firmaValida(cuerpoCrudo, cabecera) {
  if (!cabecera || !cabecera.startsWith("sha256=")) return false;

  const esperada = crypto
    .createHmac("sha256", config.whatsapp.appSecret)
    .update(cuerpoCrudo)
    .digest("hex");

  const recibida = cabecera.slice("sha256=".length);
  if (recibida.length !== esperada.length) return false;

  return crypto.timingSafeEqual(Buffer.from(recibida, "hex"), Buffer.from(esperada, "hex"));
}

/**
 * Un cliente puede mandar tres mensajes seguidos. Sin esta cola, tres bucles
 * del agente correrían a la vez sobre el mismo historial y se pisarían.
 */
const colas = new Map();

function encolar(telefono, tarea) {
  const anterior = colas.get(telefono) ?? Promise.resolve();
  const siguiente = anterior.then(tarea).catch((err) => {
    log.error(`[${ofuscarTelefono(telefono)}] error procesando el mensaje: ${err.stack ?? err.message}`);
  });

  colas.set(telefono, siguiente);
  siguiente.finally(() => {
    if (colas.get(telefono) === siguiente) colas.delete(telefono);
  });

  return siguiente;
}

// Verificación del webhook: Meta llama a esta ruta al configurarlo.
router.get("/webhook", (req, res) => {
  const modo = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const reto = req.query["hub.challenge"];

  if (modo === "subscribe" && token === config.whatsapp.verifyToken) {
    log.info("Webhook verificado por Meta");
    return res.status(200).send(reto);
  }

  log.warn("Intento de verificación de webhook con token incorrecto");
  return res.sendStatus(403);
});

router.post("/webhook", (req, res) => {
  if (!firmaValida(req.rawBody, req.get("x-hub-signature-256"))) {
    log.warn("Entrega con firma inválida: descartada");
    return res.sendStatus(401);
  }

  // Meta espera un 200 rápido; si tardamos, reintenta y duplica el mensaje.
  res.sendStatus(200);

  for (const entrada of req.body?.entry ?? []) {
    for (const cambio of entrada.changes ?? []) {
      const valor = cambio.value ?? {};
      for (const mensaje of valor.messages ?? []) {
        encolar(mensaje.from, () => atender(mensaje, valor));
      }
    }
  }
});

async function atender(mensaje, valor) {
  const telefono = mensaje.from;

  if (yaProcesado(mensaje.id)) {
    log.debug(`[${ofuscarTelefono(telefono)}] mensaje repetido, ignorado`);
    return;
  }
  marcarProcesado(mensaje.id);

  await marcarLeido(mensaje.id);

  const estado = estadoConversacion(telefono);
  if (estado.atiende_humano) {
    log.info(`[${ofuscarTelefono(telefono)}] conversación derivada a humano: el agente no responde`);
    return;
  }

  if (mensaje.type !== "text") {
    log.info(`[${ofuscarTelefono(telefono)}] mensaje de tipo '${mensaje.type}', no soportado`);
    await enviarTexto(
      telefono,
      "Por ahora solo puedo leer mensajes de texto. ¿Me lo escribes?",
    );
    return;
  }

  const texto = mensaje.text?.body?.trim();
  if (!texto) return;

  const nombrePerfil = valor.contacts?.[0]?.profile?.name;
  log.info(`← ${ofuscarTelefono(telefono)}${nombrePerfil ? ` (${nombrePerfil})` : ""}: ${texto.slice(0, 80)}`);

  const resultado = await responder(telefono, texto);
  await enviarTexto(telefono, resultado.texto);

  if (resultado.derivadaAHumano) {
    log.warn(`[${ofuscarTelefono(telefono)}] ⚠ conversación derivada a atención humana`);
  }
}

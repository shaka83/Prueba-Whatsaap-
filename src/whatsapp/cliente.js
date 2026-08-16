import { config } from "../config.js";
import { log, ofuscarTelefono } from "../log.js";

const base = () =>
  `https://graph.facebook.com/${config.whatsapp.versionApi}/${config.whatsapp.phoneNumberId}/messages`;

async function llamar(cuerpo) {
  const respuesta = await fetch(base(), {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.whatsapp.token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ messaging_product: "whatsapp", ...cuerpo }),
  });

  const datos = await respuesta.json().catch(() => ({}));

  if (!respuesta.ok) {
    const detalle = datos?.error?.message ?? `HTTP ${respuesta.status}`;
    throw new Error(`WhatsApp Cloud API: ${detalle}`);
  }

  return datos;
}

/**
 * WhatsApp corta los mensajes de más de 4096 caracteres. El agente no debería
 * acercarse, pero partimos por si acaso en lugar de perder texto.
 */
function trocear(texto, maximo = 3900) {
  if (texto.length <= maximo) return [texto];

  const trozos = [];
  let resto = texto;
  while (resto.length > maximo) {
    let corte = resto.lastIndexOf("\n", maximo);
    if (corte < maximo / 2) corte = resto.lastIndexOf(" ", maximo);
    if (corte < maximo / 2) corte = maximo;
    trozos.push(resto.slice(0, corte).trim());
    resto = resto.slice(corte).trim();
  }
  if (resto) trozos.push(resto);
  return trozos;
}

export async function enviarTexto(destinatario, texto) {
  for (const trozo of trocear(texto)) {
    await llamar({
      recipient_type: "individual",
      to: destinatario,
      type: "text",
      text: { preview_url: false, body: trozo },
    });
  }
  log.info(`→ ${ofuscarTelefono(destinatario)}: ${texto.slice(0, 80)}${texto.length > 80 ? "…" : ""}`);
}

/**
 * Envía una plantilla aprobada. Fuera de la ventana de 24 horas de atención al
 * cliente, WhatsApp solo permite este tipo de mensaje: por eso los
 * recordatorios lo usan.
 */
export async function enviarPlantilla(destinatario, nombrePlantilla, idioma, parametros = []) {
  await llamar({
    recipient_type: "individual",
    to: destinatario,
    type: "template",
    template: {
      name: nombrePlantilla,
      language: { code: idioma },
      components:
        parametros.length > 0
          ? [{ type: "body", parameters: parametros.map((texto) => ({ type: "text", text: texto })) }]
          : [],
    },
  });
  log.info(`→ ${ofuscarTelefono(destinatario)}: plantilla '${nombrePlantilla}'`);
}

/** El doble check azul. No es crítico, así que un fallo aquí no rompe nada. */
export async function marcarLeido(idMensaje) {
  try {
    await llamar({ status: "read", message_id: idMensaje });
  } catch (err) {
    log.debug(`No se pudo marcar como leído: ${err.message}`);
  }
}

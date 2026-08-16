import { config, negocio } from "./config.js";
import { log, ofuscarTelefono } from "./log.js";
import { citasPendientesDeRecordatorio, marcarRecordatorioEnviado } from "./db/citas.js";
import { limpiarProcesadosAntiguos } from "./db/conversaciones.js";
import { enviarPlantilla, enviarTexto } from "./whatsapp/cliente.js";
import { aUtc, ahora, desdeUtc, formatearLargo, servicioPorId } from "./agenda/disponibilidad.js";

async function enviarRecordatorio(cita) {
  const inicio = desdeUtc(negocio, cita.inicio_utc);
  const servicio = servicioPorId(negocio, cita.servicio_id);
  const cuando = formatearLargo(inicio);

  if (config.recordatorios.plantilla) {
    // Fuera de la ventana de 24 h, WhatsApp solo entrega plantillas aprobadas.
    // Los parámetros van en el orden en que aparecen {{1}}, {{2}}… en la plantilla.
    await enviarPlantilla(cita.telefono, config.recordatorios.plantilla, config.recordatorios.idiomaPlantilla, [
      cita.nombre,
      servicio?.nombre ?? cita.servicio_id,
      cuando,
    ]);
  } else {
    await enviarTexto(
      cita.telefono,
      `Hola ${cita.nombre}, te recuerdo tu hora de ${servicio?.nombre ?? "atención"} en ${negocio.nombre}: ${cuando}. ` +
        `Si necesitas cambiarla, respóndeme por aquí con el código ${cita.codigo}.`,
    );
  }
}

export async function revisarRecordatorios() {
  const momento = ahora(negocio);
  const limite = momento.plus({ hours: config.recordatorios.horasAntes });

  const pendientes = citasPendientesDeRecordatorio(aUtc(momento), aUtc(limite));
  if (pendientes.length === 0) return 0;

  let enviados = 0;
  for (const cita of pendientes) {
    try {
      await enviarRecordatorio(cita);
      marcarRecordatorioEnviado(cita.id);
      enviados++;
    } catch (err) {
      // No marcamos como enviado: se reintenta en la siguiente pasada.
      log.error(`No se pudo recordar la cita ${cita.codigo} a ${ofuscarTelefono(cita.telefono)}: ${err.message}`);
    }
  }

  log.info(`Recordatorios enviados: ${enviados}/${pendientes.length}`);
  return enviados;
}

export function iniciarRecordatorios() {
  if (!config.recordatorios.activos) {
    log.info("Recordatorios desactivados (RECORDATORIOS_ACTIVOS=false)");
    return null;
  }

  if (!config.recordatorios.plantilla) {
    log.warn(
      "RECORDATORIOS_PLANTILLA está vacío: se enviarán como texto normal, que WhatsApp solo entrega " +
        "si el cliente escribió en las últimas 24 h. Crea una plantilla en Meta Business y ponla ahí.",
    );
  }

  const cada = config.recordatorios.intervaloMinutos * 60 * 1000;

  const temporizador = setInterval(() => {
    revisarRecordatorios().catch((err) => log.error(`Fallo revisando recordatorios: ${err.message}`));
    limpiarProcesadosAntiguos();
  }, cada);

  temporizador.unref();
  log.info(
    `Recordatorios activos: cada ${config.recordatorios.intervaloMinutos} min, ` +
      `${config.recordatorios.horasAntes} h antes de la cita`,
  );

  return temporizador;
}

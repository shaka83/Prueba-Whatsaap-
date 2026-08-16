import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DateTime } from "luxon";
import "dotenv/config";

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const DIAS = ["domingo", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado"];

function error(mensaje) {
  throw new Error(`config/negocio.json: ${mensaje}`);
}

function validarHorario(horario, etiqueta) {
  for (const [dia, bloques] of Object.entries(horario ?? {})) {
    if (!DIAS.includes(dia)) error(`día desconocido en ${etiqueta}: '${dia}' (usa ${DIAS.join(", ")})`);
    for (const bloque of bloques) {
      if (!Array.isArray(bloque) || bloque.length !== 2) {
        error(`${etiqueta} de '${dia}': cada bloque debe ser ["HH:MM", "HH:MM"]`);
      }
      for (const hora of bloque) {
        if (!/^\d{2}:\d{2}$/.test(hora)) error(`${etiqueta} de '${dia}': hora inválida '${hora}'`);
      }
      if (bloque[0] >= bloque[1]) error(`${etiqueta} de '${dia}': el bloque ${bloque[0]}-${bloque[1]} termina antes de empezar`);
    }
  }
}

function validarNegocio(n) {
  if (!n.nombre) error("falta 'nombre'");
  if (!n.zonaHoraria || !DateTime.local().setZone(n.zonaHoraria).isValid) {
    error(`'zonaHoraria' inválida (usa un identificador IANA, ej. "America/Santiago")`);
  }
  if (!Array.isArray(n.servicios) || n.servicios.length === 0) error("necesitas al menos un servicio");
  if (!Array.isArray(n.profesionales) || n.profesionales.length === 0) {
    error("necesitas al menos un profesional (puede ser una sola persona)");
  }

  const idsServicio = new Set();
  for (const s of n.servicios) {
    if (!s.id || !s.nombre) error("cada servicio necesita 'id' y 'nombre'");
    if (idsServicio.has(s.id)) error(`servicio con id duplicado: '${s.id}'`);
    idsServicio.add(s.id);
    if (!Number.isInteger(s.duracionMinutos) || s.duracionMinutos <= 0) {
      error(`servicio '${s.id}': 'duracionMinutos' debe ser un entero positivo`);
    }
  }

  const idsProfesional = new Set();
  for (const p of n.profesionales ?? []) {
    if (!p.id || !p.nombre) error("cada profesional necesita 'id' y 'nombre'");
    if (idsProfesional.has(p.id)) error(`profesional con id duplicado: '${p.id}'`);
    idsProfesional.add(p.id);
    for (const sid of p.servicios ?? []) {
      if (!idsServicio.has(sid)) error(`profesional '${p.id}' ofrece un servicio inexistente: '${sid}'`);
    }
    // Un profesional puede traer su propio horario (días/horas distintos al
    // general del negocio, por ejemplo un especialista que solo atiende dos
    // días a la semana). Si no lo trae, usa el horario general.
    if (p.horario !== undefined) validarHorario(p.horario, `horario de '${p.id}'`);
  }

  for (const s of n.serviciosExternos ?? []) {
    if (!s.nombre) error("cada servicio externo necesita 'nombre'");
    if (!s.telefono) error(`servicio externo '${s.nombre}' necesita 'telefono' (no se puede agendar por el bot sin un teléfono)`);
  }

  validarHorario(n.horario, "'horario'");

  for (const f of n.feriados ?? []) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) error(`feriado inválido '${f}' (formato YYYY-MM-DD)`);
  }
}

function cargarNegocio() {
  const ruta = process.env.RUTA_CONFIG_NEGOCIO
    ? path.resolve(process.env.RUTA_CONFIG_NEGOCIO)
    : path.join(raiz, "config", "negocio.json");

  if (!fs.existsSync(ruta)) {
    throw new Error(`No encuentro la configuración del negocio en ${ruta}`);
  }

  let datos;
  try {
    datos = JSON.parse(fs.readFileSync(ruta, "utf8"));
  } catch (err) {
    throw new Error(`config/negocio.json no es JSON válido: ${err.message}`);
  }

  validarNegocio(datos);

  return {
    intervaloMinutos: 30,
    anticipacionMinimaHoras: 2,
    diasMaximosAdelanto: 60,
    feriados: [],
    faq: [],
    horario: {},
    serviciosExternos: [],
    limitesAdicionales: [],
    ...datos,
  };
}

function entero(nombre, porDefecto) {
  const bruto = process.env[nombre];
  if (bruto === undefined || bruto === "") return porDefecto;
  const valor = Number.parseInt(bruto, 10);
  if (!Number.isFinite(valor)) throw new Error(`La variable ${nombre} debe ser un número entero`);
  return valor;
}

function booleano(nombre, porDefecto) {
  const bruto = process.env[nombre];
  if (bruto === undefined || bruto === "") return porDefecto;
  return ["1", "true", "si", "sí", "yes"].includes(bruto.toLowerCase());
}

export const negocio = cargarNegocio();

export const config = {
  raiz,
  puerto: entero("PUERTO", 3000),

  claude: {
    apiKey: process.env.ANTHROPIC_API_KEY,
    modelo: process.env.CLAUDE_MODELO || "claude-opus-5",
    esfuerzo: process.env.CLAUDE_ESFUERZO || "low",
    // En Opus 5 el pensamiento está activo por defecto y comparte este
    // presupuesto con la respuesta: ajustado de más, la respuesta se corta.
    maxTokens: entero("CLAUDE_MAX_TOKENS", 4096),
    maxVueltasHerramientas: entero("CLAUDE_MAX_VUELTAS", 8),
  },

  whatsapp: {
    token: process.env.WHATSAPP_TOKEN,
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID,
    verifyToken: process.env.WHATSAPP_VERIFY_TOKEN,
    appSecret: process.env.WHATSAPP_APP_SECRET,
    versionApi: process.env.WHATSAPP_VERSION_API || "v21.0",
  },

  recordatorios: {
    activos: booleano("RECORDATORIOS_ACTIVOS", true),
    horasAntes: entero("RECORDATORIOS_HORAS_ANTES", 24),
    intervaloMinutos: entero("RECORDATORIOS_INTERVALO_MINUTOS", 15),
    plantilla: process.env.RECORDATORIOS_PLANTILLA || "",
    idiomaPlantilla: process.env.RECORDATORIOS_PLANTILLA_IDIOMA || "es",
  },

  rutaBaseDatos: process.env.RUTA_BASE_DATOS
    ? path.resolve(process.env.RUTA_BASE_DATOS)
    : path.join(raiz, "datos", "agente.db"),

  historialMaximoMensajes: entero("HISTORIAL_MAXIMO_MENSAJES", 20),
  nivelLog: process.env.NIVEL_LOG || "info",
};

/** Falla temprano si falta algo indispensable para el modo indicado. */
export function exigirVariables(modo) {
  const faltantes = [];
  if (!config.claude.apiKey) faltantes.push("ANTHROPIC_API_KEY");

  if (modo === "servidor") {
    if (!config.whatsapp.token) faltantes.push("WHATSAPP_TOKEN");
    if (!config.whatsapp.phoneNumberId) faltantes.push("WHATSAPP_PHONE_NUMBER_ID");
    if (!config.whatsapp.verifyToken) faltantes.push("WHATSAPP_VERIFY_TOKEN");
    if (!config.whatsapp.appSecret) faltantes.push("WHATSAPP_APP_SECRET");
  }

  if (faltantes.length > 0) {
    throw new Error(
      `Faltan variables de entorno: ${faltantes.join(", ")}.\n` +
        `Copia .env.example a .env y complétalas.`,
    );
  }
}

export { DIAS };

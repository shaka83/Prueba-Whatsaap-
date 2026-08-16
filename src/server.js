import express from "express";
import { config, exigirVariables, negocio } from "./config.js";
import { log } from "./log.js";
import { router } from "./whatsapp/webhook.js";
import { iniciarRecordatorios } from "./recordatorios.js";
import { ahora, formatearLargo } from "./agenda/disponibilidad.js";

exigirVariables("servidor");

const app = express();

// Guardamos el cuerpo crudo: la firma HMAC de Meta se calcula sobre los bytes
// exactos, así que no sirve volver a serializar el JSON ya parseado.
app.use(
  express.json({
    limit: "1mb",
    verify: (req, _res, buffer) => {
      req.rawBody = buffer;
    },
  }),
);

app.get("/salud", (_req, res) => {
  res.json({
    ok: true,
    negocio: negocio.nombre,
    modelo: config.claude.modelo,
    horaLocal: formatearLargo(ahora(negocio)),
  });
});

app.use(router);

app.use((err, _req, res, _next) => {
  log.error(`Error no controlado: ${err.stack ?? err.message}`);
  res.sendStatus(500);
});

const servidor = app.listen(config.puerto, () => {
  log.info(`${negocio.nombre} · agente escuchando en el puerto ${config.puerto}`);
  log.info(`Modelo: ${config.claude.modelo} (esfuerzo: ${config.claude.esfuerzo})`);
  log.info(`Hora local del negocio: ${formatearLargo(ahora(negocio))}`);
  iniciarRecordatorios();
});

for (const senal of ["SIGINT", "SIGTERM"]) {
  process.on(senal, () => {
    log.info(`${senal} recibida, cerrando…`);
    servidor.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}

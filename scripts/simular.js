#!/usr/bin/env node
/**
 * Chat de prueba por terminal: habla con el mismo agente que atiende WhatsApp,
 * contra la misma base de datos, sin necesidad de tener Meta configurado.
 *
 *   npm run simular
 */
import readline from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { config, exigirVariables, negocio } from "../src/config.js";
import { responder } from "../src/agent/agente.js";
import { borrarHistorial, devolverAlAgente, estadoConversacion } from "../src/db/conversaciones.js";
import { ahora, formatearLargo } from "../src/agenda/disponibilidad.js";

exigirVariables("simulador");

const telefono = process.env.TELEFONO_SIMULADO || "56900000000";
const rl = readline.createInterface({ input: stdin, output: stdout });

console.log(`\n  ${negocio.nombre} — simulador de WhatsApp`);
console.log(`  Modelo: ${config.claude.modelo}  ·  Número simulado: ${telefono}`);
console.log(`  Hora local del negocio: ${formatearLargo(ahora(negocio))}`);
console.log(`  Comandos: /reset (borra el historial)  ·  /salir\n`);

while (true) {
  const entrada = (await rl.question("tú › ")).trim();
  if (!entrada) continue;

  if (entrada === "/salir") break;

  if (entrada === "/reset") {
    borrarHistorial(telefono);
    devolverAlAgente(telefono);
    console.log("   (historial borrado)\n");
    continue;
  }

  if (estadoConversacion(telefono).atiende_humano) {
    console.log("   (esta conversación está derivada a un humano; usa /reset para volver al agente)\n");
    continue;
  }

  try {
    const { texto, derivadaAHumano } = await responder(telefono, entrada);
    console.log(`\nbot › ${texto}\n`);
    if (derivadaAHumano) console.log("   ⚠ derivada a atención humana\n");
  } catch (err) {
    console.error(`\n   ✗ ${err.message}\n`);
  }
}

rl.close();
process.exit(0);

import test from "node:test";
import assert from "node:assert/strict";
import { DateTime } from "luxon";
import { bloquesDeTrabajoDe, buscarHuecos, huecosDelDia, verificarHueco } from "../src/agenda/disponibilidad.js";

// Un centro donde cada profesional atiende días y horas completamente
// distintos entre sí, sin relación con ningún "horario general" del negocio.
const negocio = {
  nombre: "Test Centro",
  zonaHoraria: "America/Santiago",
  intervaloMinutos: 15,
  anticipacionMinimaHoras: 1,
  diasMaximosAdelanto: 60,
  feriados: ["2026-09-18"],
  horario: {}, // sin horario general: todo depende del profesional
  servicios: [
    { id: "medicina", nombre: "Consulta médica", duracionMinutos: 15 },
    { id: "psicologia", nombre: "Psicología", duracionMinutos: 45 },
  ],
  profesionales: [
    {
      id: "venegas",
      nombre: "Dr. Venegas",
      servicios: ["medicina"],
      horario: {
        lunes: [["17:30", "20:00"]],
        miercoles: [["17:30", "20:00"]],
      },
    },
    {
      id: "gutierrez",
      nombre: "Dr. Gutiérrez",
      servicios: ["medicina"],
      horario: { jueves: [["17:30", "20:00"]] },
    },
    {
      id: "debora",
      nombre: "Débora",
      servicios: ["psicologia"],
      horario: {
        martes: [["18:15", "20:00"]],
        viernes: [["17:15", "19:30"]],
      },
    },
  ],
};

const zona = negocio.zonaHoraria;
const local = (iso) => DateTime.fromISO(iso, { zone: zona });

// Lunes 17 de agosto de 2026, 08:00 local.
const AHORA = local("2026-08-17T08:00");
const LUNES = local("2026-08-17T00:00");
const MARTES = local("2026-08-18T00:00");
const MIERCOLES = local("2026-08-19T00:00");
const JUEVES = local("2026-08-20T00:00");

test("bloquesDeTrabajoDe usa el horario propio del profesional, no el general", () => {
  const venegas = negocio.profesionales[0];
  const bloques = bloquesDeTrabajoDe(negocio, venegas, LUNES);
  assert.equal(bloques.length, 1);
  assert.equal(bloques[0].start.toFormat("HH:mm"), "17:30");
  assert.equal(bloques[0].end.toFormat("HH:mm"), "20:00");
});

test("un profesional sin horario ese día no tiene bloques", () => {
  const venegas = negocio.profesionales[0];
  assert.deepEqual(bloquesDeTrabajoDe(negocio, venegas, MARTES), []); // Venegas no atiende martes
});

test("el Dr. Venegas solo aparece lunes y miércoles, nunca jueves", () => {
  const lunes = huecosDelDia(negocio, LUNES, "medicina", [], AHORA);
  const jueves = huecosDelDia(negocio, JUEVES, "medicina", [], AHORA);

  assert.ok(lunes.some((h) => h.profesionales.some((p) => p.id === "venegas")));
  assert.equal(jueves.some((h) => h.profesionales.some((p) => p.id === "venegas")), false);
});

test("el Dr. Gutiérrez solo aparece los jueves", () => {
  const lunes = huecosDelDia(negocio, LUNES, "medicina", [], AHORA);
  const jueves = huecosDelDia(negocio, JUEVES, "medicina", [], AHORA);

  assert.equal(lunes.some((h) => h.profesionales.some((p) => p.id === "gutierrez")), false);
  assert.ok(jueves.some((h) => h.profesionales.some((p) => p.id === "gutierrez")));
});

test("mismo servicio, mismo día: cada médico conserva su propio horario", () => {
  // Lunes solo atiende Venegas (17:30-20:00); no debe aparecer Gutiérrez.
  const huecos = huecosDelDia(negocio, LUNES, "medicina", [], AHORA);
  for (const hueco of huecos) {
    assert.deepEqual(hueco.profesionales.map((p) => p.id), ["venegas"]);
  }
  assert.equal(huecos[0].inicio.toFormat("HH:mm"), "17:30");
});

test("la consulta médica se agenda en bloques de 15 minutos", () => {
  const huecos = huecosDelDia(negocio, JUEVES, "medicina", [], AHORA);
  const horas = huecos.map((h) => h.inicio.toFormat("HH:mm"));
  assert.equal(horas[0], "17:30");
  assert.equal(horas[1], "17:45");
  assert.equal(horas.at(-1), "19:45"); // último inicio que cabe una consulta de 15 min antes de las 20:00
});

test("psicología dura 45 minutos y usa el horario propio de Débora", () => {
  const martes = huecosDelDia(negocio, MARTES, "psicologia", [], AHORA);
  assert.equal(martes[0].inicio.toFormat("HH:mm"), "18:15");
  // 18:15 + 45min = 19:00; el siguiente inicio, con paso de 15min, es 18:30,
  // pero 18:30+45min=19:15 sigue cabiendo antes de las 20:00.
  assert.ok(martes.every((h) => h.fin <= h.inicio.set({ hour: 20, minute: 0 })));

  const viernes = huecosDelDia(negocio, MARTES.set({ weekday: 5 }), "psicologia", [], AHORA);
  assert.equal(viernes[0].inicio.toFormat("HH:mm"), "17:15");
});

test("un feriado bloquea también al profesional aunque tenga horario propio", () => {
  // 2026-09-18 es viernes y está en feriados; Débora atiende los viernes.
  const feriado = local("2026-09-18T00:00");
  assert.deepEqual(huecosDelDia(negocio, feriado, "psicologia", [], AHORA), []);
});

test("una cita ocupa solo a su médico: el otro sigue libre a otras horas", () => {
  // Ocupamos a Gutiérrez el jueves a las 17:30; no afecta a Venegas (que ni
  // siquiera atiende ese día) ni a otras horas de Gutiérrez.
  const ocupada = {
    profesional_id: "gutierrez",
    inicio_utc: local("2026-08-20T17:30").toUTC().toISO({ suppressMilliseconds: true }),
    fin_utc: local("2026-08-20T17:45").toUTC().toISO({ suppressMilliseconds: true }),
  };
  const huecos = huecosDelDia(negocio, JUEVES, "medicina", [ocupada], AHORA);
  assert.equal(huecos.some((h) => h.inicio.toFormat("HH:mm") === "17:30"), false);
  assert.ok(huecos.some((h) => h.inicio.toFormat("HH:mm") === "17:45"));
});

test("verificarHueco rechaza una hora fuera del horario propio del profesional", () => {
  // Martes no atiende ningún médico.
  const resultado = verificarHueco(negocio, {
    servicioId: "medicina",
    inicio: local("2026-08-18T18:00"),
    citas: [],
    momentoActual: AHORA,
  });
  assert.equal(resultado.ok, false);
  assert.equal(resultado.motivo, "no_disponible");
});

test("buscarHuecos junta los días de varios profesionales con horarios distintos", () => {
  const huecos = buscarHuecos(negocio, {
    servicioId: "medicina",
    desde: LUNES,
    hasta: JUEVES,
    citas: [],
    momentoActual: AHORA,
    limite: 200,
  });
  const dias = new Set(huecos.map((h) => h.inicio.toISODate()));
  // Lunes (Venegas), miércoles (Venegas) y jueves (Gutiérrez); martes no.
  assert.deepEqual([...dias].sort(), ["2026-08-17", "2026-08-19", "2026-08-20"]);
});

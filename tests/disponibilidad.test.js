import test from "node:test";
import assert from "node:assert/strict";
import { DateTime } from "luxon";
import {
  bloquesDeTrabajo,
  buscarHuecos,
  huecosDelDia,
  interpretarLocal,
  verificarHueco,
} from "../src/agenda/disponibilidad.js";

const negocio = {
  nombre: "Test",
  zonaHoraria: "America/Santiago",
  intervaloMinutos: 30,
  anticipacionMinimaHoras: 2,
  diasMaximosAdelanto: 30,
  feriados: ["2026-09-18"],
  horario: {
    lunes: [["10:00", "13:00"], ["15:00", "18:00"]],
    martes: [["10:00", "13:00"]],
    miercoles: [["10:00", "13:00"]],
    jueves: [["10:00", "13:00"]],
    viernes: [["10:00", "13:00"]],
    sabado: [],
    domingo: [],
  },
  servicios: [
    { id: "corte", nombre: "Corte", duracionMinutos: 30 },
    { id: "color", nombre: "Color", duracionMinutos: 90 },
  ],
  profesionales: [
    { id: "ana", nombre: "Ana", servicios: ["corte", "color"] },
    { id: "beto", nombre: "Beto", servicios: ["corte"] },
  ],
};

const zona = negocio.zonaHoraria;
const local = (iso) => DateTime.fromISO(iso, { zone: zona });
const utc = (iso) => local(iso).toUTC().toISO({ suppressMilliseconds: true });

// Lunes 17 de agosto de 2026, 08:00 local.
const AHORA = local("2026-08-17T08:00");
const LUNES = local("2026-08-17T00:00");

function cita(profesionalId, inicioLocal, minutos) {
  return {
    codigo: `X-${profesionalId}-${inicioLocal}`,
    profesional_id: profesionalId,
    inicio_utc: utc(inicioLocal),
    fin_utc: local(inicioLocal).plus({ minutes: minutos }).toUTC().toISO({ suppressMilliseconds: true }),
  };
}

test("los bloques de trabajo respetan el horario del día", () => {
  const bloques = bloquesDeTrabajo(negocio, LUNES);
  assert.equal(bloques.length, 2);
  assert.equal(bloques[0].start.toFormat("HH:mm"), "10:00");
  assert.equal(bloques[1].end.toFormat("HH:mm"), "18:00");
});

test("un día sin horario no tiene bloques", () => {
  assert.deepEqual(bloquesDeTrabajo(negocio, local("2026-08-22T00:00")), []); // sábado
});

test("un feriado no tiene bloques aunque sea día laboral", () => {
  const feriado = local("2026-09-18T00:00"); // viernes
  assert.equal(bloquesDeTrabajo(negocio, feriado).length, 0);
});

test("los huecos caben enteros dentro del bloque de trabajo", () => {
  // Color dura 90 min: en el bloque 10:00–13:00 el último inicio posible es 11:30.
  const huecos = huecosDelDia(negocio, LUNES, "color", [], AHORA);
  const horas = huecos.map((h) => h.inicio.toFormat("HH:mm"));
  assert.deepEqual(horas, ["10:00", "10:30", "11:00", "11:30", "15:00", "15:30", "16:00", "16:30"]);
});

test("se respeta la anticipación mínima", () => {
  // Son las 10:15 de un lunes; con 2 h de anticipación el primer hueco es 12:30.
  const momento = local("2026-08-17T10:15");
  const huecos = huecosDelDia(negocio, LUNES, "corte", [], momento);
  assert.equal(huecos[0].inicio.toFormat("HH:mm"), "12:30");
});

test("una cita ocupa a su profesional pero no al resto", () => {
  const ocupadas = [cita("ana", "2026-08-17T10:00", 30)];
  const huecos = huecosDelDia(negocio, LUNES, "corte", ocupadas, AHORA);

  const diez = huecos.find((h) => h.inicio.toFormat("HH:mm") === "10:00");
  assert.deepEqual(
    diez.profesionales.map((p) => p.id),
    ["beto"],
    "las 10:00 siguen libres, pero solo con Beto",
  );
});

test("un hueco desaparece cuando todos los profesionales están ocupados", () => {
  const ocupadas = [cita("ana", "2026-08-17T10:00", 30), cita("beto", "2026-08-17T10:00", 30)];
  const huecos = huecosDelDia(negocio, LUNES, "corte", ocupadas, AHORA);
  assert.equal(huecos.some((h) => h.inicio.toFormat("HH:mm") === "10:00"), false);
});

test("un solapamiento parcial también bloquea el hueco", () => {
  // Cita de 10:15 a 10:45: pisa tanto el hueco de las 10:00 como el de las 10:30.
  const ocupadas = [cita("ana", "2026-08-17T10:15", 30), cita("beto", "2026-08-17T10:15", 30)];
  const huecos = huecosDelDia(negocio, LUNES, "corte", ocupadas, AHORA);
  const horas = huecos.map((h) => h.inicio.toFormat("HH:mm"));
  assert.equal(horas.includes("10:00"), false);
  assert.equal(horas.includes("10:30"), false);
  assert.equal(horas.includes("11:00"), true);
});

test("solo se ofrecen profesionales que hacen el servicio", () => {
  const huecos = huecosDelDia(negocio, LUNES, "color", [], AHORA);
  for (const hueco of huecos) {
    assert.deepEqual(hueco.profesionales.map((p) => p.id), ["ana"], "Beto no hace color");
  }
});

test("se puede pedir un profesional concreto", () => {
  const huecos = huecosDelDia(negocio, LUNES, "corte", [], AHORA, "beto");
  assert.ok(huecos.length > 0);
  for (const hueco of huecos) {
    assert.deepEqual(hueco.profesionales.map((p) => p.id), ["beto"]);
  }
});

test("pedir un profesional que no hace el servicio no devuelve nada", () => {
  assert.deepEqual(huecosDelDia(negocio, LUNES, "color", [], AHORA, "beto"), []);
});

test("la búsqueda multi-día salta los días cerrados", () => {
  // Desde el viernes: viernes tiene horario, sábado y domingo no.
  const viernes = local("2026-08-21T00:00");
  const huecos = buscarHuecos(negocio, {
    servicioId: "corte",
    desde: viernes,
    hasta: viernes.plus({ days: 2 }),
    citas: [],
    momentoActual: local("2026-08-21T07:00"),
    limite: 50,
  });

  const dias = new Set(huecos.map((h) => h.inicio.toISODate()));
  assert.deepEqual([...dias], ["2026-08-21"]);
});

test("la búsqueda multi-día respeta el límite", () => {
  const huecos = buscarHuecos(negocio, {
    servicioId: "corte",
    desde: LUNES,
    hasta: LUNES.plus({ days: 7 }),
    citas: [],
    momentoActual: AHORA,
    limite: 5,
  });
  assert.equal(huecos.length, 5);
});

test("verificarHueco acepta una hora libre y asigna profesional", () => {
  const resultado = verificarHueco(negocio, {
    servicioId: "corte",
    inicio: local("2026-08-17T11:00"),
    citas: [],
    momentoActual: AHORA,
  });
  assert.equal(resultado.ok, true);
  assert.ok(resultado.hueco.profesionales.length > 0);
});

test("verificarHueco rechaza una hora fuera de la rejilla", () => {
  const resultado = verificarHueco(negocio, {
    servicioId: "corte",
    inicio: local("2026-08-17T11:07"),
    citas: [],
    momentoActual: AHORA,
  });
  assert.equal(resultado.ok, false);
  assert.equal(resultado.motivo, "no_disponible");
});

test("verificarHueco rechaza el pasado, lo inminente y lo demasiado lejano", () => {
  const casos = [
    ["2026-08-14T11:00", "en_el_pasado"],
    ["2026-08-17T09:00", "demasiado_pronto"],
    ["2026-11-17T11:00", "demasiado_lejos"],
  ];

  for (const [inicio, esperado] of casos) {
    const resultado = verificarHueco(negocio, {
      servicioId: "corte",
      inicio: local(inicio),
      citas: [],
      momentoActual: AHORA,
    });
    assert.equal(resultado.ok, false);
    assert.equal(resultado.motivo, esperado, `esperaba '${esperado}' para ${inicio}`);
  }
});

test("verificarHueco rechaza un servicio inexistente", () => {
  const resultado = verificarHueco(negocio, {
    servicioId: "masaje",
    inicio: local("2026-08-17T11:00"),
    citas: [],
    momentoActual: AHORA,
  });
  assert.equal(resultado.motivo, "servicio_desconocido");
});

test("interpretarLocal lee la hora en la zona del negocio, no del servidor", () => {
  const fecha = interpretarLocal(negocio, "2026-08-17T15:30");
  assert.equal(fecha.zoneName, zona);
  assert.equal(fecha.toFormat("HH:mm"), "15:30");
});

test("interpretarLocal devuelve null ante basura", () => {
  assert.equal(interpretarLocal(negocio, "el jueves que viene"), null);
  assert.equal(interpretarLocal(negocio, ""), null);
  assert.equal(interpretarLocal(negocio, undefined), null);
});

test("el cambio de hora no descuadra la rejilla", () => {
  // En Chile el horario de verano empieza el domingo 6 de septiembre de 2026.
  // El lunes siguiente el negocio abre a las 10:00 locales igual que siempre.
  const lunesTrasCambio = local("2026-09-07T00:00");
  const huecos = huecosDelDia(negocio, lunesTrasCambio, "corte", [], local("2026-09-07T07:00"));
  assert.equal(huecos[0].inicio.toFormat("HH:mm"), "10:00");
  assert.equal(huecos.at(-1).inicio.toFormat("HH:mm"), "17:30");
});

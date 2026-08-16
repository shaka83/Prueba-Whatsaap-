import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { config } from "../config.js";

fs.mkdirSync(path.dirname(config.rutaBaseDatos), { recursive: true });

export const db = new Database(config.rutaBaseDatos);

db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS citas (
    id                   INTEGER PRIMARY KEY AUTOINCREMENT,
    codigo               TEXT    NOT NULL UNIQUE,
    telefono             TEXT    NOT NULL,
    nombre               TEXT    NOT NULL,
    servicio_id          TEXT    NOT NULL,
    profesional_id       TEXT    NOT NULL,
    inicio_utc           TEXT    NOT NULL,
    fin_utc              TEXT    NOT NULL,
    estado               TEXT    NOT NULL DEFAULT 'confirmada',
    notas                TEXT,
    recordatorio_enviado INTEGER NOT NULL DEFAULT 0,
    creada_en            TEXT    NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_citas_inicio    ON citas (inicio_utc, estado);
  CREATE INDEX IF NOT EXISTS idx_citas_telefono  ON citas (telefono, estado);

  CREATE TABLE IF NOT EXISTS mensajes (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    telefono  TEXT NOT NULL,
    rol       TEXT NOT NULL,
    contenido TEXT NOT NULL,
    creado_en TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_mensajes_telefono ON mensajes (telefono, id);

  CREATE TABLE IF NOT EXISTS mensajes_procesados (
    wa_id     TEXT PRIMARY KEY,
    creado_en TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS conversaciones (
    telefono       TEXT PRIMARY KEY,
    atiende_humano INTEGER NOT NULL DEFAULT 0,
    motivo         TEXT,
    actualizada_en TEXT NOT NULL
  );
`);

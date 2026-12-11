-- EcoTwin · Reportes ciudadanos compartidos (Cloudflare D1 / SQLite)
-- Ejecuta este archivo una vez en la consola de tu base de datos D1.
-- Es seguro ejecutarlo de nuevo: no borra datos.

CREATE TABLE IF NOT EXISTS reports (
  id          TEXT PRIMARY KEY,
  type        TEXT NOT NULL CHECK (type IN ('flood', 'drain', 'landslide')),
  description TEXT NOT NULL DEFAULT '',
  lat         REAL NOT NULL,
  lng         REAL NOT NULL,
  x           REAL NOT NULL,
  z           REAL NOT NULL,
  photo       TEXT,              -- foto JPEG reducida (data URL base64), opcional
  author_hash TEXT NOT NULL,     -- hash de la clave anónima del navegador (para editar/borrar lo propio)
  ip_hash     TEXT NOT NULL,     -- hash de la IP (solo para limitar el abuso; nunca la IP en claro)
  created_at  INTEGER NOT NULL,  -- milisegundos Unix
  updated_at  INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reports_created ON reports (created_at);
CREATE INDEX IF NOT EXISTS idx_reports_ip_created ON reports (ip_hash, created_at);

-- EcoTwin · Agente de riesgo con IA: límite de uso y caché de respuestas
CREATE TABLE IF NOT EXISTS agent_calls (
  ip_hash    TEXT NOT NULL,     -- hash de la IP (nunca la IP en claro)
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_agent_calls_ip ON agent_calls (ip_hash, created_at);
CREATE INDEX IF NOT EXISTS idx_agent_calls_created ON agent_calls (created_at);

CREATE TABLE IF NOT EXISTS agent_cache (
  key        TEXT PRIMARY KEY,  -- hash del resumen del escenario
  result     TEXT NOT NULL,     -- análisis en JSON
  created_at INTEGER NOT NULL
);

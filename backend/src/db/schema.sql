CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS concesionarios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre text NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS migraciones (
  id text PRIMARY KEY,
  aplicada_en timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS usuarios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  nombre text NOT NULL,
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  rol text NOT NULL CHECK (rol IN ('admin','operario','cliente','jefe')),
  marcas text[] NOT NULL DEFAULT '{}',   -- operario: las únicas marcas que puede registrar; vacío = sin restricción
  concesionario_id uuid NOT NULL REFERENCES concesionarios(id),
  jefe_id uuid REFERENCES usuarios(id), -- opcional: jefe comercial al que reporta el asesor
  activo boolean NOT NULL DEFAULT true,
  creado_en timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS motocicletas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  concesionario_id uuid NOT NULL REFERENCES concesionarios(id),
  vin text NOT NULL,
  numero_chasis text,                    -- lo confirma el asesor sobre la lectura OCR de la foto
  numero_motor text,                     -- opcional: solo si el asesor toma la foto o lo digita
  marca text,                           -- opcionales: solo el chasis es obligatorio al registrar
  modelo text,
  color text,
  placa text,
  cliente_id uuid REFERENCES usuarios(id),
  operario_id uuid NOT NULL REFERENCES usuarios(id),
  factura_numero text,
  manifiesto_numero text,
  estado text NOT NULL DEFAULT 'RECIBIDA'
    CHECK (estado IN ('RECIBIDA','PENDIENTE','VALIDADAS','VENDIDA')),
  creado_en timestamptz NOT NULL DEFAULT now(),
  UNIQUE (concesionario_id, vin)
);

CREATE TABLE IF NOT EXISTS improntas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  captura_id uuid NOT NULL UNIQUE,            -- evita duplicados al sincronizar sin conexión
  motocicleta_id uuid NOT NULL REFERENCES motocicletas(id),
  usuario_id uuid NOT NULL REFERENCES usuarios(id),
  tipo text NOT NULL CHECK (tipo IN ('CHASIS','MOTOR','VIN')),
  numero_esperado text,                     -- NULL en chasis: la foto define el número, no hay factura con qué comparar
  numero_extraido text NOT NULL DEFAULT '',
  foto_key text NOT NULL,                     -- solo la llave; la foto vive en el almacenamiento
  foto_contexto_key text,                     -- NULL en chasis: una sola foto, sin foto de ubicación
  calidad text NOT NULL CHECK (calidad IN ('APROBADA','RECHAZADA')),
  confianza_ocr numeric(4,3) NOT NULL DEFAULT 0,
  discrepancia boolean NOT NULL DEFAULT false,
  motivo_rechazo text,
  requiere_retoma boolean NOT NULL DEFAULT false,
  vigente boolean NOT NULL,
  simulada boolean NOT NULL DEFAULT false,
  ia_raw jsonb,
  tomada_en timestamptz NOT NULL DEFAULT now(),  -- hora del teléfono (puede ser sin conexión)
  creado_en timestamptz NOT NULL DEFAULT now()   -- hora de llegada al servidor
);
CREATE UNIQUE INDEX IF NOT EXISTS una_vigente_por_tipo ON improntas (motocicleta_id, tipo) WHERE vigente;

CREATE TABLE IF NOT EXISTS improntas_historial (
  id bigserial PRIMARY KEY,
  motocicleta_id uuid NOT NULL REFERENCES motocicletas(id),
  impronta_id uuid REFERENCES improntas(id),
  accion text NOT NULL,
  usuario_id uuid NOT NULL REFERENCES usuarios(id),
  detalle text,
  fecha timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS historial_moto ON improntas_historial (motocicleta_id, fecha);

-- Bases creadas antes de que estos campos fueran opcionales: relajar sin tocar datos.
ALTER TABLE motocicletas ALTER COLUMN marca DROP NOT NULL;
ALTER TABLE motocicletas ALTER COLUMN modelo DROP NOT NULL;
ALTER TABLE motocicletas ALTER COLUMN color DROP NOT NULL;
ALTER TABLE motocicletas ALTER COLUMN factura_numero DROP NOT NULL;

ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS marcas text[] NOT NULL DEFAULT '{}';

-- Nombre corto para las filas de la página de Motos: nombres + primer apellido.
-- Lo llena el seed (que sabe el corte exacto de cada persona); quien no lo tenga muestra el completo.
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS nombre_corto text;

-- Migración: jefe_id para alcance por jefe comercial (opcional, para asesores)
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS jefe_id uuid REFERENCES usuarios(id);

-- Migración: el flujo ya no tiene trámite de tránsito; las motos que estaban en ese paso quedan validadas.
UPDATE motocicletas SET estado='VALIDADAS' WHERE estado IN ('ENVIADAS_TRANSITO','MATRICULADA');
ALTER TABLE motocicletas DROP CONSTRAINT IF EXISTS motocicletas_estado_check;
-- El paso intermedio debe admitir TODOS los estados que ya pueda tener el patio (una PENDIENTE
-- por foto rechazada existe desde el primer día de uso; una VENDIDA aparece tras el primer cotejo
-- con el 2563): si falta alguno, la migración no arranca y el despliegue entero cae.
ALTER TABLE motocicletas ADD CONSTRAINT motocicletas_estado_check CHECK (estado IN ('RECIBIDA','PENDIENTE','IMPRONTAS_TOMADAS','VALIDADAS','VENDIDA'));

-- Migración: PENDIENTE reemplaza a IMPRONTAS_TOMADAS y VALIDADAS deja de ser automática:
-- ahora la confirma el jefe al verificar la moto en el cotejo de inventario.
UPDATE motocicletas SET estado='PENDIENTE' WHERE estado='IMPRONTAS_TOMADAS';
ALTER TABLE motocicletas DROP CONSTRAINT IF EXISTS motocicletas_estado_check;
ALTER TABLE motocicletas ADD CONSTRAINT motocicletas_estado_check CHECK (estado IN ('RECIBIDA','PENDIENTE','VALIDADAS','VENDIDA'));

-- Migración: el jefe comercial es un rol propio, no un administrador con marcas. Antes esa mezcla
-- hacía imposible un administrador con acceso limitado a ciertas marcas (toda cuenta admin con
-- marcas se trataba como jefatura): ahora el administrador siempre gestiona usuarios y el alcance
-- por marcas es independiente del rol. Las cuentas que eran jefatura pasan al rol jefe.
ALTER TABLE usuarios DROP CONSTRAINT IF EXISTS usuarios_rol_check;
ALTER TABLE usuarios ADD CONSTRAINT usuarios_rol_check CHECK (rol IN ('admin','operario','cliente','jefe'));
-- La conversión de las cuentas que eran jefatura al rol propio va en seed.ts como corrección
-- única (tabla migraciones): si corriera aquí en cada arranque, un administrador con marcas
-- creado después — cobertura de una sola marca — se convertiría en jefe en cada redespliegue.

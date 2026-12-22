import 'dotenv/config';
import { z } from 'zod';

const vacio = (v: unknown) => (v === '' ? undefined : v);
const esquema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().min(1),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET debe tener al menos 32 caracteres'),
  CORS_ORIGIN: z.string().default('http://localhost:5173'),
  VISION_PROVIDER: z.enum(['simulado', 'local', 'openai', 'gemini']).default('local'),
  OPENAI_API_KEY: z.preprocess(vacio, z.string().optional()),
  OPENAI_MODEL: z.preprocess(vacio, z.string().optional()),
  GEMINI_API_KEY: z.preprocess(vacio, z.string().optional()),
  GEMINI_MODEL: z.preprocess(vacio, z.string().optional()),
  CONFIANZA_MINIMA: z.coerce.number().min(0).max(1).default(0.85),
  NITIDEZ_MINIMA: z.coerce.number().default(60),
  REFLEJO_MAXIMO: z.coerce.number().default(0.08),
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  STORAGE_DIR: z.string().default('./uploads'),
  WEB_DIR: z.preprocess(vacio, z.string().optional()), // en producción: carpeta del frontend compilado
  S3_BUCKET: z.preprocess(vacio, z.string().optional()),
  S3_REGION: z.string().default('auto'),
  S3_ENDPOINT: z.preprocess(vacio, z.string().optional()),
  S3_ACCESS_KEY_ID: z.preprocess(vacio, z.string().optional()),
  S3_SECRET_ACCESS_KEY: z.preprocess(vacio, z.string().optional()),
});

export const config = esquema.parse(process.env);

if (config.NODE_ENV === 'production' && config.VISION_PROVIDER === 'simulado') {
  throw new Error('VISION_PROVIDER=simulado no está permitido en producción: configure local, openai o gemini.');
}
if (config.VISION_PROVIDER === 'openai' && !(config.OPENAI_API_KEY && config.OPENAI_MODEL))
  throw new Error('Faltan OPENAI_API_KEY u OPENAI_MODEL');
if (config.VISION_PROVIDER === 'gemini' && !(config.GEMINI_API_KEY && config.GEMINI_MODEL))
  throw new Error('Faltan GEMINI_API_KEY o GEMINI_MODEL');

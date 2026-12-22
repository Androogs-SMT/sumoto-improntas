import { resolve } from 'node:path';
import express, { type ErrorRequestHandler } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { z } from 'zod';
import multer from 'multer';
import { config } from './config.js';
import { auth, usuarios } from './routes/usuarios.js';
import { motos } from './routes/motos.js';
import { ErrorHttp } from './auth.js';

export const app = express();
if (config.NODE_ENV === 'production') app.set('trust proxy', 1);
app.use(helmet({ contentSecurityPolicy: { directives: { 'img-src': ["'self'", 'data:', 'blob:'] } } }), cors({ origin: config.CORS_ORIGIN.split(',') }), express.json({ limit: '100kb' }));
app.get('/api/salud', (_req, res) => void res.json({ ok: true, vision: config.VISION_PROVIDER }));
app.use('/api/auth', auth);
app.use('/api/usuarios', usuarios);
app.use('/api/motos', motos);
app.use('/api', () => { throw new ErrorHttp(404, 'Ruta no encontrada.'); });

if (config.WEB_DIR) {
  const web = resolve(config.WEB_DIR);
  app.use(express.static(web));
  app.get('/{*ruta}', (_req, res) => res.sendFile(resolve(web, 'index.html')));
}

const errores: ErrorRequestHandler = (e, _req, res, _next) => {
  if (e instanceof ErrorHttp) return void res.status(e.status).json({ error: e.message });
  if (e instanceof z.ZodError) return void res.status(400).json({ error: e.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('. ') });
  if (e instanceof multer.MulterError) return void res.status(400).json({ error: 'La foto supera el tamaño permitido (12 MB).' });
  if (e.code === '23505') return void res.status(409).json({ error: 'Ya existe un registro con ese dato (VIN o correo).' });
  if (e.type === 'entity.parse.failed') return void res.status(400).json({ error: 'Solicitud mal formada.' });
  console.error(e);
  res.status(500).json({ error: 'Error interno. Revise el registro del servidor.' });
};
app.use(errores);

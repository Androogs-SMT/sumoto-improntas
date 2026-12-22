import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { q } from '../db/pool.js';
import { autenticar, ErrorHttp, firmar, permitir } from '../auth.js';

export const auth = Router();
const limite = rateLimit({ windowMs: 15 * 60_000, limit: 10, skipSuccessfulRequests: true, message: { error: 'Demasiados intentos. Espere 15 minutos.' } });

auth.post('/login', limite, async (req, res) => {
  const d = z.object({ email: z.string().email(), password: z.string().min(1) }).parse(req.body);
  const [u] = await q('SELECT * FROM usuarios WHERE email=$1 AND activo', [d.email.toLowerCase()]);
  if (!u || !(await bcrypt.compare(d.password, u.password_hash))) throw new ErrorHttp(401, 'Correo o contraseña incorrectos.');
  res.json({ token: firmar(u.id), usuario: { id: u.id, nombre: u.nombre, email: u.email, rol: u.rol } });
});

auth.put('/password', autenticar, async (req, res) => {
  const d = z.object({ actual: z.string(), nueva: z.string().min(10) }).parse(req.body);
  const [u] = await q('SELECT password_hash FROM usuarios WHERE id=$1', [req.usuario.id]);
  if (!(await bcrypt.compare(d.actual, u.password_hash))) throw new ErrorHttp(400, 'La contraseña actual no coincide.');
  await q('UPDATE usuarios SET password_hash=$1 WHERE id=$2', [await bcrypt.hash(d.nueva, 12), req.usuario.id]);
  res.status(204).end();
});

// No hay registro público: así nadie puede crearse una cuenta y asociarse motos ajenas.
export const usuarios = Router();
usuarios.use(autenticar);

usuarios.get('/', permitir('admin', 'operario'), async (req, res) => {
  const soloClientes = req.usuario.rol !== 'admin';
  res.json(await q(`SELECT id,nombre,email,rol,activo FROM usuarios WHERE concesionario_id=$1
    ${soloClientes ? "AND rol='cliente' AND activo" : ''} ORDER BY nombre`, [req.usuario.concesionario_id]));
});

usuarios.post('/', permitir('admin', 'operario'), async (req, res) => {
  const d = z.object({ nombre: z.string().trim().min(3), email: z.string().email(), password: z.string().min(10), rol: z.enum(['admin', 'operario', 'cliente']) }).parse(req.body);
  if (req.usuario.rol === 'operario' && d.rol !== 'cliente') throw new ErrorHttp(403, 'Un operario solo puede crear clientes.');
  const [u] = await q(`INSERT INTO usuarios (nombre,email,password_hash,rol,concesionario_id) VALUES ($1,$2,$3,$4,$5)
    RETURNING id,nombre,email,rol,activo`, [d.nombre, d.email.toLowerCase(), await bcrypt.hash(d.password, 12), d.rol, req.usuario.concesionario_id]);
  res.status(201).json(u);
});

usuarios.patch('/:id', permitir('admin'), async (req, res) => {
  const { activo } = z.object({ activo: z.boolean() }).parse(req.body);
  if (req.params.id === req.usuario.id) throw new ErrorHttp(400, 'No puede desactivar su propia cuenta.');
  const [u] = await q('UPDATE usuarios SET activo=$1 WHERE id=$2 AND concesionario_id=$3 RETURNING id,activo',
    [activo, z.string().uuid().parse(req.params.id), req.usuario.concesionario_id]);
  if (!u) throw new ErrorHttp(404, 'Usuario no encontrado.');
  res.json(u);
});

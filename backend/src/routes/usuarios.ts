import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { q } from '../db/pool.js';
import { autenticar, ErrorHttp, firmar, permitir } from '../auth.js';

export const auth = Router();
const limite = rateLimit({ windowMs: 15 * 60_000, limit: 10, skipSuccessfulRequests: true, message: { error: 'Demasiados intentos. Espere 15 minutos.' } });

auth.post('/login', limite, async (req, res) => {
  const d = z.object({ email: z.string().trim().min(3), password: z.string().min(1) }).parse(req.body);
  // Vale el correo completo o solo el usuario: "usuario.hero" busca "usuario.hero@sumoto.com.co".
  const entrada = d.email.toLowerCase();
  const correo = entrada.includes('@') ? entrada : `${entrada}@sumoto.com.co`;
  const [u] = await q('SELECT * FROM usuarios WHERE email=$1 AND activo', [correo]);
  if (!u || !(await bcrypt.compare(d.password, u.password_hash))) throw new ErrorHttp(401, 'Correo o contraseña incorrectos.');
  res.json({ token: firmar(u.id), usuario: { id: u.id, nombre: u.nombre, email: u.email, rol: u.rol, marcas: u.marcas ?? [] } });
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
  res.json(await q(`SELECT id,nombre,email,rol,activo,marcas FROM usuarios WHERE concesionario_id=$1
    ${soloClientes ? "AND rol='cliente' AND activo" : ''} ORDER BY nombre`, [req.usuario.concesionario_id]));
});

// Solo el administrador maestro (sin marcas asignadas) crea y edita administradores y operarios.
// Los jefes comerciales son admin con marcas: administran el inventario de sus marcas, no los usuarios.
const maestro = (u: { rol: string; marcas?: string[] | null }) => u.rol === 'admin' && !u.marcas?.length;

usuarios.post('/', permitir('admin', 'operario'), async (req, res) => {
  const d = z.object({
    nombre: z.string().trim().min(3), email: z.string().email(), password: z.string().min(10),
    rol: z.enum(['admin', 'operario', 'cliente']), marcas: z.array(z.string().trim().min(1)).max(30).default([]),
  }).parse(req.body);
  if (d.rol !== 'cliente' && !maestro(req.usuario)) throw new ErrorHttp(403, 'Solo el administrador maestro puede crear operarios y administradores.');
  // Las marcas tienen sentido en operarios (lo que registran) y en admins (las marcas de su jefatura).
  const marcas = d.rol === 'cliente' ? [] : [...new Set(d.marcas)];
  const [u] = await q(`INSERT INTO usuarios (nombre,email,password_hash,rol,marcas,concesionario_id) VALUES ($1,$2,$3,$4,$5,$6)
    RETURNING id,nombre,email,rol,activo,marcas`, [d.nombre, d.email.toLowerCase(), await bcrypt.hash(d.password, 12), d.rol, marcas, req.usuario.concesionario_id]);
  res.status(201).json(u);
});

usuarios.patch('/:id', permitir('admin'), async (req, res) => {
  if (!maestro(req.usuario)) throw new ErrorHttp(403, 'Solo el administrador maestro puede editar usuarios.');
  const d = z.object({
    activo: z.boolean().optional(),
    marcas: z.array(z.string().trim().min(1)).max(30).optional(),
  }).parse(req.body);
  if (d.activo === false && req.params.id === req.usuario.id) throw new ErrorHttp(400, 'No puede desactivar su propia cuenta.');
  const partes: string[] = [];
  const valores: unknown[] = [];
  if (d.activo !== undefined) { valores.push(d.activo); partes.push(`activo=$${valores.length}`); }
  if (d.marcas !== undefined) { valores.push([...new Set(d.marcas)]); partes.push(`marcas=$${valores.length}`); }
  if (!partes.length) throw new ErrorHttp(400, 'No llegó ningún cambio.');
  valores.push(z.string().uuid().parse(req.params.id), req.usuario.concesionario_id);
  const [u] = await q(`UPDATE usuarios SET ${partes.join(',')} WHERE id=$${valores.length - 1} AND concesionario_id=$${valores.length}
    RETURNING id,activo,marcas`, valores);
  if (!u) throw new ErrorHttp(404, 'Usuario no encontrado.');
  res.json(u);
});

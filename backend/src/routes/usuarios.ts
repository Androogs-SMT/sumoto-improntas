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

// No hay registro público: así nadie puede crearse una cuenta y asociarse motos ajenas.
export const usuarios = Router();
usuarios.use(autenticar);

// La ficha propia, siempre fresca: la app actualiza con ella la sesión guardada en el teléfono
// (corrección de nombres, cambios de marcas) sin obligar a la gente a salir y entrar de nuevo.
usuarios.get('/me', (req, res) => {
  const u = req.usuario;
  res.json({ id: u.id, nombre: u.nombre, email: u.email, rol: u.rol, marcas: u.marcas ?? [] });
});

usuarios.get('/', permitir('admin', 'operario'), async (req, res) => {
  const u = req.usuario;
  const campos = 'id,nombre,email,rol,activo,marcas';
  if (u.rol !== 'admin') {
    // El asesor solo ve los clientes activos: los necesita para asociarlos a las ventas que registra.
    res.json(await q(`SELECT ${campos} FROM usuarios WHERE concesionario_id=$1 AND rol='cliente' AND activo ORDER BY nombre`, [u.concesionario_id]));
    return;
  }
  if (u.marcas?.length) {
    // La jefatura es implícita en la marca: el jefe ve los asesores de sus marcas (para 'Suzuki Cali'
    // solo ese equipo; 'Suzuki' y 'Suzuki Cali' no se cruzan porque son elementos distintos).
    // La lista es de asesores y clientes: otro jefe o administrador NUNCA aparece,
    // aunque comparta marca (dos jefes Suzuki, por ejemplo, no se ven entre sí).
    res.json(await q(`SELECT ${campos} FROM usuarios WHERE concesionario_id=$1
      AND ((rol='operario' AND marcas && $2::text[]) OR (rol='cliente' AND activo)) ORDER BY nombre`, [u.concesionario_id, u.marcas]));
    return;
  }
  // El administrador maestro (sin marcas) es el único que ve a todo el mundo.
  res.json(await q(`SELECT ${campos} FROM usuarios WHERE concesionario_id=$1 ORDER BY nombre`, [u.concesionario_id]));
});

// Solo el administrador maestro (sin marcas asignadas) crea y edita administradores y operarios.
// Los jefes comerciales son admin con marcas: administran el inventario de sus marcas, no los usuarios.
const maestro = (u: { rol: string; marcas?: string[] | null }) => u.rol === 'admin' && !u.marcas?.length;

usuarios.post('/', permitir('admin', 'operario'), async (req, res) => {
  const d = z.object({
    nombre: z.string().trim().min(3), email: z.string().email(), password: z.string().min(6),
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

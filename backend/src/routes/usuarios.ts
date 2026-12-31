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

usuarios.get('/', permitir('admin', 'operario', 'jefe'), async (req, res) => {
  const u = req.usuario;
  const campos = 'id,nombre,email,rol,activo,marcas';
  if (u.rol === 'operario') {
    // El asesor solo ve los clientes activos: los necesita para asociarlos a las ventas que registra.
    res.json(await q(`SELECT ${campos} FROM usuarios WHERE concesionario_id=$1 AND rol='cliente' AND activo ORDER BY nombre`, [u.concesionario_id]));
    return;
  }
  if (u.rol === 'jefe') {
    // La jefatura es implícita en la marca: el jefe ve los asesores de sus marcas (para 'Suzuki Cali'
    // solo ese equipo; 'Suzuki' y 'Suzuki Cali' no se cruzan porque son elementos distintos).
    // La lista es de asesores y clientes: otro jefe o administrador NUNCA aparece,
    // aunque comparta marca (dos jefes Suzuki, por ejemplo, no se ven entre sí).
    res.json(await q(`SELECT ${campos} FROM usuarios WHERE concesionario_id=$1
      AND ((rol='operario' AND marcas && $2::text[]) OR (rol='cliente' AND activo)) ORDER BY nombre`, [u.concesionario_id, u.marcas ?? []]));
    return;
  }
  // El administrador ve a todo el mundo, tenga o no marcas asignadas:
  // las marcas le acotan el inventario, no la gestión del personal.
  res.json(await q(`SELECT ${campos} FROM usuarios WHERE concesionario_id=$1 ORDER BY nombre`, [u.concesionario_id]));
});

/** El usuario de entrada es primer nombre + primer apellido, sin tildes ni caracteres raros
 *  (johana.pena para "Johana Peña Cardona", magda.garcia para "Magda Yuliet Garcia Jaramillo").
 *  La regla de los nombres colombianos: con dos o tres palabras el primer apellido es la segunda;
 *  con cuatro o más hay segundo nombre de por medio y el primer apellido es la tercera.
 *  Las partículas (de, del, la, los, las) no cuentan palabra: son del segundo nombre compuesto
 *  ("María de los Ángeles"). Si el correo ya existe, un número lo distingue. */
function correoDesdeNombre(nombre: string) {
  const partes = nombre.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z\s]/g, ' ').trim().split(/\s+/).filter(Boolean)
    .filter((p) => !['de', 'del', 'la', 'los', 'las'].includes(p));
  const apellido = partes.length >= 4 ? partes[2] : partes[1];
  return [partes[0], apellido].filter(Boolean).join('.');
}

async function correoLibre(base: string) {
  for (let i = 0; ; i++) {
    const usuario = i ? `${base}${i + 1}` : base;
    const [existe] = await q('SELECT 1 FROM usuarios WHERE email=$1', [`${usuario}@sumoto.com.co`]);
    if (!existe) return `${usuario}@sumoto.com.co`;
  }
}

// Solo los administradores crean y editan usuarios — los tres roles del equipo: administrador,
// jefe comercial y asesor. El jefe comercial administra el inventario de sus marcas, no el personal.
usuarios.post('/', permitir('admin'), async (req, res) => {
  const d = z.object({
    nombre: z.string().trim().min(3), email: z.string().email().optional(),
    cedula: z.string().trim().min(6).optional(), password: z.string().min(6).optional(),
    rol: z.enum(['admin', 'jefe', 'operario']), marcas: z.array(z.string().trim().min(1)).max(30).default([]),
  }).parse(req.body);
  const clave = d.cedula ?? d.password;
  if (!clave) throw new ErrorHttp(400, 'Falta la cédula: será la clave de ingreso.');
  if (d.rol === 'jefe' && !d.marcas.length) throw new ErrorHttp(400, 'El jefe comercial necesita al menos una marca: sin ella no tendría inventario que administrar.');
  const correo = d.email?.toLowerCase() ?? await correoLibre(correoDesdeNombre(d.nombre));
  const partes = d.nombre.trim().split(/\s+/);
  const corto = partes.slice(0, 2).join(' ');
  const [u] = await q(`INSERT INTO usuarios (nombre,nombre_corto,email,password_hash,rol,marcas,concesionario_id) VALUES ($1,$2,$3,$4,$5,$6,$7)
    RETURNING id,nombre,email,rol,activo,marcas`, [d.nombre, corto, correo, await bcrypt.hash(clave, 12), d.rol, [...new Set(d.marcas)], req.usuario.concesionario_id]);
  res.status(201).json(u);
});

usuarios.patch('/:id', permitir('admin'), async (req, res) => {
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

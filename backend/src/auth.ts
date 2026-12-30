import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { q } from './db/pool.js';

export type Rol = 'admin' | 'operario' | 'cliente' | 'jefe';
export interface Usuario { id: string; nombre: string; email: string; rol: Rol; concesionario_id: string; marcas: string[] }
declare global { namespace Express { interface Request { usuario: Usuario } } }

export class ErrorHttp extends Error {
  constructor(public status: number, mensaje: string) { super(mensaje); }
}

export const firmar = (id: string) => jwt.sign({ sub: id }, config.JWT_SECRET, { expiresIn: '10h', algorithm: 'HS256' });

export async function autenticar(req: Request, _res: Response, next: NextFunction) {
  const token = req.headers.authorization?.replace(/^Bearer /, '');
  if (!token) throw new ErrorHttp(401, 'Inicie sesión para continuar.');
  let id: string;
  try { id = (jwt.verify(token, config.JWT_SECRET, { algorithms: ['HS256'] }) as { sub: string }).sub; }
  catch { throw new ErrorHttp(401, 'La sesión venció. Ingrese de nuevo.'); }
  // Se consulta en cada petición: desactivar un usuario corta su acceso de inmediato.
  const [u] = await q<Usuario>('SELECT id,nombre,email,rol,concesionario_id,marcas FROM usuarios WHERE id=$1 AND activo', [id]);
  if (!u) throw new ErrorHttp(401, 'Usuario inactivo.');
  req.usuario = u;
  next();
}

export const permitir = (...roles: Rol[]) => (req: Request, _res: Response, next: NextFunction) => {
  if (!roles.includes(req.usuario.rol)) throw new ErrorHttp(403, 'Su rol no permite esta acción.');
  next();
};

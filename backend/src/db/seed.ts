import bcrypt from 'bcryptjs';
import { pool, q } from './pool.js';

const email = (process.env.ADMIN_EMAIL || '').toLowerCase();
const clave = process.env.ADMIN_PASSWORD || '';
if (!email || clave.length < 10) throw new Error('Defina ADMIN_EMAIL y ADMIN_PASSWORD (mínimo 10 caracteres) en .env');

const [c] = await q(`INSERT INTO concesionarios (nombre) VALUES ('SUMOTO S.A.')
  ON CONFLICT (nombre) DO UPDATE SET nombre = EXCLUDED.nombre RETURNING id`);
await q(`INSERT INTO usuarios (nombre,email,password_hash,rol,concesionario_id)
  VALUES ('Administrador',$1,$2,'admin',$3) ON CONFLICT (email) DO NOTHING`, [email, await bcrypt.hash(clave, 12), c.id]);
console.log(`Administrador disponible: ${email}`);
await pool.end();

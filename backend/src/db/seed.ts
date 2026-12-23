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

// Asesores del patio: cada uno registra solo las marcas que tiene asignadas.
// La clave inicial es la misma para todos (se puede sobreescribir con OPERARIO_PASSWORD); cámbiela en cuanto entren.
const OPERARIOS: [string, string, string[]][] = [
  ['usuario.hero', 'Asesor Hero', ['Hero', 'Fratelli']],
  ['usuario.suzuki', 'Asesor Suzuki', ['Suzuki']],
  ['usuario.auteco', 'Asesor Auteco', ['Auteco', 'Zontes', 'Ceronte', 'Victory', 'Kymco']],
  ['usuario.bajaj', 'Asesor Bajaj', ['Bajaj']],
  ['usuario.honda', 'Asesor Honda', ['Honda']],
  ['usuario.akt', 'Asesor AKT', ['AKT']],
];
const claveOp = process.env.OPERARIO_PASSWORD || 'Sumoto12345';
if (claveOp.length >= 10) {
  const hashOp = await bcrypt.hash(claveOp, 12);
  for (const [correo, nombre, marcas] of OPERARIOS) {
    await q(`INSERT INTO usuarios (nombre,email,password_hash,rol,marcas,concesionario_id) VALUES ($1,$2,$3,'operario',$4,$5)
      ON CONFLICT (email) DO NOTHING`, [nombre, `${correo}@sumoto.com.co`, hashOp, marcas, c.id]);
  }
  console.log('Asesores del patio disponibles (usuario.<marca>@sumoto.com.co).');
}
await pool.end();

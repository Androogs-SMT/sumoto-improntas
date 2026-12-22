// Crea backend/.env con secretos aleatorios (no sobrescribe uno existente).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';

const destino = new URL('../backend/.env', import.meta.url);
if (existsSync(destino)) console.log('backend/.env ya existe: no se modificó.');
else {
  const clave = randomBytes(12).toString('base64url');
  writeFileSync(destino, readFileSync(new URL('../backend/.env.example', import.meta.url), 'utf8')
    .replace(/^JWT_SECRET=.*$/m, `JWT_SECRET=${randomBytes(48).toString('hex')}`)
    .replace(/^ADMIN_PASSWORD=.*$/m, `ADMIN_PASSWORD=${clave}`));
  console.log('Creado backend/.env. El usuario y la contraseña del administrador están al final del archivo.');
}

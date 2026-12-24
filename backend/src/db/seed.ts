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

// Superusuarios maestros: administradores sin marcas — lo ven todo y gestionan los usuarios.
// Las claves NO van en el código fuente: se toman de variables de entorno en Railway
// (ADMIN_MASTER_PASSWORD, YOLANDA_PASSWORD y KAREN_PASSWORD); si no están definidas, la cuenta no se siembra.
const MAESTROS: [string, string, string | undefined][] = [
  ['admin.master', 'Administrador Maestro', process.env.ADMIN_MASTER_PASSWORD],
  ['yolanda.rojas', 'Yolanda Rojas', process.env.YOLANDA_PASSWORD],
  ['karen.amezquita', 'Karen Amezquita', process.env.KAREN_PASSWORD],
];
for (const [usuario, nombre, clave] of MAESTROS) {
  if (!clave) {
    console.warn(`Sin clave de entorno para ${usuario}: el superusuario no se siembra.`);
    continue;
  }
  const correo = `${usuario}@sumoto.com.co`;
  const [existe] = await q('SELECT 1 FROM usuarios WHERE email=$1', [correo]);
  if (existe) continue;
  await q(`INSERT INTO usuarios (nombre,email,password_hash,rol,concesionario_id) VALUES ($1,$2,$3,'admin',$4)`,
    [nombre, correo, await bcrypt.hash(clave, 12), c.id]);
  console.log(`Superusuario disponible: ${usuario}`);
}

// Asesores comerciales: cada uno entra con su usuario nombre.apellido y la cédula como clave inicial,
// y registra solo las marcas de su centro de trabajo. La siembra es idempotente: no pisa claves ya cambiadas.
const ASESORES: [string, string, string, string[]][] = [
  ['alejandra.amezquita', 'Amezquita Maira Alejandra', '1192800537', ['Suzuki']],
  ['alejandra.arcila', 'Arcila Arango Alejandra', '1113670027', ['Suzuki']],
  ['alethza.ramirez', 'Ramirez Hoyos Alethza', '1114623390', ['Bajaj']],
  ['angelica.ulcue', 'Ulcue Sanchez Angelica Maria', '1107512071', ['Auteco', 'TVS', 'Zontes', 'Ceronte', 'Victory', 'Kymco']],
  ['claudia.calle', 'Calle Orjuela Claudia Lorena', '1113622073', ['AKT']],
  ['claudia.serna', 'Serna Alvarez Claudia Yasmin', '67018103', ['Suzuki']],
  ['cynthia.garcia', 'Garcia Varela Cynthia Antonella', '1007700377', ['Suzuki']],
  ['daniel.forero', 'Forero Robayo Daniel Felipe', '1112389235', ['Hero', 'Fratelli']],
  ['daniela.pena', 'Peña Lopez Daniela', '1113680899', ['Suzuki']],
  ['daniela.vargas', 'Vargas Novoa Daniela Alejandra', '1052094947', ['Hero', 'Fratelli']],
  ['diana.pineda', 'Pineda Cardona Diana', '66906626', ['AKT']],
  ['diana.sanchez', 'Sanchez Quesada Diana Marcela', '1112223490', ['Suzuki']],
  ['eduardo.polo', 'Polo Valencia Eduardo Luis', '1081797805', ['AKT']],
  ['francis.murillo', 'Murillo Nieves Francis Cristina', '1107068271', ['Suzuki']],
  ['fredy.getial', 'Getial Guerron Fredy Enrique', '1112222419', ['AKT']],
  ['gina.alzate', 'Alzate Cardona Gina Vansessa', '1143855802', ['Bajaj']],
  ['helen.campo', 'Campo Bastidas Helen Julieth', '1144092905', ['Suzuki']],
  ['jackelinne.delgado', 'Delgado Aristizabal Jackelinne', '67017403', ['Hero', 'Fratelli']],
  ['jaiver.cano', 'Cano Cardenas Jaiver', '1192780302', ['AKT']],
  ['javier.bravo', 'Bravo Ardiles Javier Jose', '5141926', ['Suzuki']],
  ['jenny.velasquez', 'Velasquez Maya Jenny Marcela', '1114896043', ['Honda']],
  ['jessica.rodriguez', 'Rodriguez Parra Jessica Alexandra', '1112219625', ['Suzuki']],
  ['jhon.rosero', 'Rosero Morales Jhon Anderson', '1113539265', ['Suzuki']],
  ['juliana.duran', 'Duran Ordoñez Juliana', '1192811503', ['Hero', 'Fratelli']],
  ['kerlin.riascos', 'Riascos Pizarro Kerlin Yuliana', '1006217193', ['Suzuki']],
  ['laura.marin', 'Marin Guzman Laura Maria', '1115083176', ['AKT']],
  ['leydi.marulanda', 'Marulanda Martinez Leydi Jovanna', '31582897', ['Auteco', 'TVS', 'Zontes', 'Ceronte', 'Victory', 'Kymco']],
  ['luisa.jaramillo', 'Jaramillo Mora Luisa Fernanda', '1113669806', ['Bajaj']],
  ['magali.escobar', 'Escobar Villamil Magali', '1114835617', ['Suzuki']],
  ['magda.garcia', 'Garcia Jaramillo Magda Yuliet', '66782057', ['AKT']],
  ['maria.ospina', 'Ospina Cuellar Maria de los Angeles', '1113658906', ['Hero', 'Fratelli']],
  ['maria.pineda', 'Pineda Chamorro Maria Vanessa', '1113658768', ['AKT']],
  ['maryuri.lopez', 'Lopez Alegria Maryuri', '1130658033', ['AKT']],
  ['milton.zapata', 'Zapata Guerrero Milton Alberto', '1144056688', ['Suzuki']],
  ['nasly.hoyos', 'Hoyos Lasso Nasly Amparo', '1113514192', ['AKT']],
  ['octavio.quintero', 'Quintero Ospina Octavio Felipe', '14699943', ['AKT']],
  ['ronaldo.ayala', 'Ayala Perdomo Ronaldo', '1006331482', ['Suzuki']],
  ['sandra.ospina', 'Ospina Martinez Sandra Lorena', '66658716', ['Suzuki']],
  ['steven.hernandez', 'Hernandez Arroyo Steven Andres', '1113656022', ['AKT']],
  ['tatianna.rojas', 'Rojas Mora Tatianna', '1130679688', ['Bajaj']],
  ['valeria.villalobos', 'Villalobos Caicedo Valeria', '1113639537', ['AKT']],
  ['victoria.soto', 'Soto Diago Victoria', '1114900044', ['Honda']],
  ['yurani.perea', 'Perea Guerrero Yurani', '66661453', ['AKT']],
  ['yuri.carvajal', 'Carvajal Muñoz Yuri Tatiana', '1061796473', ['Suzuki']],
  ['zamira.montenegro', 'Montenegro Murillo Zamira Isabel', '1113661825', ['Bajaj']],
];
for (const [usuario, nombre, cedula, marcas] of ASESORES) {
  const correo = `${usuario}@sumoto.com.co`;
  const [existe] = await q('SELECT 1 FROM usuarios WHERE email=$1', [correo]);
  if (existe) continue;
  await q(`INSERT INTO usuarios (nombre,email,password_hash,rol,marcas,concesionario_id) VALUES ($1,$2,$3,'operario',$4,$5)`,
    [nombre, correo, await bcrypt.hash(cedula, 12), marcas, c.id]);
}
console.log(`${ASESORES.length} asesores comerciales verificados (nombre.apellido, clave: su cédula).`);

// Jefes comerciales: administran el inventario de las marcas de su jefatura (verificar, cotejar, exportar),
// sin gestión de usuarios. Las marcas cubren las de los asesores de su centro de trabajo.
const JEFES: [string, string, string, string[]][] = [
  ['diana.castillo', 'Castillo Londoño Diana Mercedes', '1116250963', ['Suzuki']],
  ['jefferson.diaz', 'Diaz Martinez Jefferson', '1144141364', ['Hero', 'Fratelli']],
  ['katherine.cuevas', 'Cuevas Morales Katherine', '1113689454', ['Suzuki']],
  ['luis.benitez', 'Benitez Rondon Luis Felipe', '1116246691', ['Auteco', 'TVS', 'Zontes', 'Ceronte', 'Victory', 'Kymco', 'Bajaj', 'Honda']],
  ['miller.solarte', 'Solarte Ibarra Miller Orlando', '14696449', ['AKT']],
];
for (const [usuario, nombre, cedula, marcas] of JEFES) {
  const correo = `${usuario}@sumoto.com.co`;
  const [existe] = await q('SELECT 1 FROM usuarios WHERE email=$1', [correo]);
  if (existe) continue;
  await q(`INSERT INTO usuarios (nombre,email,password_hash,rol,marcas,concesionario_id) VALUES ($1,$2,$3,'admin',$4,$5)`,
    [nombre, correo, await bcrypt.hash(cedula, 12), marcas, c.id]);
}
console.log(`${JEFES.length} jefes comerciales verificados (admin de sus marcas, clave: su cédula).`);

// Corrección única (una sola vez por base): TVS se agrega a las cuentas del centro Auteco y
// el jefe Benitez recibe Bajaj y Honda. Solo se aplica a quien conserve exactamente las marcas
// originales de la siembra; si alguien las editó a mano en Usuarios, se respeta.
const correccion = await q("INSERT INTO migraciones (id) VALUES ('auteco-tvs-benitez') ON CONFLICT DO NOTHING RETURNING id");
if (correccion.length) {
  const viejas = ['Auteco', 'Zontes', 'Ceronte', 'Victory', 'Kymco'];
  await q(`UPDATE usuarios SET marcas=$1 WHERE rol='operario' AND marcas=$2`,
    [['Auteco', 'TVS', 'Zontes', 'Ceronte', 'Victory', 'Kymco'], viejas]);
  await q(`UPDATE usuarios SET marcas=$1 WHERE email='luis.benitez@sumoto.com.co' AND marcas=$2`,
    [['Auteco', 'TVS', 'Zontes', 'Ceronte', 'Victory', 'Kymco', 'Bajaj', 'Honda'], viejas]);
  console.log('Corrección aplicada: TVS en el centro Auteco; Benitez con Bajaj y Honda.');
}

// Las cuentas genéricas del arranque se borran: el registro ya es personal por asesor.
// Si alguna llegara a tener motos o capturas a su nombre, no se puede borrar sin romper la trazabilidad: queda desactivada.
const GENERICAS = ['usuario.hero@sumoto.com.co','usuario.suzuki@sumoto.com.co','usuario.auteco@sumoto.com.co','usuario.bajaj@sumoto.com.co','usuario.honda@sumoto.com.co','usuario.akt@sumoto.com.co'];
await q(`DELETE FROM usuarios u WHERE u.email = ANY($1)
  AND NOT EXISTS (SELECT 1 FROM motocicletas m WHERE m.operario_id = u.id)
  AND NOT EXISTS (SELECT 1 FROM improntas i WHERE i.usuario_id = u.id)
  AND NOT EXISTS (SELECT 1 FROM improntas_historial h WHERE h.usuario_id = u.id)`, [GENERICAS]);
await q("UPDATE usuarios SET activo=false WHERE rol='operario' AND email = ANY($1)", [GENERICAS]);

await pool.end();

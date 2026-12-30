import bcrypt from 'bcryptjs';
import { pool, q } from './pool.js';

const email = (process.env.ADMIN_EMAIL || '').toLowerCase();
const clave = process.env.ADMIN_PASSWORD || '';
if (!email || clave.length < 10) throw new Error('Defina ADMIN_EMAIL y ADMIN_PASSWORD (mínimo 10 caracteres) en .env');

const [c] = await q(`INSERT INTO concesionarios (nombre) VALUES ('SUMOTO S.A.')
  ON CONFLICT (nombre) DO UPDATE SET nombre = EXCLUDED.nombre RETURNING id`);

// Superusuarios maestros: administradores sin marcas — lo ven todo y gestionan los usuarios.
// Las claves NO van en el código fuente: se toman de variables de entorno en Railway
// (ADMIN_MASTER_PASSWORD, YOLANDA_PASSWORD y KAREN_PASSWORD); si no están definidas, la cuenta no se siembra.
const MAESTROS: [string, string, string | undefined][] = [
  ['admin.master', 'Administrador Maestro', process.env.ADMIN_MASTER_PASSWORD],
  ['yolanda.rojas', 'Yolanda Rojas', process.env.YOLANDA_PASSWORD],
  ['karen.amezquita', 'Karen Amezquita', process.env.KAREN_PASSWORD],
];
// El nombre puede traer una marca '|' justo después del primer apellido: separa lo que se muestra
// en las filas de Motos (nombres + primer apellido) del nombre completo, que sigue mandando en
// Usuarios, Mi cuenta, el Excel y el cotejo. Sin marca, el corto es el completo (un solo apellido).
const partir = (n: string) => {
  const i = n.indexOf('|');
  if (i < 0) return { nombre: n, corto: n };
  return { nombre: n.replace('|', ' '), corto: n.slice(0, i).trim() };
};

for (const [usuario, nombre, clave] of MAESTROS) {
  if (!clave) {
    console.warn(`Sin clave de entorno para ${usuario}: el superusuario no se siembra.`);
    continue;
  }
  const correo = `${usuario}@sumoto.com.co`;
  const partido = partir(nombre);
  const hash = await bcrypt.hash(clave, 12);
  // La variable de entorno manda: si la cuenta ya existe, su clave se sincroniza con ella
  // en cada arranque — cambiar la variable en Railway y redesplegar restablece el acceso.
  const [existe] = await q('SELECT 1 FROM usuarios WHERE email=$1', [correo]);
  if (existe) {
    await q('UPDATE usuarios SET password_hash=$2, activo=true WHERE email=$1', [correo, hash]);
    console.log(`Superusuario verificado: ${usuario} (clave sincronizada con la variable de entorno)`);
    continue;
  }
  await q(`INSERT INTO usuarios (nombre,nombre_corto,email,password_hash,rol,concesionario_id) VALUES ($1,$2,$3,$4,'admin',$5)`,
    [partido.nombre, partido.corto, correo, hash, c.id]);
  console.log(`Superusuario disponible: ${usuario}`);
}

// El administrador inicial es solo la puerta de arranque: nace cuando todavía no hay ningún
// maestro. Si ya existe un administrador sin marcas (admin.master u otro), no se siembra —
// así no resucita en cada arranque una vez reemplazado.
const maestroExiste = async () => {
  const [m] = await q("SELECT 1 FROM usuarios WHERE rol='admin' AND marcas='{}' AND email<>$1 AND activo LIMIT 1", [email]);
  return !!m;
};
if (await maestroExiste()) {
  console.log('Ya hay un administrador maestro: el administrador inicial no se siembra.');
} else {
  await q(`INSERT INTO usuarios (nombre,email,password_hash,rol,concesionario_id)
    VALUES ('Administrador',$1,$2,'admin',$3) ON CONFLICT (email) DO NOTHING`, [email, await bcrypt.hash(clave, 12), c.id]);
  console.log(`Administrador disponible: ${email}`);
}

// Asesores comerciales: cada uno entra con su usuario nombre.apellido y la cédula como clave inicial,
// y registra solo las marcas de su centro de trabajo. La siembra es idempotente: no pisa claves ya cambiadas.
// El nombre se guarda en orden de lectura (Nombres Apellidos): es lo que se muestra en pantalla,
// en el Excel y en el PDF, sin reordenamientos — la cantidad de apellidos varía de persona a persona
// y ninguna rotación de palabras puede adivinarla. Por eso la siembra también corrige el nombre
// de los que ya existen: esta lista es la fuente de verdad.
const ASESORES: [string, string, string, string[]][] = [
  ['alejandra.amezquita', 'Maira Alejandra Amezquita', '1192800537', ['Suzuki Cali']],
  ['alejandra.arcila', 'Alejandra Arcila|Arango', '1113670027', ['Suzuki']],
  ['alethza.ramirez', 'Alethza Ramirez|Hoyos', '1114623390', ['Bajaj']],
  ['angelica.ulcue', 'Angelica Maria Ulcue|Sanchez', '1107512071', ['Auteco']],
  ['claudia.calle', 'Claudia Lorena Calle|Orjuela', '1113622073', ['AKT']],
  ['claudia.serna', 'Claudia Yasmin Serna|Alvarez', '67018103', ['Suzuki Cali']],
  ['cynthia.garcia', 'Cynthia Antonella Garcia|Varela', '1007700377', ['Suzuki']],
  ['daniel.forero', 'Daniel Felipe Forero|Robayo', '1112389235', ['Hero', 'Fratelli']],
  ['daniela.pena', 'Daniela Peña|Lopez', '1113680899', ['Suzuki']],
  ['daniela.vargas', 'Daniela Alejandra Vargas|Novoa', '1052094947', ['Hero', 'Fratelli']],
  ['diana.pineda', 'Diana Pineda|Cardona', '66906626', ['AKT']],
  ['diana.sanchez', 'Diana Marcela Sanchez|Quesada', '1112223490', ['Suzuki']],
  ['eduardo.polo', 'Eduardo Luis Polo|Valencia', '1081797805', ['AKT']],
  ['francis.murillo', 'Francis Cristina Murillo|Nieves', '1107068271', ['Suzuki']],
  ['fredy.getial', 'Fredy Enrique Getial|Guerron', '1112222419', ['AKT']],
  ['gina.alzate', 'Gina Vansessa Alzate|Cardona', '1143855802', ['Bajaj']],
  ['helen.campo', 'Helen Julieth Campo|Bastidas', '1144092905', ['Suzuki Cali']],
  ['jackelinne.delgado', 'Jackelinne Delgado|Aristizabal', '67017403', ['Hero', 'Fratelli']],
  ['jaiver.cano', 'Jaiver Cano|Cardenas', '1192780302', ['AKT']],
  ['javier.bravo', 'Javier Jose Bravo|Ardiles', '5141926', ['Suzuki']],
  ['jenny.velasquez', 'Jenny Marcela Velasquez|Maya', '1114896043', ['Honda']],
  ['jessica.rodriguez', 'Jessica Alexandra Rodriguez|Parra', '1112219625', ['Suzuki']],
  ['jhon.rosero', 'Jhon Anderson Rosero|Morales', '1113539265', ['Suzuki']],
  ['jose.salazar', 'Jose Antonio Salazar|Henao', '94323621', ['Hero', 'Fratelli']],
  ['juliana.duran', 'Juliana Duran|Ordoñez', '1192811503', ['Hero', 'Fratelli']],
  ['kerlin.riascos', 'Kerlin Yuliana Riascos|Pizarro', '1006217193', ['Suzuki']],
  ['laura.marin', 'Laura Maria Marin|Guzman', '1115083176', ['AKT']],
  ['leydi.marulanda', 'Leydi Jovanna Marulanda|Martinez', '31582897', ['Auteco']],
  ['luisa.jaramillo', 'Luisa Fernanda Jaramillo|Mora', '1113669806', ['Bajaj']],
  ['magali.escobar', 'Magali Escobar|Villamil', '1114835617', ['Suzuki']],
  ['magda.garcia', 'Magda Yuliet Garcia|Jaramillo', '66782057', ['AKT']],
  ['maria.ospina', 'Maria de los Angeles Ospina|Cuellar', '1113658906', ['Hero', 'Fratelli']],
  ['maria.pineda', 'Maria Vanessa Pineda|Chamorro', '1113658768', ['AKT']],
  ['maryuri.lopez', 'Maryuri Lopez|Alegria', '1130658033', ['AKT']],
  ['milton.zapata', 'Milton Alberto Zapata|Guerrero', '1144056688', ['Suzuki Cali']],
  ['nasly.hoyos', 'Nasly Amparo Hoyos|Lasso', '1113514192', ['AKT']],
  ['octavio.quintero', 'Octavio Felipe Quintero|Ospina', '14699943', ['AKT']],
  ['ronaldo.ayala', 'Ronaldo Ayala|Perdomo', '1006331482', ['Suzuki']],
  ['sandra.ospina', 'Sandra Lorena Ospina|Martinez', '66658716', ['Suzuki']],
  ['steven.hernandez', 'Steven Andres Hernandez|Arroyo', '1113656022', ['AKT']],
  ['tatianna.rojas', 'Tatianna Rojas|Mora', '1130679688', ['Bajaj']],
  ['valeria.villalobos', 'Valeria Villalobos|Caicedo', '1113639537', ['AKT']],
  ['victoria.soto', 'Victoria Soto|Diago', '1114900044', ['Honda']],
  ['yurani.perea', 'Yurani Perea|Guerrero', '66661453', ['AKT']],
  ['yuri.carvajal', 'Yuri Tatiana Carvajal|Muñoz', '1061796473', ['Suzuki']],
  ['zamira.montenegro', 'Zamira Isabel Montenegro|Murillo', '1113661825', ['Bajaj']],
];
for (const [usuario, nombreCrudo, cedula, marcas] of ASESORES) {
  const { nombre, corto } = partir(nombreCrudo);
  const correo = `${usuario}@sumoto.com.co`;
  const [existe] = await q('SELECT 1 FROM usuarios WHERE email=$1', [correo]);
  if (existe) {
    await q('UPDATE usuarios SET nombre=$1, nombre_corto=$3 WHERE email=$2 AND (nombre<>$1 OR nombre_corto IS DISTINCT FROM $3)', [nombre, correo, corto]);
    continue;
  }
  await q(`INSERT INTO usuarios (nombre,nombre_corto,email,password_hash,rol,marcas,concesionario_id) VALUES ($1,$2,$3,$4,'operario',$5,$6)`,
    [nombre, corto, correo, await bcrypt.hash(cedula, 12), marcas, c.id]);
}
console.log(`${ASESORES.length} asesores comerciales verificados (nombre.apellido, clave: su cédula).`);

// Jefes comerciales: administran el inventario de las marcas de su jefatura (verificar, cotejar, exportar),
// sin gestión de usuarios. Las marcas cubren las de los asesores de su centro de trabajo.
const JEFES: [string, string, string, string[]][] = [
  ['diana.castillo', 'Diana Mercedes Castillo|Londoño', '1116250963', ['Suzuki Cali']],
  ['jefferson.diaz', 'Jefferson Diaz|Martinez', '1144141364', ['Hero', 'Fratelli']],
  ['katherine.cuevas', 'Katherine Cuevas|Morales', '1113689454', ['Suzuki']],
  ['luis.benitez', 'Luis Felipe Benitez|Rondon', '1116246691', ['Auteco', 'Bajaj', 'Honda']],
  ['miller.solarte', 'Miller Orlando Solarte|Ibarra', '14696449', ['AKT']],
];
for (const [usuario, nombreCrudo, cedula, marcas] of JEFES) {
  const { nombre, corto } = partir(nombreCrudo);
  const correo = `${usuario}@sumoto.com.co`;
  const [existe] = await q('SELECT 1 FROM usuarios WHERE email=$1', [correo]);
  if (existe) {
    await q('UPDATE usuarios SET nombre=$1, nombre_corto=$3 WHERE email=$2 AND (nombre<>$1 OR nombre_corto IS DISTINCT FROM $3)', [nombre, correo, corto]);
    await q("UPDATE usuarios SET rol='jefe' WHERE email=$1 AND rol='admin' AND marcas<>'{}'", [correo]);
    continue;
  }
  await q(`INSERT INTO usuarios (nombre,nombre_corto,email,password_hash,rol,marcas,concesionario_id) VALUES ($1,$2,$3,$4,'jefe',$5,$6)`,
    [nombre, corto, correo, await bcrypt.hash(cedula, 12), marcas, c.id]);
}
console.log(`${JEFES.length} jefes comerciales verificados (inventario de sus marcas, clave: su cédula).`);

// Administradores sembrados con cédula: gestionan usuarios como todo administrador. Con marcas
// asignadas su inventario queda acotado a ellas; sin marcas lo ven todo (como los maestros, pero
// con la cédula como clave en vez de la clave de la variable de entorno). Si las marcas o el rol
// se editan a mano en Usuarios, la siembra no los sobrescribe.
const ADMINISTRADORES: [string, string, string, string[]][] = [
  ['johana.pena', 'Johana Peña|Cardona', '31575904', ['AKT']],
  ['yenny.galvis', 'Yenny Galvis', '66657305', []],
];
for (const [usuario, nombreCrudo, cedula, marcas] of ADMINISTRADORES) {
  const { nombre, corto } = partir(nombreCrudo);
  const correo = `${usuario}@sumoto.com.co`;
  const [existe] = await q('SELECT 1 FROM usuarios WHERE email=$1', [correo]);
  if (existe) {
    await q('UPDATE usuarios SET nombre=$1, nombre_corto=$3 WHERE email=$2 AND (nombre<>$1 OR nombre_corto IS DISTINCT FROM $3)', [nombre, correo, corto]);
    continue;
  }
  await q(`INSERT INTO usuarios (nombre,nombre_corto,email,password_hash,rol,marcas,concesionario_id) VALUES ($1,$2,$3,$4,'admin',$5,$6)`,
    [nombre, corto, correo, await bcrypt.hash(cedula, 12), marcas, c.id]);
}
console.log(`${ADMINISTRADORES.length} administradores sembrados verificados (clave: su cédula).`);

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

// Corrección única: las cinco submarcas de Auteco (TVS, Zontes, Ceronte, Victory, Kymco) no se
// asignan por separado — la marca madre ya las incluye. Se quitan de la lista de quien tenga
// Auteco conservando el orden; quien tenga solo una submarca (sin la madre) queda intacto.
const submarcas = await q("INSERT INTO migraciones (id) VALUES ('auteco-submarcas-madre') ON CONFLICT DO NOTHING RETURNING id");
if (submarcas.length) {
  await q(`UPDATE usuarios SET marcas = (
    SELECT array_agg(x ORDER BY ord) FROM unnest(marcas) WITH ORDINALITY AS u(x, ord)
    WHERE x NOT IN ('TVS','Zontes','Ceronte','Victory','Kymco'))
    WHERE 'Auteco' = ANY(marcas) AND marcas && ARRAY['TVS','Zontes','Ceronte','Victory','Kymco']::text[]`);
  console.log('Corrección aplicada: submarcas de Auteco absorbidas por la marca madre.');
}

// Corrección única: el equipo de Diana Castillo (Cali) se clasifica como 'Suzuki Cali' y la
// jefatura queda implícita en la marca — ya no hay asignaciones manuales de jefe_id. Se reclasifican
// las cuentas del equipo que sigan con solo 'Suzuki' y las motos Suzuki que hayan registrado
// (si no, su propio inventario histórico quedaría invisible para ellos). El resto de Suzuki sigue
// con Katherine Cuevas. jefe_id se retira en todas las cuentas: el mecanismo quedó sin uso.
const suzukiCali = await q("INSERT INTO migraciones (id) VALUES ('suzuki-cali-equipo') ON CONFLICT DO NOTHING RETURNING id");
if (suzukiCali.length) {
  const equipoCali = ['diana.castillo@sumoto.com.co', 'milton.zapata@sumoto.com.co', 'alejandra.amezquita@sumoto.com.co', 'helen.campo@sumoto.com.co', 'claudia.serna@sumoto.com.co'];
  await q(`UPDATE usuarios SET marcas='{Suzuki Cali}' WHERE email=ANY($1) AND marcas='{Suzuki}'`, [equipoCali]);
  await q(`UPDATE motocicletas SET marca='Suzuki Cali' WHERE lower(trim(marca))='suzuki' AND operario_id IN (SELECT id FROM usuarios WHERE email=ANY($1))`, [equipoCali]);
  await q('UPDATE usuarios SET jefe_id=NULL WHERE jefe_id IS NOT NULL');
  console.log('Corrección aplicada: equipo de Cali clasificado como Suzuki Cali; asignaciones de jefatura retiradas.');
}

// Retiro del administrador inicial una vez hay maestro: si no tiene rastro propio (motos,
// capturas o validaciones a su nombre) se borra de las tablas; si lo tiene queda desactivado,
// porque borrarlo rompería la trazabilidad de lo que registró o validó.
if (await maestroExiste()) {
  await q(`DELETE FROM usuarios u WHERE u.email=$1
    AND NOT EXISTS (SELECT 1 FROM motocicletas m WHERE m.operario_id = u.id)
    AND NOT EXISTS (SELECT 1 FROM motocicletas m WHERE m.cliente_id = u.id)
    AND NOT EXISTS (SELECT 1 FROM improntas i WHERE i.usuario_id = u.id)
    AND NOT EXISTS (SELECT 1 FROM improntas_historial h WHERE h.usuario_id = u.id)
    AND NOT EXISTS (SELECT 1 FROM usuarios x WHERE x.jefe_id = u.id)`, [email]);
  await q('UPDATE usuarios SET activo=false WHERE email=$1', [email]);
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

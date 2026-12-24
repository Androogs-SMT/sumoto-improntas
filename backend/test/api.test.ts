// Pruebas de extremo a extremo. Use una base DESECHABLE: se borran todas las tablas.
//   TEST_DATABASE_URL=postgres://... npm test
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import request from 'supertest';
import sharp from 'sharp';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('Defina TEST_DATABASE_URL (base desechable).');
Object.assign(process.env, { DATABASE_URL: url, JWT_SECRET: randomBytes(32).toString('hex'), VISION_PROVIDER: 'simulado', STORAGE_DRIVER: 'local', STORAGE_DIR: './uploads-test', NODE_ENV: 'test' });

const { app } = await import('../src/app.js');
const { pool, q } = await import('../src/db/pool.js');
const { estadoSegunImprontas, normalizar } = await import('../src/services/reglas.js');
const { mejorNumero } = await import('../src/services/vision.js');
const bcrypt = (await import('bcryptjs')).default;

const clave = randomBytes(12).toString('hex');
let nitida: Buffer, borrosa: Buffer;
const tok: Record<string, string> = {};
const ids: Record<string, string> = {};
let moto = '';
const api = (quien: string) => {
  const h = { Authorization: `Bearer ${tok[quien]}` };
  return { get: (u: string) => request(app).get(u).set(h), post: (u: string) => request(app).post(u).set(h), patch: (u: string) => request(app).patch(u).set(h) };
};
// Las capturas (registro posterior o retomas) son de una sola foto.
const capturar = (quien: string, tipo: string, foto = nitida, captura = randomUUID()) =>
  api(quien).post(`/api/motos/${moto}/improntas`).field('tipo', tipo).field('captura_id', captura).attach('foto', foto, 'a.jpg');

// El registro llega con los datos confirmados y las fotos en una sola petición; la del motor es opcional.
const registrar = (quien: string, opt: { chasis?: Buffer | null; motor?: Buffer | null; extra?: Record<string, string> } = {}) => {
  let r = api(quien).post('/api/motos');
  const campos: Record<string, string> = {
    vin: 'TESTVN12345678901', numero_chasis: 'CH123456', numero_motor: 'MT123456',
    marca: 'Suzuki', modelo: 'Prueba', color: 'Azul', factura_numero: 'F-1',
    captura_chasis: randomUUID(), captura_motor: randomUUID(), ...opt.extra,
  };
  for (const [k, v] of Object.entries(campos)) r = r.field(k, v);
  if (opt.chasis !== null) r = r.attach('foto_chasis', opt.chasis ?? nitida, 'c.jpg');
  if (opt.motor !== null) r = r.attach('foto_motor', opt.motor ?? nitida, 'm.jpg');
  return r;
};

before(async () => {
  await q('DROP TABLE IF EXISTS improntas_historial, improntas, motocicletas, usuarios, concesionarios CASCADE');
  await pool.query(readFileSync(new URL('../src/db/schema.sql', import.meta.url), 'utf8'));
  const [c] = await q("INSERT INTO concesionarios (nombre) VALUES ('Prueba') RETURNING id");
  const hash = await bcrypt.hash(clave, 4);
  for (const [k, rol] of [['admin', 'admin'], ['op1', 'operario'], ['op2', 'operario'], ['cli1', 'cliente'], ['cli2', 'cliente']]) {
    const [u] = await q('INSERT INTO usuarios (nombre,email,password_hash,rol,concesionario_id) VALUES ($1,$2,$3,$4,$5) RETURNING id', [k, `${k}@t.co`, hash, rol, c.id]);
    ids[k] = u.id;
    tok[k] = (await request(app).post('/api/auth/login').send({ email: `${k}@t.co`, password: clave })).body.token;
  }
  const ruido = Buffer.from(randomBytes(900 * 700)).map((v) => v % 200);
  nitida = await sharp(Buffer.from(ruido), { raw: { width: 900, height: 700, channels: 1 } }).jpeg().toBuffer();
  borrosa = await sharp({ create: { width: 900, height: 700, channels: 3, background: '#777' } }).jpeg().toBuffer();
});
after(() => pool.end());

test('reglas puras', () => {
  assert.equal(normalizar(' ab-12 o0 '), 'AB12O0');
  const ok = (tipo: any) => ({ tipo, calidad: 'APROBADA' as const, discrepancia: false });
  // solo el chasis manda: aprobado queda RECIBIDA (espera al jefe); rechazado o con discrepancia queda PENDIENTE
  assert.equal(estadoSegunImprontas([]), 'RECIBIDA');
  assert.equal(estadoSegunImprontas([ok('CHASIS')]), 'RECIBIDA');
  assert.equal(estadoSegunImprontas([ok('CHASIS'), ok('MOTOR')]), 'RECIBIDA');
  assert.equal(estadoSegunImprontas([{ ...ok('CHASIS'), calidad: 'RECHAZADA' as const }]), 'PENDIENTE');
  assert.equal(estadoSegunImprontas([{ ...ok('CHASIS'), discrepancia: true }]), 'PENDIENTE');
  assert.equal(estadoSegunImprontas([ok('MOTOR')]), 'RECIBIDA'); // el motor solo no cambia nada
  // el extractor del OCR une fragmentos separados por espacios y prefiere mezcla de letras y dígitos
  assert.equal(mejorNumero('7 ZZ CAEN 0 4 4\nSENS N'), '7ZZCAEN044');
  assert.equal(mejorNumero('ruido sin nada util'), '');
});

test('el operario registra una moto con fotos y queda validada; los demás no la ven', async () => {
  const r = await registrar('op1', { extra: { cliente_id: ids.cli1 } });
  assert.equal(r.status, 201, r.text);
  moto = r.body.id;
  const m = (await api('op1').get(`/api/motos/${moto}`)).body;
  assert.equal(m.numero_chasis, 'CH123456'); // queda lo que el asesor confirmó, no lo del OCR
  assert.equal(m.estado, 'RECIBIDA'); // las fotos pasaron; ahora espera la verificación del jefe
  assert.equal(m.improntas.length, 2);
  assert.equal(m.improntas.every((i: any) => i.vigente && i.calidad === 'APROBADA' && !i.tiene_contexto), true);
  assert.equal((await api('op2').get(`/api/motos/${moto}`)).status, 404);
  assert.equal((await api('cli2').get(`/api/motos/${moto}`)).status, 404);
  assert.equal((await api('cli1').get(`/api/motos/${moto}`)).status, 200);
  // Sin adjuntos: aquí se verifica la autorización, no la subida (adjuntarlas reinicia la conexión: el 403 sale antes de que lleguen).
  const soloCampos = (quien: string) => api(quien).post(`/api/motos/${moto}/improntas`).field('tipo', 'CHASIS').field('captura_id', randomUUID());
  assert.equal((await soloCampos('cli1')).status, 403);
  assert.equal((await soloCampos('op2')).status, 404);
});

test('el registro exige la foto del chasis pero no la del motor; rechaza VIN repetido', async () => {
  // Sin foto de chasis: 400.
  const sinChasis = await api('op1').post('/api/motos')
    .field('vin', 'TESTVN12345678902').field('numero_chasis', 'CH99999')
    .field('marca', 'Suzuki').field('modelo', 'X').field('color', 'Azul').field('factura_numero', 'F-2')
    .field('captura_chasis', randomUUID());
  assert.equal(sinChasis.status, 400);
  // Foto de motor sin confirmar su número: 400.
  const motorSinNumero = await registrar('op1', { extra: { vin: 'TESTVN12345678902', factura_numero: 'F-2', numero_motor: '' } });
  assert.equal(motorSinNumero.status, 400);
  assert.equal((await registrar('op1', { extra: { vin: 'TESTVN12345678903', factura_numero: 'F-3' } })).status, 201);
  const repetido = await registrar('op1', { extra: { vin: 'TESTVN12345678903', factura_numero: 'F-3b' } });
  assert.equal(repetido.status, 409);
});

test('registro sin foto del motor: queda validada solo con el chasis', async () => {
  const r = await registrar('op1', { motor: null, extra: { vin: 'TESTVN12345678905', factura_numero: 'F-5', numero_motor: '', captura_motor: '' } });
  assert.equal(r.status, 201, r.text);
  const m = (await api('op1').get(`/api/motos/${r.body.id}`)).body;
  assert.equal(m.estado, 'RECIBIDA'); // el chasis aprobado basta; falta la validación del jefe
  assert.equal(m.improntas.length, 1);
  assert.equal(m.improntas[0].tipo, 'CHASIS');
  assert.equal(m.numero_motor, null);
  // El motor se puede tomar después como retoma: sigue sin afectar el estado.
  const cap = await api('op1').post(`/api/motos/${r.body.id}/improntas`).field('tipo', 'MOTOR').field('captura_id', randomUUID()).attach('foto', nitida, 'a.jpg');
  assert.equal(cap.status, 201, cap.text);
  const despues = (await api('op1').get(`/api/motos/${r.body.id}`)).body;
  assert.equal(despues.estado, 'RECIBIDA');
  assert.equal(despues.numero_motor, 'DEMOCHASIS12345'); // la retoma define el número (lectura simulada)
});

test('foto borrosa en el registro: impronta rechazada y retoma necesaria', async () => {
  const r = await registrar('op1', { chasis: borrosa, extra: { vin: 'TESTVN12345678904', factura_numero: 'F-4' } });
  assert.equal(r.status, 201, r.text);
  const m2 = r.body.id;
  const m = (await api('op1').get(`/api/motos/${m2}`)).body;
  assert.equal(m.estado, 'PENDIENTE');
  const chasis = m.improntas.find((i: any) => i.tipo === 'CHASIS');
  assert.equal(chasis.calidad, 'RECHAZADA');
  // La retoma con buena foto actualiza el número registrado con la lectura (simulada en pruebas).
  const cap = await api('op1').post(`/api/motos/${m2}/improntas`).field('tipo', 'CHASIS').field('captura_id', randomUUID()).attach('foto', nitida, 'a.jpg');
  assert.equal(cap.status, 201, cap.text);
  const despues = (await api('op1').get(`/api/motos/${m2}`)).body;
  assert.equal(despues.estado, 'RECIBIDA'); // la retoma aprobada la devuelve a espera del jefe
  assert.equal(despues.numero_chasis, 'DEMOCHASIS12345');
});

test('lectura en vivo del OCR (modo simulado en pruebas)', async () => {
  const r = await api('op1').post('/api/motos/lectura').field('tipo', 'CHASIS').attach('foto', nitida, 'a.jpg');
  assert.equal(r.status, 200, r.text);
  assert.equal(typeof r.body.numero, 'string');
  assert.equal(r.body.problemas.length, 0);
  const borrosaRes = await api('op1').post('/api/motos/lectura').field('tipo', 'MOTOR').attach('foto', borrosa, 'a.jpg');
  assert.equal(borrosaRes.body.problemas.length > 0, true);
});

test('retoma del motor: el reintento no duplica y actualiza el número', async () => {
  const captura = randomUUID();
  assert.equal((await capturar('op1', 'MOTOR', nitida, captura)).status, 201);
  assert.equal((await capturar('op1', 'MOTOR', nitida, captura)).status, 200); // reintento de la cola sin conexión
  const m = (await api('op1').get(`/api/motos/${moto}`)).body;
  assert.equal(m.numero_motor, 'DEMOCHASIS12345'); // la retoma define el número (lectura simulada)
  assert.equal(m.improntas.filter((i: any) => i.tipo === 'MOTOR' && i.vigente).length, 1);
});

test('un intento borroso no reemplaza una impronta aprobada', async () => {
  await capturar('op1', 'CHASIS', borrosa);
  assert.equal((await api('op1').get(`/api/motos/${moto}`)).body.estado, 'RECIBIDA');
  assert.equal((await api('op1').get(`/api/motos/${moto}`)).body.numero_chasis, 'CH123456');
});

test('cliente: sin historial ni intentos; fotos protegidas', async () => {
  const m = (await api('cli1').get(`/api/motos/${moto}`)).body;
  assert.equal(m.historial.length, 0);
  assert.equal(m.improntas.length, 2);
  const foto = `/api/motos/${moto}/improntas/${m.improntas[0].id}/numero`;
  assert.equal((await api('cli1').get(foto)).status, 200);
  assert.equal((await api('cli2').get(foto)).status, 404);
  assert.equal((await request(app).get(foto)).status, 401);
});

test('validación del jefe en el cotejo: solo admin y solo motos recibidas', async () => {
  const r = await registrar('op1', { extra: { vin: 'VALIDARVIN123456', numero_chasis: 'CHVAL001AAA', marca: 'Bajaj' } });
  assert.equal(r.status, 201, r.text);
  const id = r.body.id;
  assert.equal((await api('op1').post('/api/motos/validar').send({ ids: [id] })).status, 403);
  const v = await api('admin').post('/api/motos/validar').send({ ids: [id] });
  assert.equal(v.status, 200, v.text);
  assert.equal(v.body.validadas, 1);
  assert.equal((await api('op1').get(`/api/motos/${id}`)).body.estado, 'VALIDADAS');
  // Ya validada no se vuelve a contar; una PENDIENTE no se puede validar sin retomar.
  assert.equal((await api('admin').post('/api/motos/validar').send({ ids: [id] })).body.validadas, 0);
  const pend = await registrar('op1', { chasis: borrosa, extra: { vin: 'PENDIENTEVIN1234', numero_chasis: 'CHPEND001AA', marca: 'Bajaj' } });
  assert.equal(pend.status, 201, pend.text);
  assert.equal((await api('admin').post('/api/motos/validar').send({ ids: [pend.body.id] })).body.validadas, 0);
});

test('expediente descargable cuando la moto está validada', async () => {
  // Sin la verificación del jefe no hay expediente.
  assert.equal((await api('op1').get(`/api/motos/${moto}/expediente.pdf`)).status, 409);
  const v = await api('admin').post('/api/motos/validar').send({ ids: [moto] });
  assert.equal(v.body.validadas, 1);
  const pdf = await api('op1').get(`/api/motos/${moto}/expediente.pdf`);
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers['content-type'], 'application/pdf');
});

test('el flujo no tiene trámite de tránsito: no existe el cambio de estado manual', async () => {
  assert.equal((await api('op1').post(`/api/motos/${moto}/estado`).send({ estado: 'ENVIADAS_TRANSITO' })).status, 404);
  assert.equal((await api('admin').post(`/api/motos/${moto}/estado`).send({ estado: 'MATRICULADA' })).status, 404);
});

test('las capturas nunca se bloquean: la retoma de una moto validada se acepta', async () => {
  // Moto sacrificable: la retoma aprobada le actualiza el número y no debe afectar a las demás pruebas.
  const r = await registrar('op1', { extra: { vin: 'RETOMAVIN12345678', numero_chasis: 'CHRET001XYZ' } });
  assert.equal(r.status, 201, r.text);
  const validada = (await api('op1').get(`/api/motos/${r.body.id}`)).body;
  assert.equal(validada.estado, 'RECIBIDA');
  const re = await api('op1').post(`/api/motos/${r.body.id}/improntas`).field('tipo', 'CHASIS').field('captura_id', randomUUID()).attach('foto', nitida, 'a.jpg');
  assert.equal(re.status, 201);
});

test('el listado dice quién registró cada moto y cuándo', async () => {
  const lista = (await api('admin').get('/api/motos')).body;
  assert.ok(lista.length > 0);
  for (const m of lista) {
    assert.ok(m.operario_nombre, 'falta operario_nombre');
    assert.ok(m.creado_en, 'falta creado_en');
  }
});

test('edición de datos: el dueño edita su moto, otro operario no la alcanza', async () => {
  const r = await registrar('op1', { extra: { vin: 'EDITVIN1234567890', numero_chasis: 'CHEDIT001AA', factura_numero: 'F-ED' } });
  assert.equal(r.status, 201, r.text);
  const id = r.body.id;
  // El dueño completa datos después de creada.
  const ed = await api('op1').patch(`/api/motos/${id}`).send({ modelo: 'Gixxer 250', color: 'Negro', placa: 'xyz99', manifiesto_numero: 'M-1' });
  assert.equal(ed.status, 204, ed.text);
  const m = (await api('op1').get(`/api/motos/${id}`)).body;
  assert.equal(m.modelo, 'Gixxer 250');
  assert.equal(m.placa, 'XYZ99'); // la placa queda en mayúsculas
  assert.equal(m.manifiesto_numero, 'M-1');
  assert.ok(m.historial.some((h: { accion: string }) => h.accion === 'DATOS_EDITADOS'));
  // Texto vacío borra el dato; el VIN no se puede vaciar.
  assert.equal((await api('op1').patch(`/api/motos/${id}`).send({ color: '' })).status, 204);
  assert.equal((await api('op1').get(`/api/motos/${id}`)).body.color, null);
  assert.equal((await api('op1').patch(`/api/motos/${id}`).send({ vin: '' })).status, 400);
  assert.equal((await api('op1').patch(`/api/motos/${id}`).send({ vin: 'TESTVN12345678901' })).status, 409); // repetido
  // Otro operario ni siquiera la ve: no la puede editar.
  assert.equal((await api('op2').patch(`/api/motos/${id}`).send({ modelo: 'Intruso' })).status, 404);
  assert.equal((await api('op1').get(`/api/motos/${id}`)).body.modelo, 'Gixxer 250');
});

test('jefe comercial: ve lo de los asesores de sus marcas, no lo demás; no gestiona usuarios', async () => {
  // Un asesor Hero y su jefe; el operario de siempre (op1) no tiene marcas: es invisible para todos los jefes.
  const hash = await bcrypt.hash(clave, 4);
  const [c] = await q('SELECT id FROM concesionarios LIMIT 1');
  await q("INSERT INTO usuarios (nombre,email,password_hash,rol,marcas,concesionario_id) VALUES ('Asesor Hero','ophero@t.co',$1,'operario',$2,$3)", [hash, ['Hero', 'Fratelli'], c.id]);
  await q("INSERT INTO usuarios (nombre,email,password_hash,rol,marcas,concesionario_id) VALUES ('Jefe Hero','jefehero@t.co',$1,'admin',$2,$3)", [hash, ['Hero'], c.id]);
  tok.ophero = (await request(app).post('/api/auth/login').send({ email: 'ophero@t.co', password: clave })).body.token;
  tok.jefehero = (await request(app).post('/api/auth/login').send({ email: 'jefehero@t.co', password: clave })).body.token;

  // El asesor Hero registra una moto: el jefe la ve en la lista y en el detalle, y la puede editar.
  const r = await registrar('ophero', { extra: { vin: 'HEROVIN1234567890', numero_chasis: 'CHHERO001AA', marca: 'Hero', factura_numero: 'F-H1' } });
  assert.equal(r.status, 201, r.text);
  const listaJefe = (await api('jefehero').get('/api/motos')).body;
  assert.ok(listaJefe.some((m: { id: string }) => m.id === r.body.id), 'el jefe no ve la moto de su asesor');
  assert.ok(!listaJefe.some((m: { vin: string }) => m.vin === 'TESTVN12345678901'), 'el jefe ve motos de operarios sin sus marcas');
  assert.equal((await api('jefehero').get(`/api/motos/${r.body.id}`)).status, 200);
  assert.equal((await api('jefehero').patch(`/api/motos/${r.body.id}`).send({ modelo: 'Xpulse 200' })).status, 204);
  // El jefe exporta: el alcance de la exportación es el mismo de la lista.
  const excelJefe = await api('jefehero').post('/api/motos/exportar.xlsx').send({});
  assert.equal(excelJefe.status, 200);
  // La regla es por marca de la moto, no por asesor: una Fratelli radicada por SU asesor
  // no se le muestra al jefe Hero, aunque Hero y Fratelli las venda el mismo equipo.
  const frat = await registrar('ophero', { extra: { vin: 'FRAVIN12345678901', numero_chasis: 'CHFRA001AAA', marca: 'Fratelli' } });
  assert.equal(frat.status, 201, frat.text);
  assert.equal((await api('jefehero').get(`/api/motos/${frat.body.id}`)).status, 404, 'el jefe Hero no debe alcanzar una Fratelli');
  // Y una Hero radicada por el administrador maestro sí aparece en su territorio.
  const delAdmin = await registrar('admin', { extra: { vin: 'HEROADMIN12345678', numero_chasis: 'CHHEROADM01', marca: 'Hero' } });
  assert.equal(delAdmin.status, 201, delAdmin.text);
  assert.equal((await api('jefehero').get(`/api/motos/${delAdmin.body.id}`)).status, 200, 'el jefe Hero ve cualquier Hero, la haya radicado quien sea');
  // El jefe valida en el cotejo solo las motos de sus marcas: la Hero sí, la Fratelli no.
  const valJefe = await api('jefehero').post('/api/motos/validar').send({ ids: [r.body.id, frat.body.id] });
  assert.equal(valJefe.status, 200, valJefe.text);
  assert.equal(valJefe.body.validadas, 1, 'solo la Hero está en su alcance');
  assert.equal((await api('jefehero').get(`/api/motos/${r.body.id}`)).body.estado, 'VALIDADAS');
  // El listado de usuarios del jefe solo incluye la gente de sus marcas: ni administradores ni asesores ajenos.
  const listaUsuarios = await api('jefehero').get('/api/usuarios');
  assert.equal(listaUsuarios.status, 200);
  const correosJefe = listaUsuarios.body.map((x: { email: string; rol: string }) => `${x.email}:${x.rol}`);
  assert.ok(listaUsuarios.body.some((x: { email: string }) => x.email === 'ophero@t.co'), 'el jefe ve a su asesor Hero');
  assert.ok(!correosJefe.some((x: string) => x.startsWith('op1@')), 'el jefe NO ve asesores sin relacion con sus marcas');
  assert.ok(!listaUsuarios.body.some((x: { rol: string }) => x.rol === 'admin' && x.email !== 'jefehero@t.co'), 'el jefe NO ve otros administradores');
  // El maestro si los ve a todos, y el asesor solo ve clientes.
  const listaMaestro = await api('admin').get('/api/usuarios');
  assert.ok(listaMaestro.body.some((x: { email: string }) => x.email === 'op1@t.co'), 'el maestro ve a todos');
  const listaAsesor = await api('op1').get('/api/usuarios');
  assert.ok(listaAsesor.body.every((x: { rol: string }) => x.rol === 'cliente'), 'el asesor solo recibe clientes');
  // El asesor restringido no registra fuera de sus marcas ni edita hacia otra.
  assert.equal((await registrar('ophero', { extra: { vin: 'HEROVIN1234567891', numero_chasis: 'CHHERO002AA', marca: 'Suzuki' } })).status, 400);
  assert.equal((await api('ophero').patch(`/api/motos/${r.body.id}`).send({ marca: 'Suzuki' })).status, 400);
  assert.equal((await api('ophero').patch(`/api/motos/${r.body.id}`).send({ marca: 'Fratelli' })).status, 204);
  // El jefe crea clientes pero no operarios ni administradores, y no edita usuarios.
  assert.equal((await api('jefehero').post('/api/usuarios').send({ nombre: 'Cliente De Jefe', email: 'cli.jefe@t.co', password: clave, rol: 'cliente' })).status, 201);
  assert.equal((await api('jefehero').post('/api/usuarios').send({ nombre: 'Intruso Op', email: 'intruso.op@t.co', password: clave, rol: 'operario' })).status, 403);
  assert.equal((await api('jefehero').patch(`/api/usuarios/${ids.op1}`).send({ activo: false })).status, 403);
  // El administrador maestro sigue viendo todo.
  const listaAdmin = (await api('admin').get('/api/motos')).body;
  assert.ok(listaAdmin.length > listaJefe.length, 'el maestro debe ver más motos que el jefe');
});

test('cotejo: cruza un Excel de inventario contra lo registrado', async () => {
  const ExcelJS = (await import('exceljs')).default;
  const libro = new ExcelJS.Workbook();
  const hoja = libro.addWorksheet('Inv');
  hoja.addRow(['NO. CHASIS', 'TIPO DE MOTO']);
  hoja.addRow(['CH123456', 'Prueba']);        // exacto, modelo igual: coincide
  hoja.addRow(['CHEDIT001AA', 'ZZZDIFF']);     // exacto pero modelo distinto: no coincide
  hoja.addRow(['ZZNUEVO001X', '']);            // no registrado: falta en el sistema
  hoja.addRow(['CHEDIT001AB', '']);            // un carácter distinto de CHEDIT001AA: parecido
  const buffer = Buffer.from(await libro.xlsx.writeBuffer());
  const r = await api('op1').post('/api/motos/cotejar').attach('archivos', buffer, 'inventario.xlsx');
  assert.equal(r.status, 200, r.text);
  const rep = r.body;
  assert.equal(rep.enArchivo, 4);
  assert.ok(rep.coinciden >= 1, 'el exacto debe contar como coincidencia');
  assert.ok(rep.faltanEnSistema.some((f: { chasis: string }) => f.chasis === 'ZZNUEVO001X'), 'falta el nuevo');
  assert.ok(!rep.faltanEnSistema.some((f: { chasis: string }) => f.chasis === 'CHEDIT001AB'), 'el parecido no es faltante');
  assert.ok(rep.parecidos.some((f: { chasisArchivo: string }) => f.chasisArchivo === 'CHEDIT001AB'), 'avisa el parecido');
  assert.ok(rep.noCoinciden.some((f: { chasis: string }) => f.chasis === 'CHEDIT001AA'), 'avisa el modelo distinto');
  assert.ok(!rep.faltanEnArchivo.some((f: { chasis: string }) => f.chasis === 'CH123456'), 'el registrado no falta en archivo');
  // op2 no registró nada: para él todo lo del sistema ajeno no existe en el cruce
  const r2 = await api('op2').post('/api/motos/cotejar').attach('archivos', buffer, 'inventario.xlsx');
  assert.equal(r2.body.enSistema, 0);
  assert.equal((await api('cli1').post('/api/motos/cotejar').attach('archivos', buffer, 'inventario.xlsx')).status, 403);
});

test('operario no puede crear administradores', async () => {
  const r = await api('op1').post('/api/usuarios').send({ nombre: 'Intruso', email: 'x@t.co', password: clave, rol: 'admin' });
  assert.equal(r.status, 403);
});

test('registro mínimo: solo foto y número de chasis; el VIN se copia del chasis', async () => {
  const r = await api('op1').post('/api/motos')
    .field('numero_chasis', 'CHMIN001XYZ').field('captura_chasis', randomUUID())
    .field('vin', '').field('marca', '').field('modelo', '').field('color', '').field('factura_numero', '')
    .attach('foto_chasis', nitida, 'c.jpg');
  assert.equal(r.status, 201, r.text);
  const m = (await api('op1').get(`/api/motos/${r.body.id}`)).body;
  assert.equal(m.vin, 'CHMIN001XYZ'); // sin VIN digitado: se copia el chasis
  assert.equal(m.marca, null);
  assert.equal(m.factura_numero, null);
  assert.equal(m.estado, 'RECIBIDA');
  // sin la validación del jefe no hay expediente; con ella se genera igual con los campos vacíos
  assert.equal((await api('op1').get(`/api/motos/${r.body.id}/expediente.pdf`)).status, 409);
  await api('admin').post('/api/motos/validar').send({ ids: [r.body.id] });
  assert.equal((await api('op1').get(`/api/motos/${r.body.id}/expediente.pdf`)).status, 200);
  // y repetir ese chasis choca por el VIN derivado
  const repetido = await api('op1').post('/api/motos')
    .field('numero_chasis', 'CHMIN001XYZ').field('captura_chasis', randomUUID())
    .attach('foto_chasis', nitida, 'c.jpg');
  assert.equal(repetido.status, 409);
});

test('marcas por asesor: solo registra las asignadas; el login acepta usuario sin correo', async () => {
  // el admin crea un operario limitado a Hero y Fratelli
  // en producción los asesores quedan como usuario.<marca>@sumoto.com.co: con el usuario a secas basta para entrar
  const creado = await api('admin').post('/api/usuarios').send({ nombre: 'Asesor Hero', email: 'usuario.hero@sumoto.com.co', password: 'clave-temporal-1', rol: 'operario', marcas: ['Hero', 'Fratelli'] });
  assert.equal(creado.status, 201, creado.text);
  assert.deepEqual(creado.body.marcas, ['Hero', 'Fratelli']);
  const login = await request(app).post('/api/auth/login').send({ email: 'usuario.hero', password: 'clave-temporal-1' });
  assert.equal(login.status, 200, login.text);
  assert.deepEqual(login.body.usuario.marcas, ['Hero', 'Fratelli']);
  const loginCompleto = await request(app).post('/api/auth/login').send({ email: 'usuario.hero@sumoto.com.co', password: 'clave-temporal-1' });
  assert.equal(loginCompleto.status, 200);
  tok.hero = login.body.token;

  // registra Hero sin problema; Suzuki se rechaza con el listado de sus marcas; sin marca también puede
  const conHero = await registrar('hero', { motor: null, extra: { vin: 'TESTVNH12345678901', marca: 'Hero', numero_motor: '', captura_motor: '' } });
  assert.equal(conHero.status, 201, conHero.text);
  const m1 = (await api('hero').get(`/api/motos/${conHero.body.id}`)).body;
  assert.equal(m1.marca, 'Hero');
  const conSuzuki = await registrar('hero', { motor: null, extra: { vin: 'TESTVNH12345678902', marca: 'Suzuki', numero_motor: '', captura_motor: '' } });
  assert.equal(conSuzuki.status, 400);
  assert.match(conSuzuki.body.error, /Hero, Fratelli/);
  const sinMarca = await registrar('hero', { motor: null, extra: { vin: 'TESTVNH12345678903', marca: '', numero_motor: '', captura_motor: '' } });
  assert.equal(sinMarca.status, 201, sinMarca.text);

  // el admin le cambia las marcas y ahora sí puede Suzuki
  const patch = await api('admin').patch(`/api/usuarios/${creado.body.id}`).send({ marcas: ['Suzuki'] });
  assert.equal(patch.status, 200, patch.text);
  const conSuzuki2 = await registrar('hero', { motor: null, extra: { vin: 'TESTVNH12345678904', marca: 'Suzuki', numero_motor: '', captura_motor: '' } });
  assert.equal(conSuzuki2.status, 201, conSuzuki2.text);
  // el admin no tiene restricción de marca
  const adminCualquiera = await registrar('admin', { motor: null, extra: { vin: 'TESTVNH12345678905', marca: 'Marca Inventada', numero_motor: '', captura_motor: '' } });
  assert.equal(adminCualquiera.status, 201, adminCualquiera.text);
});

test('exportar inventario a Excel: contenido, selección de motos y permisos', async () => {
  // supertest no entrega binarios en body por defecto: se acumulan los trozos a mano
  const excel = (quien: string, ids?: string[]) => api(quien).post('/api/motos/exportar.xlsx').send({ ids }).buffer(true)
    .parse((res, cb) => { const c: Buffer[] = []; res.on('data', (x: Buffer) => c.push(x)); res.on('end', () => cb(null, Buffer.concat(c))); });
  const leer = async (r: { body: Buffer }) => {
    const libro = new ((await import('exceljs')).default.Workbook)();
    await libro.xlsx.load(r.body);
    return libro.getWorksheet('Inventario')!;
  };
  const r = await excel('op1');
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /spreadsheetml/);
  assert.match(r.headers['content-disposition'], /inventario-motos-.*\.xlsx/);
  const hoja = await leer(r);
  // el formato del libro físico: título, fecha de elaboración y encabezados en la fila 3
  assert.match(String(hoja.getCell('A1').value), /SUMOTO/);
  assert.equal(hoja.getRow(3).getCell(1).value, 'NO. CHASIS');
  assert.equal(hoja.getRow(3).getCell(2).value, 'TIPO DE MOTO');
  assert.equal(hoja.getRow(3).getCell(3).value, 'VERIFICACIÓN MOTO FÍSICA');
  assert.equal(hoja.getRow(3).getCell(12).value, 'MANIFIESTO');
  assert.equal(hoja.getRow(3).getCell(13).value, 'FECHA DE REGISTRO');
  assert.equal(hoja.getRow(3).getCell(14).value, 'REGISTRADA POR');
  const filas = hoja.rowCount - 3; // fila 1-2 encabezado del documento, fila 3 cabeceras
  assert.ok(filas >= 4, `op1 debía ver sus motos, hay ${filas}`); // las registradas en las pruebas anteriores
  // los chasis registrados aparecen en la primera columna y la factura en la quinta
  const chasis = hoja.getColumn(1).values?.slice(3) as unknown[];
  assert.ok(chasis.includes('CH123456') && chasis.includes('CHMIN001XYZ'), `faltan chasis: ${chasis}`);

  // Exportación de las elegidas: solo sale la moto pedida
  const una = await leer(await excel('op1', [moto]));
  assert.equal(una.rowCount, 4, 'con una moto elegida debe salir una sola fila de datos');
  assert.equal(una.getRow(4).getCell(1).value, 'CH123456');
  // Ids inexistentes o ajenos no cuelan información: op2 no ve la moto de op1 aunque pida su id
  assert.equal((await leer(await excel('op1', [randomUUID()]))).rowCount, 3);
  assert.equal((await leer(await excel('op2', [moto]))).rowCount, 3);
  // op2 sin motos propias exporta solo el encabezado; el cliente no exporta
  assert.equal((await leer(await excel('op2'))).rowCount, 3);
  assert.equal((await api('cli1').post('/api/motos/exportar.xlsx').send({})).status, 403);
});

test('normalizarVin: solo el chasis de 17 caracteres cambia I/O/Q por 1/0', async () => {
  const { normalizarVin } = await import('../src/services/vision.js');
  // 17 caracteres (largo VIN): I->1, O/Q->0
  assert.equal(normalizarVin('CHASIS', 'LC6TDKMBXVOI08716'), 'LC6TDKMBXV0108716');
  // sin largo VIN no se toca
  assert.equal(normalizarVin('CHASIS', 'CORTOIOQ'), 'CORTOIOQ');
  // el motor nunca se toca: puede llevar esas letras legítimamente
  assert.equal(normalizarVin('MOTOR', 'M712ABC456789OI'), 'M712ABC456789OI');
});

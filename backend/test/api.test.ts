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
// El chasis por defecto es único por llamada: el primero conserva 'CH123456' (lo usan otras pruebas).
let serieChasis = 0;
const chasisUnico = () => (++serieChasis === 1 ? 'CH123456' : `CH${String(serieChasis).padStart(6, '0')}X`);
let serieMotor = 0;
const motorUnico = () => `MT${String(++serieMotor).padStart(8, '0')}`;
const registrar = (quien: string, opt: { chasis?: Buffer | null; motor?: Buffer | null; extra?: Record<string, string> } = {}) => {
  let r = api(quien).post('/api/motos');
  const campos: Record<string, string> = {
    vin: 'TESTVN12345678901', numero_chasis: chasisUnico(), numero_motor: motorUnico(),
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
  // basta una evidencia buena de chasis o de motor: aprobada queda RECIBIDA (espera al jefe);
  // si toda la evidencia salió rechazada o con discrepancia queda PENDIENTE hasta la retoma
  assert.equal(estadoSegunImprontas([]), 'RECIBIDA');
  assert.equal(estadoSegunImprontas([ok('CHASIS')]), 'RECIBIDA');
  assert.equal(estadoSegunImprontas([ok('CHASIS'), ok('MOTOR')]), 'RECIBIDA');
  assert.equal(estadoSegunImprontas([{ ...ok('CHASIS'), calidad: 'RECHAZADA' as const }]), 'PENDIENTE');
  assert.equal(estadoSegunImprontas([{ ...ok('CHASIS'), discrepancia: true }]), 'PENDIENTE');
  assert.equal(estadoSegunImprontas([ok('MOTOR')]), 'RECIBIDA'); // la carenada con el motor bien tomado entra al inventario
  // el motor rescata: un chasis malo no deja pendiente a una moto con el motor bien tomado
  assert.equal(estadoSegunImprontas([{ ...ok('CHASIS'), calidad: 'RECHAZADA' as const }, ok('MOTOR')]), 'RECIBIDA');
  assert.equal(estadoSegunImprontas([{ ...ok('CHASIS'), discrepancia: true }, ok('MOTOR')]), 'RECIBIDA');
  // pero si el motor también salió malo no hay rescate: pendiente hasta repetir la captura
  assert.equal(estadoSegunImprontas([{ ...ok('CHASIS'), calidad: 'RECHAZADA' as const }, { ...ok('MOTOR'), calidad: 'RECHAZADA' as const }]), 'PENDIENTE');
  assert.equal(estadoSegunImprontas([{ ...ok('MOTOR'), calidad: 'RECHAZADA' as const }]), 'PENDIENTE');
  assert.equal(estadoSegunImprontas([{ ...ok('CHASIS'), calidad: 'RECHAZADA' as const }, { ...ok('MOTOR'), discrepancia: true }]), 'PENDIENTE');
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

test('el registro exige la evidencia fotográfica y el número confirmado de cada foto; rechaza VIN repetido', async () => {
  // Sin ninguna foto no hay registro, aunque vengan los números digitados: la evidencia manda.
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
  // Sin motor tomado: si lo hubiera (y saliera bueno) la regla del rescate la recibiría —
  // esta prueba es del caso en que la única evidencia es la foto mala del chasis.
  const r = await registrar('op1', { chasis: borrosa, motor: null, extra: { vin: 'TESTVN12345678904', factura_numero: 'F-4' } });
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
  const pend = await registrar('op1', { chasis: borrosa, motor: null, extra: { vin: 'PENDIENTEVIN1234', numero_chasis: 'CHPEND001AA', marca: 'Bajaj' } });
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

test('el listado trae el nombre corto del asesor para las filas de Motos', async () => {
  // El corto lo llena el seed sabiendo el corte exacto de cada persona (nombres + primer apellido);
  // el completo sigue intacto en la misma fila para los demás usos, y quien no tenga corto queda en null.
  const hash = await bcrypt.hash(clave, 4);
  const [c] = await q('SELECT id FROM concesionarios LIMIT 1');
  await q("INSERT INTO usuarios (nombre,nombre_corto,email,password_hash,rol,marcas,concesionario_id) VALUES ('Zamora Isabel Testero Murillo','Zamora Isabel Testero','opcorto@t.co',$1,'operario','{}',$2)", [hash, c.id]);
  tok.opcorto = (await request(app).post('/api/auth/login').send({ email: 'opcorto@t.co', password: clave })).body.token;
  const r = await registrar('opcorto', { extra: { vin: 'CORTOVIN12345678', numero_chasis: 'CHCORTO0001', marca: 'Bajaj' } });
  assert.equal(r.status, 201, r.text);
  const fila = (await api('opcorto').get('/api/motos')).body.find((m: { id: string }) => m.id === r.body.id);
  assert.equal(fila.operario_nombre_corto, 'Zamora Isabel Testero', 'el corto viene en la fila');
  assert.equal(fila.operario_nombre, 'Zamora Isabel Testero Murillo', 'el completo sigue intacto');
  // El operario sin corto definido lo trae en null: la interfaz cae al completo.
  const listaAdmin = (await api('admin').get('/api/motos')).body;
  const sinCorto = listaAdmin.find((m: { operario_nombre: string }) => m.operario_nombre === 'op1');
  assert.ok(!sinCorto?.operario_nombre_corto, 'sin corto definido llega null/vacío');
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

test('jefe comercial: ve las motos y asesores de sus marcas, no lo demás; no gestiona usuarios', async () => {
  // Un asesor Hero y su jefe; el operario de siempre (op1) no tiene marcas: es invisible para todos los jefes.
  const hash = await bcrypt.hash(clave, 4);
  const [c] = await q('SELECT id FROM concesionarios LIMIT 1');
  await q("INSERT INTO usuarios (nombre,email,password_hash,rol,marcas,concesionario_id) VALUES ('Asesor Hero','ophero@t.co',$1,'operario',$2,$3)", [hash, ['Hero', 'Fratelli'], c.id]);
  await q("INSERT INTO usuarios (nombre,email,password_hash,rol,marcas,concesionario_id) VALUES ('Jefe Hero','jefehero@t.co',$1,'jefe',$2,$3)", [hash, ['Hero'], c.id]);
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
  // El territorio es de la marca sin importar quién la digite: una Hero radicada por el maestro
  // también entra — si no, esa moto quedaría sin jefe que la verifique ni la cruce.
  const delAdmin = await registrar('admin', { extra: { vin: 'HEROADMIN12345678', numero_chasis: 'CHHEROADM01', marca: 'Hero' } });
  assert.equal(delAdmin.status, 201, delAdmin.text);
  assert.equal((await api('jefehero').get(`/api/motos/${delAdmin.body.id}`)).status, 200, 'el territorio Hero incluye las Hero radicadas por el maestro');
  // El jefe valida en el cotejo solo las motos de sus marcas: la Hero sí, la Fratelli no.
  const valJefe = await api('jefehero').post('/api/motos/validar').send({ ids: [r.body.id, frat.body.id] });
  assert.equal(valJefe.status, 200, valJefe.text);
  assert.equal(valJefe.body.validadas, 1, 'solo la Hero está en su alcance');
  assert.equal((await api('jefehero').get(`/api/motos/${r.body.id}`)).body.estado, 'VALIDADAS');
  // El jefe también registra, pero solo de sus marcas: Hero sí, Suzuki no.
  assert.equal((await registrar('jefehero', { motor: null, extra: { vin: 'JEFEVIN123456789', numero_chasis: 'CHJEFE001AA', marca: 'Hero', numero_motor: '', captura_motor: '' } })).status, 201);
  assert.equal((await registrar('jefehero', { motor: null, extra: { vin: 'JEFEVIN12345678X', numero_chasis: 'CHJEFE002AA', marca: 'Suzuki', numero_motor: '', captura_motor: '' } })).status, 400);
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
  // El jefe no crea a nadie ni edita usuarios: el personal es solo de los administradores.
  assert.equal((await api('jefehero').post('/api/usuarios').send({ nombre: 'Cliente De Jefe', email: 'cli.jefe@t.co', password: clave, rol: 'operario' })).status, 403);
  assert.equal((await api('jefehero').post('/api/usuarios').send({ nombre: 'Intruso Op', email: 'intruso.op@t.co', password: clave, rol: 'operario' })).status, 403);
  assert.equal((await api('jefehero').patch(`/api/usuarios/${ids.op1}`).send({ activo: false })).status, 403);
  // El administrador maestro sigue viendo todo.
  const listaAdmin = (await api('admin').get('/api/motos')).body;
  assert.ok(listaAdmin.length > listaJefe.length, 'el maestro debe ver más motos que el jefe');
});

test('jefatura implícita por marca: Suzuki Cali y Suzuki son territorios separados sin asignación alguna', async () => {
  // El caso real: Diana (Cali) y Katherine comparten la marca física Suzuki, pero sus equipos se
  // clasifican distinto en la propia marca: 'Suzuki Cali' el de Cali, 'Suzuki' el resto. No hay
  // asignaciones manuales: agregarle la marca a un asesor lo pone automáticamente en su territorio.
  const hash = await bcrypt.hash(clave, 4);
  const [c] = await q('SELECT id FROM concesionarios LIMIT 1');
  for (const [k, nombre, rol, marcas] of [
    ['jcali', 'Jefe Cali', 'jefe', ['Suzuki Cali']],
    ['jotra', 'Jefe Suzuki', 'jefe', ['Suzuki']],
    ['opcali', 'Asesor Cali', 'operario', ['Suzuki Cali']],
    ['opotra', 'Asesor Suzuki', 'operario', ['Suzuki']],
  ] as [string, string, string, string[]][]) {
    await q('INSERT INTO usuarios (nombre,email,password_hash,rol,marcas,concesionario_id) VALUES ($1,$2,$3,$4,$5,$6)', [nombre, `${k}@t.co`, hash, rol, marcas, c.id]);
  }
  for (const k of ['jcali', 'jotra', 'opcali', 'opotra']) {
    tok[k] = (await request(app).post('/api/auth/login').send({ email: `${k}@t.co`, password: clave })).body.token;
  }

  // Cada asesor registra una moto con la clasificación de su equipo.
  const mCali = await registrar('opcali', { extra: { vin: 'SUZCALI123456789', numero_chasis: 'CHCALI00001', marca: 'Suzuki Cali' } });
  const mOtra = await registrar('opotra', { extra: { vin: 'SUZOTRA123456789', numero_chasis: 'CHOTRA00001', marca: 'Suzuki' } });
  assert.equal(mCali.status, 201, mCali.text);
  assert.equal(mOtra.status, 201, mOtra.text);

  // Usuarios: el jefe de Cali solo ve a su asesora; ni la del otro equipo, ni la otra jefe.
  const usuariosCali = (await api('jcali').get('/api/usuarios')).body;
  const correosCali = usuariosCali.map((x: { email: string }) => x.email);
  assert.ok(correosCali.includes('opcali@t.co'), 've a su asesora');
  assert.ok(!correosCali.includes('opotra@t.co'), 'no ve la asesora del otro equipo');
  assert.ok(!correosCali.includes('jotra@t.co'), 'no ve a la otra jefe comercial');
  assert.ok(!usuariosCali.some((x: { rol: string }) => x.rol === 'admin'), 'ningún admin aparece en su lista');

  // Motos: solo las de su territorio; las del otro no las alcanza ni por id directo.
  const motosCali = (await api('jcali').get('/api/motos')).body;
  assert.ok(motosCali.some((m: { id: string }) => m.id === mCali.body.id), 've la moto de su equipo');
  assert.ok(!motosCali.some((m: { id: string }) => m.id === mOtra.body.id), 'no ve la moto del otro equipo');
  assert.equal((await api('jcali').get(`/api/motos/${mOtra.body.id}`)).status, 404);

  // Espejo: el jefe Suzuki tampoco ve lo de Cali — 'Suzuki' y 'Suzuki Cali' no se cruzan.
  const usuariosOtra = (await api('jotra').get('/api/usuarios')).body;
  const correosOtra = usuariosOtra.map((x: { email: string }) => x.email);
  assert.ok(correosOtra.includes('opotra@t.co'), 'el jefe Suzuki ve a su asesora');
  assert.ok(!correosOtra.includes('opcali@t.co'), 'el jefe Suzuki no ve la asesora de Cali');
  assert.ok(!correosOtra.includes('jcali@t.co'), 'el jefe Suzuki no ve al jefe de Cali');
  assert.equal((await api('jotra').get(`/api/motos/${mCali.body.id}`)).status, 404);

  // La moto que registra el propio jefe entra a su territorio porque lleva su clasificación.
  const propia = await registrar('jcali', { motor: null, extra: { vin: 'SUZJEFE123456789', numero_chasis: 'CHJCALI0001', marca: 'Suzuki Cali', numero_motor: '', captura_motor: '' } });
  assert.equal(propia.status, 201, propia.text);
  assert.ok((await api('jcali').get('/api/motos')).body.some((m: { id: string }) => m.id === propia.body.id), 'el jefe ve la moto que él mismo registró');

  // La prueba de fuego de la jefatura implícita: un asesor NUEVO con 'Suzuki Cali', sin asignación
  // alguna, entra automáticamente al territorio del jefe de Cali — y no al del otro.
  await q('INSERT INTO usuarios (nombre,email,password_hash,rol,marcas,concesionario_id) VALUES ($1,$2,$3,$4,$5,$6)', ['Asesor Nuevo Cali', 'opnuevocali@t.co', hash, 'operario', ['Suzuki Cali'], c.id]);
  const correosCali2 = (await api('jcali').get('/api/usuarios')).body.map((x: { email: string }) => x.email);
  assert.ok(correosCali2.includes('opnuevocali@t.co'), 'el asesor nuevo entra solo al equipo de Cali por su marca');
  const correosSuz2 = (await api('jotra').get('/api/usuarios')).body.map((x: { email: string }) => x.email);
  assert.ok(!correosSuz2.includes('opnuevocali@t.co'), 'y no aparece para el otro jefe Suzuki');

  // El asesor restringido solo registra su clasificación: 'Suzuki' sola no le está permitida.
  assert.equal((await registrar('opcali', { extra: { vin: 'CALINO1234567890', numero_chasis: 'CHCALINO001', marca: 'Suzuki' } })).status, 400);
});

test('jefe comercial: ve los operarios de sus marcas pero nunca otros administradores', async () => {
  const hash = await bcrypt.hash(clave, 4);
  const [c] = await q('SELECT id FROM concesionarios LIMIT 1');
  await q("INSERT INTO usuarios (nombre,email,password_hash,rol,marcas,concesionario_id) VALUES ('Jefe Bajaj','jbajaj@t.co',$1,'jefe',$2,$3)", [hash, ['Bajaj'], c.id]);
  await q("INSERT INTO usuarios (nombre,email,password_hash,rol,marcas,concesionario_id) VALUES ('Jefe Bajaj Dos','jbajaj2@t.co',$1,'jefe',$2,$3)", [hash, ['Bajaj'], c.id]);
  await q("INSERT INTO usuarios (nombre,email,password_hash,rol,marcas,concesionario_id) VALUES ('Asesor Bajaj','opbajaj@t.co',$1,'operario',$2,$3)", [hash, ['Bajaj'], c.id]);
  tok.jbajaj = (await request(app).post('/api/auth/login').send({ email: 'jbajaj@t.co', password: clave })).body.token;
  const lista = (await api('jbajaj').get('/api/usuarios')).body;
  const correos = lista.map((x: { email: string }) => x.email);
  assert.ok(correos.includes('opbajaj@t.co'), 've al operario de su marca aunque no tenga asignación');
  assert.ok(!correos.includes('jbajaj2@t.co'), 'no ve al otro jefe de la misma marca');
  assert.ok(!lista.some((x: { rol: string }) => x.rol === 'admin'), 'ningún administrador aparece en la lista por marcas');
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

test('cotejo por marca: el inventario de una marca no acusa a las demás como faltantes', async () => {
  // El jefe multimarca (Hero y Fratelli, o el centro Auteco) cruza un patio a la vez:
  // sin el filtro, todas las motos de las otras marcas saldrían como "faltan en el archivo".
  const ExcelJS = (await import('exceljs')).default;
  const hero = await registrar('op1', { extra: { vin: 'HEROCRUCE1234567', numero_chasis: 'CHHEROCRUCE1', marca: 'Hero' } });
  assert.equal(hero.status, 201, hero.text);
  const suzukiFuera = await registrar('op1', { extra: { vin: 'SUZCRUCE123456789', numero_chasis: 'CHSUZCRUCE01', marca: 'Suzuki' } });
  assert.equal(suzukiFuera.status, 201, suzukiFuera.text);
  const libro = new ExcelJS.Workbook();
  const hoja = libro.addWorksheet('Inv');
  hoja.addRow(['NO. CHASIS']);
  hoja.addRow(['CH123456']); // una Suzuki registrada: el Excel es del patio Suzuki
  const buffer = Buffer.from(await libro.xlsx.writeBuffer());

  // Sin marca: la Hero registrada sale como faltante en el archivo — el ruido que hay que evitar.
  const sinMarca = await api('op1').post('/api/motos/cotejar').attach('archivos', buffer, 'inventario.xlsx');
  assert.equal(sinMarca.status, 200, sinMarca.text);
  assert.ok(sinMarca.body.faltanEnArchivo.some((f: { chasis: string }) => f.chasis === 'CHHEROCRUCE1'), 'sin filtro la Hero acusa como faltante');

  // Con marca Suzuki: la Hero ya no aparece y las Suzuki registradas siguen en el cruce.
  const conMarca = await api('op1').post('/api/motos/cotejar').field('marca', 'Suzuki').attach('archivos', buffer, 'inventario.xlsx');
  assert.equal(conMarca.status, 200, conMarca.text);
  assert.ok(!conMarca.body.faltanEnArchivo.some((f: { chasis: string }) => f.chasis === 'CHHEROCRUCE1'), 'la Hero no debe salir en un cruce Suzuki');
  assert.ok(conMarca.body.faltanEnArchivo.some((f: { chasis: string }) => f.chasis === 'CHSUZCRUCE01'), 'las Suzuki sí siguen en el cruce');
  assert.ok(conMarca.body.enSistema < sinMarca.body.enSistema, 'el universo del cruce se achica a la marca');

  // La marca es solo un filtro adicional: no amplía el alcance del operario ni admite ruido inválido.
  const soloHero = await api('op1').post('/api/motos/cotejar').field('marca', 'hero').attach('archivos', buffer, 'inventario.xlsx');
  assert.equal(soloHero.status, 200, soloHero.text);
  assert.equal(soloHero.body.enSistema, 1, 'sin importar mayúsculas, el cruce Hero solo ve la Hero');
});

test('submarcas de Auteco: la marca madre cubre TVS, Zontes, Ceronte, Victory y Kymco', async () => {
  // El centro Auteco es un solo inventario aunque cada moto se anote con su submarca:
  // quien tiene asignada Auteco registra, ve y cruza las submarcas como si fueran la misma marca.
  const hash = await bcrypt.hash(clave, 4);
  const [c] = await q('SELECT id FROM concesionarios LIMIT 1');
  await q("INSERT INTO usuarios (nombre,email,password_hash,rol,marcas,concesionario_id) VALUES ('Asesor Auteco','opauteco@t.co',$1,'operario',$2,$3)", [hash, ['Auteco'], c.id]);
  await q("INSERT INTO usuarios (nombre,email,password_hash,rol,marcas,concesionario_id) VALUES ('Jefe Auteco','jefeauteco@t.co',$1,'admin',$2,$3)", [hash, ['Auteco'], c.id]);
  tok.opauteco = (await request(app).post('/api/auth/login').send({ email: 'opauteco@t.co', password: clave })).body.token;
  tok.jefeauteco = (await request(app).post('/api/auth/login').send({ email: 'jefeauteco@t.co', password: clave })).body.token;

  // El asesor anota la submarca real de la moto: TVS y Victory entran por su Auteco; una Suzuki no.
  const tvs = await registrar('opauteco', { extra: { vin: 'TVSVIN1234567890', numero_chasis: 'CHTVS0000001', marca: 'TVS' } });
  assert.equal(tvs.status, 201, tvs.text);
  const victory = await registrar('opauteco', { extra: { vin: 'VICVIN1234567890', numero_chasis: 'CHVIC0000001', marca: 'Victory' } });
  assert.equal(victory.status, 201, victory.text);
  assert.equal((await registrar('opauteco', { extra: { vin: 'SUZNO12345678901', numero_chasis: 'CHSUZNO00001', marca: 'Suzuki' } })).status, 400);
  // Al editar la ficha rige lo mismo: otra submarca sí, una marca ajena no.
  assert.equal((await api('opauteco').patch(`/api/motos/${tvs.body.id}`).send({ marca: 'Zontes' })).status, 204);
  assert.equal((await api('opauteco').patch(`/api/motos/${tvs.body.id}`).send({ marca: 'Suzuki' })).status, 400);
  assert.equal((await api('opauteco').patch(`/api/motos/${tvs.body.id}`).send({ marca: 'TVS' })).status, 204);

  // El jefe del centro las ve aunque ninguna diga literalmente "Auteco".
  const delJefe = (await api('jefeauteco').get('/api/motos')).body;
  assert.ok(delJefe.some((m: { id: string }) => m.id === tvs.body.id), 'el jefe Auteco ve la moto anotada como TVS');
  assert.ok(delJefe.some((m: { id: string }) => m.id === victory.body.id), 'el jefe Auteco ve la moto anotada como Victory');
  assert.equal((await api('jefeauteco').get(`/api/motos/${tvs.body.id}`)).status, 200);

  // El cruce de un inventario "Auteco" abarca las motos anotadas con cualquiera de las submarcas.
  const ExcelJS = (await import('exceljs')).default;
  const libro = new ExcelJS.Workbook();
  libro.addWorksheet('Inv').addRow(['NO. CHASIS']);
  const buffer = Buffer.from(await libro.xlsx.writeBuffer());
  const cruceAuteco = await api('jefeauteco').post('/api/motos/cotejar').field('marca', 'Auteco').attach('archivos', buffer, 'inventario.xlsx');
  assert.equal(cruceAuteco.status, 200, cruceAuteco.text);
  assert.ok(cruceAuteco.body.faltanEnArchivo.some((f: { chasis: string }) => f.chasis === 'CHTVS0000001'), 'la TVS entra en el cruce del patio Auteco');
  assert.ok(cruceAuteco.body.faltanEnArchivo.some((f: { chasis: string }) => f.chasis === 'CHVIC0000001'), 'la Victory entra en el cruce del patio Auteco');
  // La expansión es de un solo sentido: un cruce de solo TVS no jala las demás submarcas.
  const cruceTvs = await api('jefeauteco').post('/api/motos/cotejar').field('marca', 'TVS').attach('archivos', buffer, 'inventario.xlsx');
  assert.ok(cruceTvs.body.faltanEnArchivo.some((f: { chasis: string }) => f.chasis === 'CHTVS0000001'), 'el cruce TVS sí ve la TVS');
  assert.ok(!cruceTvs.body.faltanEnArchivo.some((f: { chasis: string }) => f.chasis === 'CHVIC0000001'), 'el cruce TVS no jala la Victory');
});

test('cotejo: la verificación física manda — sin verificar y sin anexo es lo urgente; validada sin anexo es observación leve', async () => {
  // La evidencia principal es la del programa y dentro de ella la verificación física:
  // una moto validada por el jefe en la aplicación está confirmada en el patio, así que si
  // el anexo no la trae el problema es del papel. En cambio una que nadie verificó y el anexo
  // tampoco respalda es la de máxima prioridad: hay que salir a buscarla.
  const ExcelJS = (await import('exceljs')).default;
  const sinVerificar = await registrar('op1', { extra: { vin: 'PRIONV1234567801', numero_chasis: 'CHPRIOINV001' } });
  assert.equal(sinVerificar.status, 201, sinVerificar.text);
  const validadaFuera = await registrar('op1', { extra: { vin: 'PRIOVAL1234567802', numero_chasis: 'CHPRIOVAL002' } });
  assert.equal(validadaFuera.status, 201, validadaFuera.text);
  const validadaDentro = await registrar('op1', { extra: { vin: 'PRIOAMB1234567803', numero_chasis: 'CHPRIOAMB003' } });
  assert.equal(validadaDentro.status, 201, validadaDentro.text);
  const v = await api('admin').post('/api/motos/validar').send({ ids: [validadaFuera.body.id, validadaDentro.body.id] });
  assert.equal(v.body.validadas, 2, v.text);

  // El anexo solo trae una de las validadas.
  const libro = new ExcelJS.Workbook();
  const hoja = libro.addWorksheet('Inv');
  hoja.addRow(['NO. CHASIS']);
  hoja.addRow(['CHPRIOAMB003']);
  const buffer = Buffer.from(await libro.xlsx.writeBuffer());
  const r = await api('op1').post('/api/motos/cotejar').attach('archivos', buffer, 'inventario.xlsx');
  assert.equal(r.status, 200, r.text);
  const rep = r.body;

  // Sin verificar y sin anexo: máxima prioridad — sale en las urgentes.
  assert.ok(rep.faltanEnArchivo.some((f: { chasis: string }) => f.chasis === 'CHPRIOINV001'), 'la que nadie verificó y no está en el anexo es la urgente');
  // Validada en la aplicación pero ausente del anexo: observación leve, NO urgente.
  assert.ok(!rep.faltanEnArchivo.some((f: { chasis: string }) => f.chasis === 'CHPRIOVAL002'), 'la validada no sale entre las urgentes');
  assert.ok(rep.verificadasSinAnexo.some((f: { chasis: string }) => f.chasis === 'CHPRIOVAL002'), 'la validada sin anexo sale como observación leve');
  // Validada y presente en el anexo: no se reporta en ninguna lista de diferencias.
  assert.ok(!rep.faltanEnArchivo.some((f: { chasis: string }) => f.chasis === 'CHPRIOAMB003'), 'la validada presente en el anexo no es faltante');
  assert.ok(!rep.verificadasSinAnexo.some((f: { chasis: string }) => f.chasis === 'CHPRIOAMB003'), 'tampoco es observación');
});

test('el asesor no crea usuarios de ningún rol: solo los administradores', async () => {
  assert.equal((await api('op1').post('/api/usuarios').send({ nombre: 'Intruso', cedula: '123456', rol: 'admin' })).status, 403);
  assert.equal((await api('op1').post('/api/usuarios').send({ nombre: 'Intruso', cedula: '123456', rol: 'operario' })).status, 403);
  assert.equal((await api('op1').post('/api/usuarios').send({ nombre: 'Intruso', cedula: '123456', rol: 'jefe', marcas: ['Hero'] })).status, 403);
});

test('registro mínimo: solo foto y número de chasis; el VIN se copia del chasis', async () => {
  const r = await api('op1').post('/api/motos')
    .field('numero_chasis', 'CHMIN001XYZ').field('captura_chasis', randomUUID())
    .field('vin', '').field('marca', '').field('modelo', 'Crossover').field('color', '').field('factura_numero', '')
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
  // y repetir ese chasis choca: ya fue registrado y se conserva el primero
  const repetido = await api('op1').post('/api/motos')
    .field('numero_chasis', 'CHMIN001XYZ').field('captura_chasis', randomUUID())
    .field('modelo', 'Crossover')
    .attach('foto_chasis', nitida, 'c.jpg');
  assert.equal(repetido.status, 409);
  assert.match(repetido.body.error, /ya fue registrado/);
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
  assert.equal(hoja.getRow(3).getCell(2).value, 'NO. MOTOR');
  assert.equal(hoja.getRow(3).getCell(3).value, 'TIPO DE MOTO');
  // la columna de verificación física salió del formato: la verificación ya se hace en la app
  assert.notEqual(hoja.getRow(3).getCell(4).value, 'VERIFICACIÓN MOTO FÍSICA');
  assert.equal(hoja.getRow(3).getCell(12).value, 'MANIFIESTO');
  assert.equal(hoja.getRow(3).getCell(13).value, 'FECHA DE REGISTRO');
  assert.equal(hoja.getRow(3).getCell(14).value, 'REGISTRADA POR');
  const filas = hoja.rowCount - 3; // fila 1-2 encabezado del documento, fila 3 cabeceras
  assert.ok(filas >= 4, `op1 debía ver sus motos, hay ${filas}`); // las registradas en las pruebas anteriores
  // los chasis registrados aparecen en la primera columna y la factura en la quinta
  const chasis = hoja.getColumn(1).values?.slice(3) as unknown[];
  assert.ok(chasis.includes('CH123456') && chasis.includes('CHMIN001XYZ'), `faltan chasis: ${chasis}`);
  // el motor sale en su propia columna y el tipo de moto trae marca y modelo juntos
  // (moto recién registrada para la prueba: las capturas de otras pruebas actualizan los números con la lectura del OCR)
  const propia = await registrar('op1', { motor: null, extra: { vin: 'TESTVNE12345678901', numero_chasis: 'CHEXP00000001', numero_motor: 'MTEXP00001', captura_motor: '' } });
  assert.equal(propia.status, 201, propia.text);
  const hoja2 = await leer(await excel('op1'));
  const filaExp = Array.from({ length: hoja2.rowCount }, (_, i) => i + 1).find((n) => hoja2.getRow(n).getCell(1).value === 'CHEXP00000001')!;
  assert.equal(hoja2.getRow(filaExp).getCell(2).value, 'MTEXP00001', 'el número de motor sale en la columna de motor');
  assert.match(String(hoja2.getRow(filaExp).getCell(3).value), /Suzuki Prueba/, 'el tipo de moto trae marca y modelo');
  // la moto registrada sin foto de motor ni número sale con la columna de motor vacía: en la tabla va el dato que existe
  const sinMotor = await registrar('op1', { motor: null, extra: { vin: 'TESTVNE12345678902', numero_chasis: 'CHEXP00000002', numero_motor: '', captura_motor: '' } });
  assert.equal(sinMotor.status, 201, sinMotor.text);
  const hoja3 = await leer(await excel('op1'));
  const filaSin = Array.from({ length: hoja3.rowCount }, (_, i) => i + 1).find((n) => hoja3.getRow(n).getCell(1).value === 'CHEXP00000002')!;
  assert.ok(!hoja3.getRow(filaSin).getCell(2).value, 'sin número de motor la columna queda vacía');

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

test('registro con solo motor (la carenada): sin foto de chasis el chasis no es obligatorio', async () => {
  // Hay motos cuyo carenado tapa el estampado del marco: se registran con la pura foto del motor
  // y el número de motor pasa a ser el que las identifica — hasta el VIN se copia de él.
  const soloMotor = await registrar('op1', { chasis: null, extra: { vin: '', numero_chasis: '', captura_chasis: '', numero_motor: 'MTCARENADA001' } });
  assert.equal(soloMotor.status, 201, soloMotor.text);
  const detalle = await api('op1').get(`/api/motos/${soloMotor.body.id}`);
  assert.equal(detalle.body.numero_chasis, null, 'el chasis queda vacío');
  assert.equal(detalle.body.numero_motor, 'MTCARENADA001');
  assert.equal(detalle.body.vin, 'MTCARENADA001', 'sin VIN digitado se copia el número del motor');

  // Con las dos fotos el registro sigue completo como antes.
  const completa = await registrar('op1', { extra: { vin: 'TESTVNC12345678901' } });
  assert.equal(completa.status, 201, completa.text);
  const detalleCompleta = await api('op1').get(`/api/motos/${completa.body.id}`);
  assert.ok(detalleCompleta.body.numero_chasis, 'con foto el chasis sigue saliendo');

  // Sin ninguna foto no hay registro: la evidencia fotográfica es la base del control.
  const sinFotos = await registrar('op1', { chasis: null, motor: null, extra: { vin: 'TESTVNN12345678902', numero_chasis: '', captura_chasis: '', numero_motor: '', captura_motor: '' } });
  assert.equal(sinFotos.status, 400, 'sin fotos no se registra');
  assert.match(sinFotos.text, /al menos una foto/i);

  // La foto del chasis exige confirmar su número, igual que la del motor.
  const chasisSinNumero = await registrar('op1', { motor: null, extra: { vin: 'TESTVNN12345678903', numero_chasis: '', captura_motor: '' } });
  assert.equal(chasisSinNumero.status, 400, 'foto de chasis sin número no pasa');
  assert.match(chasisSinNumero.text, /confirme su número/i);

  // El motor tampoco se repite: una carenada ya registrada no se radica dos veces.
  const duplicada = await registrar('op1', { chasis: null, extra: { vin: '', numero_chasis: '', captura_chasis: '', numero_motor: 'MTCARENADA001' } });
  assert.equal(duplicada.status, 409, 'motor duplicado no pasa');
  assert.match(duplicada.text, /motor ya fue registrado/i);
});

test('exportar: la carenada sale con la columna de chasis vacía y la de motor llena', async () => {
  // En el Excel va el dato que existe: si la moto se registró con el motor, el número sale
  // en la columna de motor y la de chasis queda vacía — nada de datos inventados ni cruzados.
  const excel = api('op1').post('/api/motos/exportar.xlsx').send({}).buffer(true)
    .parse((res, cb) => { const c: Buffer[] = []; res.on('data', (x: Buffer) => c.push(x)); res.on('end', () => cb(null, Buffer.concat(c))); });
  const r = await excel;
  assert.equal(r.status, 200);
  const libro = new ((await import('exceljs')).default.Workbook)();
  await libro.xlsx.load(r.body);
  const hoja = libro.getWorksheet('Inventario')!;
  let filaCarenada: number | undefined;
  hoja.eachRow((fila, n) => { if (n > 3 && fila.getCell(2).value === 'MTCARENADA001') filaCarenada = n; });
  assert.ok(filaCarenada, 'la carenada sale en el export por su motor');
  assert.ok(!hoja.getRow(filaCarenada).getCell(1).value, 'su columna de chasis queda vacía');
});

test('cotejo con selección: solo cruzan las motos marcadas en la página', async () => {
  // En la página el botón no se habilita sin selección porque el cruce es de las motos marcadas:
  // el inventario físico es el universo elegido, no todo lo registrado en el sistema.
  const ExcelJS = (await import('exceljs')).default;
  const dentro = await registrar('op1', { extra: { vin: 'SELIN12345678001', numero_chasis: 'CHSELIN00001' } });
  assert.equal(dentro.status, 201, dentro.text);
  const fuera = await registrar('op1', { extra: { vin: 'SELOUT12345678002', numero_chasis: 'CHSELOUT0002' } });
  assert.equal(fuera.status, 201, fuera.text);

  const libro = new ExcelJS.Workbook();
  libro.addWorksheet('Inv').addRow(['NO. CHASIS']);
  const buffer = Buffer.from(await libro.xlsx.writeBuffer());

  // Seleccionando solo una: la otra no entra al universo del cruce aunque sea del mismo operario.
  const r = await api('op1').post('/api/motos/cotejar').field('ids', dentro.body.id).attach('archivos', buffer, 'inventario.xlsx');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.body.enSistema, 1, 'con una sola seleccionada el universo es 1');
  assert.ok(r.body.faltanEnArchivo.some((f: { chasis: string }) => f.chasis === 'CHSELIN00001'), 'la seleccionada sí entra al cruce');
  assert.ok(!r.body.faltanEnArchivo.some((f: { chasis: string }) => f.chasis === 'CHSELOUT0002'), 'la no seleccionada no entra al cruce');
  // Sin selección se mantiene el comportamiento anterior (al alcance completo) para el uso directo del API.
  const sinIds = await api('op1').post('/api/motos/cotejar').attach('archivos', buffer, 'inventario.xlsx');
  assert.ok(sinIds.body.enSistema > 1, 'sin ids el cruce sigue cubriendo todo el alcance');
  // La selección nunca amplía el alcance: op2 no cruza la moto de op1 aunque conozca su id.
  const ajena = await api('op2').post('/api/motos/cotejar').field('ids', dentro.body.id).attach('archivos', buffer, 'inventario.xlsx');
  assert.equal(ajena.body.enSistema, 0, 'un id ajeno no cuela información al cruce');
});

test('cotejo: reconoce el 2540, el 2563 y el family por su contenido', async () => {
  // Los anexos se distinguen por el título del reporte y la firma de columnas, no por el nombre
  // del archivo: la contadora los guarda como quiera y el sistema igual los reconoce.
  const ExcelJS = (await import('exceljs')).default;
  const archivo = async (titulo: string | null, encabezados: string[], fila: unknown[], filasEmpresa: number) => {
    const libro = new ExcelJS.Workbook();
    const hoja = libro.addWorksheet('Sheet');
    for (let i = 0; i < filasEmpresa; i++) hoja.addRow(['Empresa: Sumoto S.A']);
    if (titulo) hoja.addRow([titulo]);
    hoja.addRow([]);
    hoja.addRow(encabezados);
    hoja.addRow(fila);
    return Buffer.from(await libro.xlsx.writeBuffer());
  };
  // 2563: título del reporte y columnas de factura MTE — chasis registrado en las pruebas
  const b2563 = await archivo('2563 Vehículos vendidos',
    ['hoja negocio', 'id factura', 'fecha', 'tipo documento', 'número', 'cliente', 'vin', 'motor', 'chasis'],
    ['', '3398111', new Date(), 'MTE1 - FACTURAS DE VENTA', '9984', 'CLIENTE PRUEBA', 'TESTVN12345678901', 'MOT123', 'CH123456'], 2);
  // 2540: el inventario del ERP no trae chasis aparte — el VIN es el chasis
  const b2540 = await archivo('2540 Inventario de Vehículos',
    ['id_emp', 'id_cot_item', 'bodega', 'marca', 'linea', 'modelo', 'vin', 'color', 'stock'],
    ['602', '1', '101', 'SUZUKI', 'SPORT', 'GN125', 'CH123456', 'NEGRO', '1'], 2);
  // family: se reconoce por la columna de remisión aunque no tenga título
  const bf = await archivo(null,
    ['ID', 'Zona', 'Motor', 'Chasis', 'Modelo', '# Remisión', 'Fecha Remisión'],
    ['1', 'Zona 1', 'MOT123', 'CH123456', 'ADDRESS', '26092328', new Date()], 0);

  const r = await api('op1').post('/api/motos/cotejar')
    .attach('archivos', b2563, 'vendidas.xlsx')
    .attach('archivos', b2540, 'inventario.xlsx')
    .attach('archivos', bf, 'family.xlsx');
  assert.equal(r.status, 200, r.text);
  const tipos = Object.fromEntries(r.body.documentos.map((d: { archivo: string; tipo: string }) => [d.archivo, d.tipo]));
  assert.equal(tipos['vendidas.xlsx'], '2563', 'reconoce el 2563');
  assert.equal(tipos['inventario.xlsx'], '2540', 'reconoce el 2540 aunque su chasis sea la columna vin');
  assert.equal(tipos['family.xlsx'], 'family', 'reconoce el family');
  // los tres aportan filas al cruce: el chasis registrado aparece en los anexos y no falta en archivo
  assert.ok(!r.body.faltanEnArchivo.some((f: { chasis: string }) => f.chasis === 'CH123456'), 'el registrado se cruza desde cualquiera de los tres documentos');
});

test('exportar cotejo: una hoja por documento con el cruce y los datos propios', async () => {
  // El Excel del cotejo junta en cada hoja las motos seleccionadas con las filas del documento:
  // en el 2563 salen la factura MTE y el cliente, en el 2540 la bodega y en el family la remisión.
  const ExcelJS = (await import('exceljs')).default;
  const sel = await registrar('op1', { extra: { vin: 'SELEXP1234567801', numero_chasis: 'CHSELEXP0001' } });
  assert.equal(sel.status, 201, sel.text);

  const libro2563 = new ExcelJS.Workbook();
  const h1 = libro2563.addWorksheet('Sheet');
  h1.addRow(['Empresa: Sumoto S.A']); h1.addRow(['Empresa: Sumoto S.A']); h1.addRow(['2563 Vehículos vendidos']); h1.addRow([]);
  h1.addRow(['hoja negocio', 'id factura', 'fecha', 'tipo documento', 'número', 'cliente', 'vin', 'chasis']);
  h1.addRow(['', '3398111', new Date(), 'MTE1 - FACTURAS', '9984', 'CLIENTE UNO', 'TESTVN12345678901', 'CHSELEXP0001']);
  h1.addRow(['', '3398112', new Date(), 'MTE1 - FACTURAS', '9985', 'CLIENTE DOS', 'OTROVIN', 'ZZSOLOENDOC01']);
  const b2563 = Buffer.from(await libro2563.xlsx.writeBuffer());

  const libro2540 = new ExcelJS.Workbook();
  const h2 = libro2540.addWorksheet('Sheet');
  h2.addRow(['Empresa: Sumoto S.A']); h2.addRow(['Empresa: Sumoto S.A']); h2.addRow(['2540 Inventario de Vehículos']); h2.addRow([]);
  h2.addRow(['id_emp', 'bodega', 'marca', 'linea', 'modelo', 'vin', 'stock']);
  h2.addRow(['602', '101', 'SUZUKI', 'SPORT', 'GN125', 'CHSELEXP0001', '1']);
  const b2540 = Buffer.from(await libro2540.xlsx.writeBuffer());

  const r = await api('op1').post('/api/motos/cotejar/exportar.xlsx')
    .field('ids', sel.body.id)
    .attach('archivos', b2563, 'vendidas.xlsx')
    .attach('archivos', b2540, 'inventario.xlsx')
    .buffer(true)
    .parse((res, cb) => { const c: Buffer[] = []; res.on('data', (x: Buffer) => c.push(x)); res.on('end', () => cb(null, Buffer.concat(c))); });
  assert.equal(r.status, 200, 'el export del cotejo responde');
  assert.match(r.headers['content-type'], /spreadsheetml/);
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(r.body);
  const nombres = libro.worksheets.map((h) => h.name);
  assert.ok(nombres.includes('App vs 2563'), 'sale la hoja del 2563');
  assert.ok(nombres.includes('App vs 2540'), 'sale la hoja del 2540');
  assert.ok(!nombres.includes('App vs family'), 'sin family cargado no sale su hoja');

  // En la hoja del 2563: la moto seleccionada cruza con su factura y el que solo está en el documento sale como diferencia.
  const s2563 = libro.getWorksheet('App vs 2563')!;
  const datos: Record<string, unknown>[] = [];
  s2563.eachRow((fila, n) => { if (n > 1) datos.push({ chasis: fila.getCell(1).value, enApp: fila.getCell(2).value, enDoc: fila.getCell(6).value, factura: fila.getCell(7).value }); });
  const cruzada = datos.find((d) => d.chasis === 'CHSELEXP0001')!;
  assert.equal(cruzada.enApp, 'SÍ'); assert.equal(cruzada.enDoc, 'SÍ');
  assert.equal(String(cruzada.factura), '9984', 'la factura MTE del 2563 sale en el cruce');
  const soloDoc = datos.find((d) => d.chasis === 'ZZSOLOENDOC01')!;
  assert.equal(soloDoc.enApp, 'NO'); assert.equal(soloDoc.enDoc, 'SÍ');
  // las diferencias van primero: la primera fila de datos es una diferencia
  const primera = { enApp: s2563.getRow(2).getCell(2).value, enDoc: s2563.getRow(2).getCell(6).value };
  assert.ok(primera.enApp !== primera.enDoc, 'las diferencias encabezan la hoja');

  // En la hoja del 2540 el chasis sale aunque el documento lo llame vin.
  const s2540 = libro.getWorksheet('App vs 2540')!;
  const datos2540: { chasis: unknown; enDoc: unknown }[] = [];
  s2540.eachRow((fila, n) => { if (n > 1) datos2540.push({ chasis: fila.getCell(1).value, enDoc: fila.getCell(6).value }); });
  assert.ok(datos2540.some((d) => d.chasis === 'CHSELEXP0001' && d.enDoc === 'SÍ'), 'el 2540 cruza por su columna vin');
});

test('cotejo: la moto que aparece en el 2563 pasa a VENDIDA y sale del inventario por verificar', async () => {
  // El 2563 es el listado de vendidas con su factura MTE: si la moto está ahí ya no hay
  // nada que verificar físicamente — el documento manda y el estado lo refleja solo.
  const ExcelJS = (await import('exceljs')).default;
  const vendida = await registrar('op1', { extra: { vin: 'VN2563VENDIDA01', numero_chasis: 'CHVENDIDA2563A' } });
  assert.equal(vendida.status, 201, vendida.text);
  const antes = (await api('op1').get(`/api/motos/${vendida.body.id}`)).body;
  assert.equal(antes.estado, 'RECIBIDA');

  const libro = new ExcelJS.Workbook();
  const hoja = libro.addWorksheet('Sheet');
  hoja.addRow(['Empresa: Sumoto S.A']); hoja.addRow(['2563 Vehículos vendidos']); hoja.addRow([]);
  hoja.addRow(['hoja negocio', 'id factura', 'fecha', 'tipo documento', 'número', 'cliente', 'vin', 'motor', 'chasis']);
  hoja.addRow(['', '3398111', new Date(), 'MTE1 - FACTURAS DE VENTA', '9984', 'CLIENTE VENDIDA', 'VN2563VENDIDA01', 'MOTVENDIDA1', 'CHVENDIDA2563A']);
  const buffer = Buffer.from(await libro.xlsx.writeBuffer());

  const r = await api('op1').post('/api/motos/cotejar').field('ids', vendida.body.id).attach('archivos', buffer, 'vendidas.xlsx');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.body.vendidas.length, 1, 'el reporte avisa cuántas quedaron vendidas');
  assert.equal(r.body.vendidas[0].chasis, 'CHVENDIDA2563A');
  assert.equal(r.body.vendidas[0].factura, '9984', 'la factura MTE sale en el aviso');

  const despues = (await api('op1').get(`/api/motos/${vendida.body.id}`)).body;
  assert.equal(despues.estado, 'VENDIDA', 'la moto del 2563 quedó vendida');
  assert.ok(despues.historial.some((h: { accion: string }) => h.accion === 'VENDIDA'), 'el historial registra el cambio');

  // En el siguiente cotejo ya no hace parte del universo: las vendidas son casos cerrados.
  const otro = await registrar('op1', { extra: { vin: 'VN2563OTRA0001X', numero_chasis: 'CHOTRA2563XX1' } });
  const r2 = await api('op1').post('/api/motos/cotejar').field('ids', [vendida.body.id, otro.body.id]).attach('archivos', buffer, 'vendidas.xlsx');
  assert.equal(r2.body.enSistema, 1, 'la vendida ya no entra al cruce aunque la seleccionen');
  assert.equal(r2.body.vendidas.length, 0, 'no se vuelve a marcar');
  // Y el recálculo nunca la baja: una retoma no la devuelve al patio.
  const retoma = await api('op1').post(`/api/motos/${vendida.body.id}/improntas`).field('tipo', 'CHASIS').field('captura_id', randomUUID()).attach('foto', nitida, 'r.jpg');
  if (retoma.status === 201) {
    const trasRetoma = (await api('op1').get(`/api/motos/${vendida.body.id}`)).body;
    assert.equal(trasRetoma.estado, 'VENDIDA', 'ni la retoma la saca de vendida');
  }
});

test('cotejo: solo el 2563 marca vendidas — el 2540 y el family no', async () => {
  // Estar en el inventario del ERP o en los despachos no significa vendida: son papeles del patio.
  const ExcelJS = (await import('exceljs')).default;
  const m = await registrar('op1', { extra: { vin: 'VNSOLO2540XX001', numero_chasis: 'CHSOLO2540XX1' } });
  assert.equal(m.status, 201, m.text);

  const libro = new ExcelJS.Workbook();
  const hoja = libro.addWorksheet('Sheet');
  hoja.addRow(['Empresa: Sumoto S.A']); hoja.addRow(['2540 Inventario de Vehículos']); hoja.addRow([]);
  hoja.addRow(['id_emp', 'bodega', 'marca', 'linea', 'modelo', 'vin', 'stock']);
  hoja.addRow(['602', '101', 'SUZUKI', 'SPORT', 'GN125', 'CHSOLO2540XX1', '1']);
  const buffer = Buffer.from(await libro.xlsx.writeBuffer());

  const r = await api('op1').post('/api/motos/cotejar').field('ids', m.body.id).attach('archivos', buffer, 'inventario.xlsx');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.body.vendidas.length, 0, 'el 2540 no marca vendidas');
  const estado = (await api('op1').get(`/api/motos/${m.body.id}`)).body;
  assert.equal(estado.estado, 'RECIBIDA', 'la moto del 2540 sigue esperando verificación');
});

test('cotejo: la carenada registrada solo con motor se marca vendida por la columna de motor del 2563', async () => {
  // La carenada no tiene chasis en el sistema: su evidencia es el motor, y el 2563 también lo trae.
  const ExcelJS = (await import('exceljs')).default;
  const motorCarenada = `MTVEND${Date.now().toString().slice(-8)}`;
  const carenada = await api('op1').post('/api/motos')
    .field('vin', motorCarenada).field('numero_motor', motorCarenada)
    .field('marca', 'Suzuki').field('modelo', 'Carenada venta')
    .field('captura_motor', randomUUID())
    .attach('foto_motor', nitida, 'm.jpg');
  assert.equal(carenada.status, 201, carenada.text);

  const libro = new ExcelJS.Workbook();
  const hoja = libro.addWorksheet('Sheet');
  hoja.addRow(['Empresa: Sumoto S.A']); hoja.addRow(['2563 Vehículos vendidos']); hoja.addRow([]);
  hoja.addRow(['hoja negocio', 'id factura', 'tipo documento', 'número', 'cliente', 'vin', 'motor', 'chasis']);
  hoja.addRow(['', '3398999', 'MTE1 - FACTURAS DE VENTA', '9986', 'CLIENTE CARENADA', 'OTROVINXX', motorCarenada, 'CHASISQUENOVEA1']);
  const buffer = Buffer.from(await libro.xlsx.writeBuffer());

  const r = await api('op1').post('/api/motos/cotejar').field('ids', carenada.body.id).attach('archivos', buffer, 'vendidas.xlsx');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.body.vendidas.length, 1, 'la carenada cruza por su motor');
  const estado = (await api('op1').get(`/api/motos/${carenada.body.id}`)).body;
  assert.equal(estado.estado, 'VENDIDA', 'la carenada del 2563 quedó vendida');
});

test('creación de usuarios: solo 3 roles, correo automático del nombre y cédula como clave', async () => {
  // El formulario pide nombre, cédula y rol — el correo de ingreso se deriva solo del nombre.
  const r = await api('admin').post('/api/usuarios').send({ nombre: 'Johana Peña Cardona', cedula: '31575904', rol: 'admin', marcas: ['AKT'] });
  assert.equal(r.status, 201, r.text);
  assert.equal(r.body.email, 'johana.pena@sumoto.com.co', 'el usuario se deriva del nombre sin tildes');
  // entra con el usuario derivado y su cédula
  const login = await request(app).post('/api/auth/login').send({ email: 'johana.pena', password: '31575904' });
  assert.equal(login.status, 200, 'entra con el correo generado y la cédula');
  // una segunda homónima no choca: el correo se distingue solo
  const r2 = await api('admin').post('/api/usuarios').send({ nombre: 'Johana Peña Cardona', cedula: '99999999', rol: 'operario', marcas: ['AKT'] });
  assert.equal(r2.status, 201, r2.text);
  assert.equal(r2.body.email, 'johana.pena2@sumoto.com.co', 'el duplicado suma un número');
  // ya no se pueden crear clientes ni otros roles por fuera de los tres
  assert.equal((await api('admin').post('/api/usuarios').send({ nombre: 'Cliente Nuevo', cedula: '123456', rol: 'cliente' })).status, 400);
  // sin cédula no hay clave: no se crea
  assert.equal((await api('admin').post('/api/usuarios').send({ nombre: 'Sin Clave', rol: 'operario' })).status, 400);
  // la regla es primer nombre + primer apellido: con segundo nombre de por medio el apellido
  // es la tercera palabra, y las partículas (de, del, los) no cuentan
  const r4 = await api('admin').post('/api/usuarios').send({ nombre: 'Magda Yuliet Garcia Jaramillo', cedula: '66782057', rol: 'operario' });
  assert.equal(r4.body.email, 'magda.garcia@sumoto.com.co', 'con segundo nombre, el apellido es la tercera palabra');
  const r5 = await api('admin').post('/api/usuarios').send({ nombre: 'Maria de los Angeles Ospina Cuellar', cedula: '1113658906', rol: 'operario' });
  assert.equal(r5.body.email, 'maria.ospina@sumoto.com.co', 'las partículas del nombre compuesto no cuentan');
  // el jefe comercial exige al menos una marca
  const sinMarcas = await api('admin').post('/api/usuarios').send({ nombre: 'Jefe Sin Territorio', cedula: '123456', rol: 'jefe', marcas: [] });
  assert.equal(sinMarcas.status, 400, 'un jefe sin marcas no tiene inventario que administrar');
  const conMarcas = await api('admin').post('/api/usuarios').send({ nombre: 'Jefe Con Territorio', cedula: '123456', rol: 'jefe', marcas: ['Bajaj'] });
  assert.equal(conMarcas.status, 201, conMarcas.text);
});

test('administrador con marcas: el inventario se le acota pero sigue gestionando usuarios', async () => {
  // El caso de Johana: administradora que solo ve AKT. A diferencia del jefe, ella sí crea y edita
  // usuarios — el alcance por marcas le limita el inventario, no la administración del personal.
  const hash = await bcrypt.hash(clave, 4);
  const [c] = await q('SELECT id FROM concesionarios LIMIT 1');
  await q("INSERT INTO usuarios (nombre,email,password_hash,rol,marcas,concesionario_id) VALUES ('Admin AKT','admakt@t.co',$1,'admin',$2,$3)", [hash, ['AKT'], c.id]);
  tok.admakt = (await request(app).post('/api/auth/login').send({ email: 'admakt@t.co', password: clave })).body.token;

  // el inventario se le acota a AKT: una Suzuki no la alcanza ni en lista ni en detalle
  const akt = await registrar('admin', { extra: { vin: 'AKTADM123456789', numero_chasis: 'CHAKTADM0001', marca: 'AKT' } });
  assert.equal(akt.status, 201, akt.text);
  const lista = (await api('admakt').get('/api/motos')).body;
  assert.ok(lista.some((m: { id: string }) => m.id === akt.body.id), 've las AKT');
  assert.ok(!lista.some((m: { marca: string }) => m.marca === 'Suzuki'), 'no ve las Suzuki');
  const suzuki = await registrar('admin', { extra: { vin: 'SUZNOADM1234567', numero_chasis: 'CHSUZNOADM01', marca: 'Suzuki' } });
  assert.equal((await api('admakt').get(`/api/motos/${suzuki.body.id}`)).status, 404, 'el detalle de otra marca no se le abre');

  // pero gestiona usuarios como cualquier administrador: crea, edita marcas y activa
  const creado = await api('admakt').post('/api/usuarios').send({ nombre: 'Asesor De Johana', cedula: '7654321', rol: 'operario', marcas: ['AKT'] });
  assert.equal(creado.status, 201, 'la administradora con marcas sí crea usuarios');
  const edicion = await api('admakt').patch(`/api/usuarios/${creado.body.id}`).send({ marcas: ['AKT', 'Bajaj'] });
  assert.equal(edicion.status, 200, 'y les agrega o quita marcas');
  assert.deepEqual(edicion.body.marcas, ['AKT', 'Bajaj']);
  // y ve la lista completa de usuarios para administrarla
  const usuarios = (await api('admakt').get('/api/usuarios')).body;
  assert.ok(usuarios.some((x: { email: string }) => x.email === 'op1@t.co'), 've a todo el personal');
  // las marcas también se le pueden agregar o quitar a ella misma (otro admin lo hace)
  const ella = (await api('admin').get('/api/usuarios')).body.find((x: { email: string }) => x.email === 'admakt@t.co');
  const edicionAdmin = await api('admin').patch(`/api/usuarios/${ella.id}`).send({ marcas: ['AKT', 'Honda'] });
  assert.equal(edicionAdmin.status, 200, 'a los administradores también se les editan las marcas');
});

test('el jefe comercial usa el inventario completo de sus marcas: validar, cotejar, exportar y resolver', async () => {
  // Con el rol propio, el jefe conserva todo el trabajo del patio: solo el personal queda por fuera.
  const hash = await bcrypt.hash(clave, 4);
  const [c] = await q('SELECT id FROM concesionarios LIMIT 1');
  await q("INSERT INTO usuarios (nombre,email,password_hash,rol,marcas,concesionario_id) VALUES ('Jefe Completo','jcompleto@t.co',$1,'jefe',$2,$3)", [hash, ['Hero'], c.id]);
  tok.jcompleto = (await request(app).post('/api/auth/login').send({ email: 'jcompleto@t.co', password: clave })).body.token;

  const m = await registrar('admin', { extra: { vin: 'HEROCOMPLETO01X', numero_chasis: 'CHHEROCOMP01', marca: 'Hero' } });
  assert.equal(m.status, 201, m.text);
  // valida
  const v = await api('jcompleto').post('/api/motos/validar').send({ ids: [m.body.id] });
  assert.equal(v.status, 200, 'el jefe valida');
  assert.equal(v.body.validadas, 1);
  // exporta el inventario
  assert.equal((await api('jcompleto').post('/api/motos/exportar.xlsx').send({})).status, 200, 'el jefe exporta');
  // coteja
  const ExcelJS = (await import('exceljs')).default;
  const libro = new ExcelJS.Workbook();
  libro.addWorksheet('Inv').addRow(['NO. CHASIS']);
  const cruce = await api('jcompleto').post('/api/motos/cotejar').attach('archivos', Buffer.from(await libro.xlsx.writeBuffer()), 'inv.xlsx');
  assert.equal(cruce.status, 200, 'el jefe coteja');
  // el menú de usuarios no es para él
  assert.equal((await api('jcompleto').post('/api/usuarios').send({ nombre: 'X', cedula: '123456', rol: 'operario' })).status, 403);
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

test('limpieza de fotos huérfanas: borra solo lo no referenciado y con un día de gracia', async () => {
  const { limpiarFotosHuerfanas } = await import('../src/services/limpieza.js');
  const { writeFile, mkdir, utimes, access, readdir } = await import('node:fs/promises');
  const { join, resolve } = await import('node:path');

  // Una llave referenciada de verdad: la foto de la primera captura de cualquier moto del suite.
  const [ref] = await q('SELECT foto_key FROM improntas LIMIT 1');
  const base = resolve('./uploads-test');
  const existe = async (k: string) => access(join(base, k)).then(() => true, () => false);

  // Se siembra el escenario: archivo referenciado, huérfano viejo, huérfano recién escrito y uno de forma extraña.
  const [c1, motoFalsa] = [ref.foto_key.split('/')[0], randomUUID()];
  const sembrar = async (k: string, edadMs: number) => {
    await mkdir(join(base, ...k.split('/').slice(0, -1)), { recursive: true });
    await writeFile(join(base, k), 'x');
    const vieja = new Date(Date.now() - edadMs);
    await utimes(join(base, k), vieja, vieja);
  };
  const dia = 24 * 60 * 60 * 1000;
  await sembrar(`${c1}/${motoFalsa}/${randomUUID()}-numero.jpg`, 2 * dia); // huérfano viejo: debe borrarse
  await sembrar(`${c1}/${motoFalsa}/${randomUUID()}-contexto.jpg`, 2 * dia); // idem
  const joven = `${c1}/${motoFalsa}/${randomUUID()}-numero.jpg`;
  await sembrar(joven, 1000); // huérfano pero recién escrito: la gracia lo protege
  const raro = `${c1}/nota-suelta.txt`;
  await writeFile(join(base, raro), 'x'); // fuera de la forma esperada: no se toca

  await limpiarFotosHuerfanas();

  assert.equal(await existe(ref.foto_key), true, 'la foto referenciada no se toca');
  const restantes = await readdir(join(base, c1, motoFalsa)).catch(() => [] as string[]);
  assert.deepEqual(restantes, [joven.split('/').pop()], 'los huérfanos viejos se borraron y el joven quedó');
  assert.equal(await existe(raro), true, 'lo que no tiene forma de foto de impronta no se toca');
});

import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import multer from 'multer';
import sharp from 'sharp';
import { z } from 'zod';
import type pg from 'pg';
import { config } from '../config.js';
import { q, tx } from '../db/pool.js';
import { autenticar, ErrorHttp, permitir, type Usuario } from '../auth.js';
import { estadoSegunImprontas, marcasEfectivas, normalizar, TIPOS } from '../services/reglas.js';
import { revisarCalidad } from '../services/calidad.js';
import { leerImpronta, type Lectura } from '../services/vision.js';
import { guardar, leer } from '../services/storage.js';
import { expedientePdf } from '../services/pdf.js';
import ExcelJS from 'exceljs';
import { analizarDocumento, type DocAnalisis, type FilaDoc } from '../services/documentos.js';

export const motos = Router();
motos.use(autenticar);

/** Filtro por rol. Es la única puerta de acceso a una moto: úselo en toda consulta nueva. */
async function alcance(u: Usuario, desde = 1) {
  const p: unknown[] = [u.concesionario_id];
  let sql = `m.concesionario_id=$${desde}`;
  if (u.rol === 'operario' || u.rol === 'cliente') {
    p.push(u.id);
    sql += ` AND m.${u.rol === 'operario' ? 'operario_id' : 'cliente_id'}=$${desde + 1}`;
  } else if (u.marcas?.length) {
    // Jefe comercial o administrador con acceso limitado: ven y exportan únicamente las motos
    // de sus marcas. El administrador sin marcas asignadas lo ve todo.
    // Las marcas efectivas incluyen las submarcas de cualquier marca madre (Auteco cubre TVS, Zontes…).
    // La jefatura es implícita en la marca: 'Suzuki Cali' y 'Suzuki' son territorios distintos sin
    // asignación alguna; las motos que registra el propio jefe entran solas porque llevan su marca.
    p.push(marcasEfectivas(u.marcas));
    sql += ` AND lower(trim(m.marca)) = ANY($${desde + 1}::text[])`;
  } else if (u.rol === 'jefe') {
    // Un jefe sin marcas es una cuenta mal configurada: mejor que no vea nada a que vea de más.
    sql += ' AND false';
  }
  return { sql, p };
}

async function motoVisible(u: Usuario, id: string) {
  const a = await alcance(u, 2);
  const [m] = await q(`SELECT m.*, c.nombre AS cliente_nombre, o.nombre AS operario_nombre FROM motocicletas m
    LEFT JOIN usuarios c ON c.id=m.cliente_id JOIN usuarios o ON o.id=m.operario_id
    WHERE m.id=$1 AND ${a.sql}`, [z.string().uuid().parse(id), ...a.p]);
  if (!m) throw new ErrorHttp(404, 'Motocicleta no encontrada.');
  return m;
}

const historial = (c: pg.PoolClient, moto: string, usuario: string, accion: string, detalle = '', impronta: string | null = null) =>
  c.query('INSERT INTO improntas_historial (motocicleta_id,usuario_id,accion,detalle,impronta_id) VALUES ($1,$2,$3,$4,$5)', [moto, usuario, accion, detalle, impronta]);

async function recalcular(c: pg.PoolClient, moto: string, usuario: string) {
  const { rows } = await c.query('SELECT tipo,calidad,discrepancia FROM improntas WHERE motocicleta_id=$1 AND vigente', [moto]);
  const nuevo = estadoSegunImprontas(rows);
  // VALIDADAS y VENDIDA las pone el jefe en el cotejo y son finales: el recálculo nunca las toca.
  const r = await c.query(`UPDATE motocicletas SET estado=$1 WHERE id=$2 AND estado<>$1 AND estado NOT IN ('VALIDADAS','VENDIDA')`, [nuevo, moto]);
  if (r.rowCount) await historial(c, moto, usuario, `ESTADO_${nuevo}`);
}

motos.get('/', async (req, res) => {
  const a = await alcance(req.usuario);
  let sql = `SELECT m.id,m.vin,m.marca,m.modelo,m.color,m.placa,m.estado,m.factura_numero,m.creado_en,o.nombre AS operario_nombre,o.nombre_corto AS operario_nombre_corto,
      (SELECT count(*)::int FROM improntas i WHERE i.motocicleta_id=m.id AND i.vigente AND i.calidad='APROBADA' AND NOT i.discrepancia) AS aprobadas
    FROM motocicletas m JOIN usuarios o ON o.id=m.operario_id WHERE ${a.sql}`;
  const p = [...a.p];
  // Filtro opcional por operario_id (para que jefes/admins vean registros de un asesor específico)
  if (req.query.operario_id && (req.usuario.rol === 'admin' || req.usuario.rol === 'operario')) {
    sql += ` AND m.operario_id=$${p.length + 1}`;
    p.push(req.query.operario_id);
  }
  sql += ' ORDER BY m.creado_en DESC LIMIT 500';
  res.json(await q(sql, p));
});

/** Indicadores del MVP (solo admin). */
motos.get('/indicadores', permitir('admin'), async (req, res) => {
  const [r] = await q(`
    WITH primeros AS (
      SELECT DISTINCT ON (i.motocicleta_id,i.tipo) i.calidad,i.discrepancia FROM improntas i
      JOIN motocicletas m ON m.id=i.motocicleta_id WHERE m.concesionario_id=$1 AND NOT i.simulada
      ORDER BY i.motocicleta_id,i.tipo,i.creado_en),
    tiempos AS (
      SELECT extract(epoch FROM max(i.tomada_en)-min(i.tomada_en))/60 AS minutos FROM improntas i
      JOIN motocicletas m ON m.id=i.motocicleta_id
      WHERE m.concesionario_id=$1 AND NOT i.simulada AND m.estado='VALIDADAS'
      GROUP BY i.motocicleta_id)
    SELECT (SELECT count(*)::int FROM primeros) AS primeros_intentos,
      (SELECT avg((calidad='APROBADA' AND NOT discrepancia)::int)::float FROM primeros) AS aprobacion_primer_intento,
      (SELECT avg(minutos)::float FROM tiempos) AS minutos_por_moto`, [req.usuario.concesionario_id]);
  res.json(r);
});

// Fecha ordenable como texto (yyyy-mm-dd hh:mm) en hora de Colombia.
function fechaExcel(d: Date | string | null) {
  if (!d) return '';
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date(d)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour === '24' ? '00' : p.hour}:${p.minute}`;
}

/** Inventario en Excel para cotejar con el físico: se eligen las motos en el listado y se exportan solo esas.
 *  El alcance por rol se mantiene aunque lleguen ids ajenos: el operario nunca exporta lo que no ve. */
motos.post('/exportar.xlsx', permitir('admin', 'operario', 'jefe'), async (req, res) => {
  const a = await alcance(req.usuario);
  const { ids } = z.object({ ids: z.array(z.string().uuid()).max(500).optional() }).parse(req.body ?? {});
  let sql = `SELECT m.*, c.nombre AS cliente_nombre, o.nombre AS operario_nombre
    FROM motocicletas m LEFT JOIN usuarios c ON c.id=m.cliente_id JOIN usuarios o ON o.id=m.operario_id
    WHERE ${a.sql}`;
  const params: unknown[] = [...a.p];
  if (ids?.length) { params.push(ids); sql += ` AND m.id = ANY($${params.length}::uuid[])`; }
  const filas = await q(`${sql} ORDER BY m.creado_en DESC`, params);
  // El formato del libro físico de control: mismas columnas y orden para el cotejo del patio.
  // Las columnas de verificación y la lista de chequeo salen en blanco: se marcan a mano al imprimir.
  const libro = new ExcelJS.Workbook();
  const hoja = libro.addWorksheet('Inventario');
  hoja.columns = [
    { key: 'chasis', width: 22 },      // NO. CHASIS
    { key: 'motor', width: 20 },       // NO. MOTOR
    { key: 'modelo', width: 14 },      // TIPO DE MOTO
    { key: 'factura', width: 13 },     // NO. FACTURA DE VTA
    { key: 'ffactura', width: 12 },    // FECHA DE FACTURA
    { key: 'vimpronta', width: 10 },   // VERIFICACIÓN IMPRONTAS
    { key: 'espejos', width: 7 },
    { key: 'llaves', width: 7 },
    { key: 'bateria', width: 8 },
    { key: 'mgarantia', width: 9 },
    { key: 'mpropietario', width: 9 },
    { key: 'manifiesto', width: 10 },
    { key: 'fregistro', width: 17 },   // trazabilidad: cuándo y quién registró
    { key: 'operario', width: 26 },
  ];
  // Encabezado del documento, como en el libro: título y fecha de elaboración.
  hoja.mergeCells('A1:N1');
  hoja.getCell('A1').value = 'REGISTRO DE MOTOCICLETAS — SUMOTO S.A.';
  hoja.getCell('A1').font = { bold: true, size: 13 };
  hoja.mergeCells('A2:N2');
  hoja.getCell('A2').value = `FECHA DE ELABORACIÓN: ${fechaExcel(new Date())}`;
  hoja.getCell('A2').font = { size: 10 };
  const cabeceras = ['NO. CHASIS', 'NO. MOTOR', 'TIPO DE MOTO', 'NO. FACTURA DE VTA', 'FECHA DE FACTURA', 'VERIFICACIÓN IMPRONTAS', 'ESPEJOS', 'LLAVES', 'BATERÍA', 'MANUAL GARANTÍA', 'MANUAL PROPIETARIO', 'MANIFIESTO', 'FECHA DE REGISTRO', 'REGISTRADA POR'];
  const filaCab = hoja.getRow(3);
  cabeceras.forEach((c, i) => { filaCab.getCell(i + 1).value = c; });
  filaCab.height = 78;
  const borde = { top: { style: 'thin' as const }, left: { style: 'thin' as const }, bottom: { style: 'thin' as const }, right: { style: 'thin' as const } };
  filaCab.eachCell((celda, n) => {
    celda.font = { bold: true, size: 8 };
    celda.border = borde;
    celda.alignment = n <= 3 || n >= 13
      ? { horizontal: 'center', vertical: 'middle', wrapText: true }
      : { horizontal: 'center', vertical: 'bottom', textRotation: 90, wrapText: true };
  });
  for (const m of filas) {
    const fila = hoja.addRow({
      chasis: m.numero_chasis ?? '', motor: m.numero_motor ?? '',
      modelo: [m.marca, m.modelo].filter(Boolean).join(' '),
      factura: m.factura_numero ?? '', ffactura: '', vimpronta: '',
      espejos: '', llaves: '', bateria: '', mgarantia: '', mpropietario: '',
      manifiesto: m.manifiesto_numero ?? '',
      fregistro: fechaExcel(m.creado_en), operario: m.operario_nombre ?? '',
    });
    fila.height = 30; // alto suficiente para pegar la cinta de la impronta al imprimir
    fila.eachCell((celda) => {
      celda.border = borde;
      celda.alignment = { horizontal: 'center', vertical: 'middle' };
      celda.font = { size: 9 };
    });
  }
  const buf = Buffer.from(await libro.xlsx.writeBuffer());
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="inventario-motos-${fechaExcel(new Date()).slice(0, 10)}.xlsx"`);
  res.send(buf);
});

// Los números son opcionales de entrada: cadena vacía (formulario multipart) cuenta como no digitado.
const opcional = <T extends z.ZodTypeAny>(e: T) => z.preprocess((v) => (v === '' || v == null ? undefined : v), e.optional());
// Obligatorio es al menos uno de los números con su foto: el chasis normalmente, pero hay motos
// cuyo carenado tapa el estampado del marco y entonces el registro queda solo con el motor.
// El VIN casi siempre es el mismo número del chasis: si viene vacío se copia de él (o del motor).
const Moto = z.object({
  vin: opcional(z.string().transform(normalizar).pipe(z.string().min(5).max(25))),
  numero_chasis: opcional(z.string().transform(normalizar).pipe(z.string().min(5).max(25))),
  numero_motor: opcional(z.string().transform(normalizar).pipe(z.string().min(5).max(25))),
  marca: opcional(z.string().trim().min(1)), modelo: z.string().trim().min(1), color: opcional(z.string().trim().min(1)),
  placa: z.string().trim().toUpperCase().max(8).optional(),
  factura_numero: opcional(z.string().trim().min(1)), manifiesto_numero: z.string().trim().optional(),
  // El formulario multipart envía '' cuando no hay cliente: se trata como ausente.
  cliente_id: opcional(z.string().uuid()),
  captura_chasis: opcional(z.string().uuid()), captura_motor: opcional(z.string().uuid()),
  tomada_en: z.coerce.date().optional(),
});

async function validarCliente(u: Usuario, id?: string | null) {
  if (!id) return;
  const [c] = await q("SELECT 1 FROM usuarios WHERE id=$1 AND rol='cliente' AND concesionario_id=$2", [id, u.concesionario_id]);
  if (!c) throw new ErrorHttp(400, 'El cliente seleccionado no existe.');
}

const subir = multer({ storage: multer.memoryStorage(), limits: { fileSize: 12 * 1024 * 1024, files: 2, fields: 20 } });
const aJpeg = (b: Buffer) => sharp(b, { limitInputPixels: 40_000_000 }).rotate().resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 90 }).toBuffer();

// El OCR es costoso en CPU: se acota la lectura en vivo para que un equipo no monopolice el servidor.
const limiteLectura = rateLimit({ windowMs: 60_000, limit: 30, message: { error: 'Demasiadas lecturas seguidas. Espere un momento y reintente.' } });

/** Lectura en vivo durante el registro: no guarda nada, solo informa lo que el OCR ve. */
motos.post('/lectura', permitir('admin', 'operario', 'jefe'), limiteLectura, subir.fields([{ name: 'foto', maxCount: 1 }]), async (req, res) => {
  const d = z.object({ tipo: z.enum(TIPOS) }).parse(req.body);
  const archivos = req.files as Record<string, Express.Multer.File[]> | undefined;
  const archivo = archivos?.foto?.[0];
  if (!archivo) throw new ErrorHttp(400, 'Falta la foto.');
  let foto: Buffer;
  try { foto = await aJpeg(archivo.buffer); }
  catch { throw new ErrorHttp(400, 'El archivo no es una imagen válida.'); }
  const local = await revisarCalidad(foto);
  if (local.problemas.length) return void res.json({ numero: '', legible: false, confianza: 0, problemas: local.problemas });
  // La lectura es un atajo, nunca un candado: si nube y respaldo fallan a la vez, el asesor
  // digita el número a mano — no hay error que lo detenga en el patio.
  try {
    const lectura = await leerImpronta(foto, d.tipo, null);
    res.json({ numero: normalizar(lectura.numero), legible: lectura.legible, confianza: lectura.confianza, problemas: [] });
  } catch (e) {
    console.error('Visión IA: lectura en vivo sin servicio —', (e as Error).message);
    res.json({ numero: '', legible: false, confianza: 0, problemas: [], sinServicio: true });
  }
});

/** El jefe comercial verifica las motos recibidas en el cotejo y las marca validadas.
 *  Solo pasan las que están en RECIBIDA: una PENDIENTE tiene la foto rechazada y primero hay que retomar. */
motos.post('/validar', permitir('admin', 'jefe'), async (req, res) => {
  const { ids } = z.object({ ids: z.array(z.string().uuid()).min(1).max(500) }).parse(req.body);
  const a = await alcance(req.usuario, 2);
  const validadas = await tx(async (c) => {
    const { rows } = await c.query(
      `UPDATE motocicletas m SET estado='VALIDADAS' WHERE m.id=ANY($1::uuid[]) AND m.estado='RECIBIDA' AND ${a.sql} RETURNING m.id`,
      [[...new Set(ids)], ...a.p]);
    for (const m of rows) await historial(c, m.id, req.usuario.id, 'VALIDADA', 'Verificada por el jefe en el cotejo de inventario');
    return rows.length;
  });
  res.json({ validadas });
});

/** Cotejo de inventario: se suben uno o más Excel (.xlsx) con chasis y el sistema cruza contra lo registrado.
 *  Reporta lo que falta en el sistema, lo que falta en el archivo y las lecturas parecidas que no coinciden. */
const subirExcel = multer({ storage: multer.memoryStorage(), limits: { fileSize: 12 * 1024 * 1024, files: 5 } });

/** Distancia de edición acotada a 2: suficiente para detectar un carácter mal leído o digitado. */
function distancia(a: string, b: string): number {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let mejor = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      mejor = Math.min(mejor, cur[j]);
    }
    if (mejor > 2) return 3;
    prev = cur;
  }
  return prev[b.length];
}

/** Los anexos del cotejo ya analizados: cada archivo con su tipo reconocido (2540, 2563, family u otro). */
async function leerAnexos(archivos: Express.Multer.File[]): Promise<DocAnalisis[]> {
  const docs: DocAnalisis[] = [];
  for (const f of archivos) {
    try { docs.push(await analizarDocumento(f.buffer, f.originalname)); }
    catch { throw new ErrorHttp(400, `El archivo ${f.originalname} no se pudo leer. Guárdelo como .xlsx e intente de nuevo.`); }
  }
  return docs;
}

/** La selección llega como campos repetidos `ids` en el multipart; puede ser uno, varios o ninguno. */
function idsDelBody(body: unknown): string[] {
  const crudo = (body as Record<string, unknown>)?.ids;
  const lista = Array.isArray(crudo) ? crudo : crudo ? [crudo] : [];
  return lista.filter((x): x is string => typeof x === 'string' && z.string().uuid().safeParse(x).success);
}

/** Las motos que entran al cruce: las seleccionadas en la página cuando llegan ids;
 *  sin selección (uso directo del API) se mantiene el alcance completo filtrable por marca. */
async function motosDelCotejo(u: Usuario, ids: string[], marca?: string) {
  const a = await alcance(u);
  let sql = `SELECT m.id,m.numero_chasis,m.numero_motor,m.marca,m.modelo,m.vin,m.creado_en,m.estado,o.nombre AS operario_nombre
    FROM motocicletas m JOIN usuarios o ON o.id=m.operario_id WHERE ${a.sql} AND m.estado<>'VENDIDA'`;
  const p = [...a.p];
  if (ids.length) {
    // La selección nunca amplía el alcance: ids ajenos simplemente no cruzan.
    p.push(ids);
    sql += ` AND m.id = ANY($${p.length}::uuid[])`;
  } else if (marca) {
    // Si el inventario es de una marca madre, cruzan también las motos anotadas con sus submarcas.
    p.push(marcasEfectivas([marca]));
    sql += ` AND lower(trim(m.marca)) = ANY($${p.length}::text[])`;
  }
  return q(sql, p);
}

motos.post('/cotejar', permitir('admin', 'operario', 'jefe'), subirExcel.array('archivos', 5), async (req, res) => {
  const archivos = req.files as Express.Multer.File[] | undefined;
  if (!archivos?.length) throw new ErrorHttp(400, 'Adjunte al menos un archivo Excel (.xlsx).');
  // Un inventario físico es de una sola marca: si llega, el cruce se acota a ella.
  // Sin ella las otras marcas del jefe saldrían todas como "faltan en el archivo". Es un filtro
  // adicional sobre el alcance — nunca lo amplía: una marca fuera del territorio del jefe da conjunto vacío.
  const { marca } = z.object({ marca: z.string().trim().min(1).max(60).optional() }).parse(req.body ?? {});
  const docs = await leerAnexos(archivos);
  const leidas = docs.flatMap((d) => d.filas);
  // Un chasis repetido dentro de los archivos cuenta una sola vez (se queda la primera aparición).
  const vistos = new Map<string, FilaDoc>();
  for (const f of leidas) if (!vistos.has(f.chasis)) vistos.set(f.chasis, f);

  const registradas = await motosDelCotejo(req.usuario, idsDelBody(req.body), marca);
  const enSistema = new Map<string, { modelo: string; vin: string; operario: string; fecha: string; estado: string }>();
  for (const m of registradas) {
    const n = normalizar(m.numero_chasis ?? '');
    if (n && !enSistema.has(n)) enSistema.set(n, { modelo: m.modelo ?? '', vin: m.vin, operario: m.operario_nombre, fecha: fechaExcel(m.creado_en), estado: m.estado });
  }

  const faltanEnSistema: { chasis: string; modelo: string; archivo: string }[] = [];
  const noCoinciden: { chasis: string; modeloArchivo: string; modeloSistema: string }[] = [];
  const parecidos: { chasisArchivo: string; chasisSistema: string; archivo: string }[] = [];
  const simplifica = (t: string) => t.toLowerCase().replace(/[^a-z0-9ñ]/g, '');
  for (const [chasis, f] of vistos) {
    const reg = enSistema.get(chasis);
    if (reg) {
      if (f.modelo && reg.modelo && simplifica(f.modelo) !== simplifica(reg.modelo)) {
        noCoinciden.push({ chasis, modeloArchivo: f.modelo, modeloSistema: reg.modelo });
      }
      continue;
    }
    // ¿Será el mismo vehículo con un carácter mal leído o digitado? Sale en la lista de parecidos
    // en vez de la de faltantes: hay que verificarlo físicamente antes de radicarlo como nuevo.
    let parecido = false;
    for (const [candidato] of enSistema) {
      if (distancia(chasis, candidato) <= 2) { parecidos.push({ chasisArchivo: chasis, chasisSistema: candidato, archivo: f.archivo }); parecido = true; break; }
    }
    if (!parecido) faltanEnSistema.push({ chasis, modelo: f.modelo, archivo: f.archivo });
  }
  // La moto que aparece en el 2563 ya fue vendida: la factura es la prueba final y no hay
  // nada que verificar físicamente — pasa a VENDIDA sea cual sea su estado. Cruza por chasis
  // y, cuando no coincide, por el número de motor (las carenadas solo tienen esa evidencia).
  const en2563 = new Map<string, FilaDoc>();
  const motores2563 = new Map<string, FilaDoc>();
  for (const d of docs) {
    if (d.tipo !== '2563') continue;
    for (const f of d.filas) {
      if (!en2563.has(f.chasis)) en2563.set(f.chasis, f);
      const mot = normalizar(f.datos['Motor'] ?? '');
      if (mot && !motores2563.has(mot)) motores2563.set(mot, f);
    }
  }
  const vendidas: { chasis: string; factura: string; cliente: string }[] = [];
  const porMarcar: { id: string; chasis: string; factura: string; cliente: string }[] = [];
  for (const m of registradas) {
    const nc = normalizar(m.numero_chasis ?? '');
    const nm = normalizar(m.numero_motor ?? '');
    const fila = (nc && en2563.get(nc)) || (nm ? motores2563.get(nm) : undefined);
    if (fila) porMarcar.push({ id: m.id, chasis: nc || nm, factura: fila.datos['Factura'] ?? '', cliente: fila.datos['Cliente'] ?? '' });
  }
  if (porMarcar.length) {
    await tx(async (c) => {
      for (const v of porMarcar) {
        const r = await c.query(`UPDATE motocicletas SET estado='VENDIDA' WHERE id=$1 AND estado<>'VENDIDA'`, [v.id]);
        if (r.rowCount) await historial(c, v.id, req.usuario.id, 'VENDIDA', `Aparece en el 2563 del cotejo${v.factura ? `, factura ${v.factura}` : ''}`);
      }
    });
    for (const v of porMarcar) vendidas.push({ chasis: v.chasis, factura: v.factura, cliente: v.cliente });
  }

  // Lo registrado que no sale en el anexo se reparte por la evidencia física, que es lo que manda:
  // - faltanEnArchivo: nadie la verificó en el patio y el anexo tampoco la respalda — máxima
  //   prioridad, hay que salir a buscarla.
  // - verificadasSinAnexo: el jefe ya la validó físicamente en la aplicación, así que la moto
  //   está; lo que falla es el papel del anexo — observación leve, después de las urgentes.
  const faltantes = [...enSistema.entries()].filter(([c]) => !vistos.has(c));
  const faltanEnArchivo = faltantes.filter(([, m]) => m.estado !== 'VALIDADAS').map(([chasis, m]) => ({ chasis, ...m }));
  const verificadasSinAnexo = faltantes.filter(([, m]) => m.estado === 'VALIDADAS').map(([chasis, m]) => ({ chasis, ...m }));

  res.json({
    archivos: archivos.length, filasLeidas: leidas.length,
    enArchivo: vistos.size, enSistema: enSistema.size,
    coinciden: vistos.size - faltanEnSistema.length - parecidos.length,
    faltanEnSistema, faltanEnArchivo, verificadasSinAnexo, noCoinciden, parecidos, vendidas,
    documentos: docs.map((d) => ({ archivo: d.archivo, tipo: d.tipo, filas: d.filas.length })),
  });
});

/** El cotejo en Excel: una hoja por tipo de documento cargado (app/2563, app/2540, app/family).
 *  Cada hoja es el cruce completo —las motos seleccionadas en la app contra las filas del documento—
 *  con los datos propios de cada uno: la factura MTE del 2563, la bodega del 2540, la remisión del family. */
motos.post('/cotejar/exportar.xlsx', permitir('admin', 'operario', 'jefe'), subirExcel.array('archivos', 5), async (req, res) => {
  const archivos = req.files as Express.Multer.File[] | undefined;
  if (!archivos?.length) throw new ErrorHttp(400, 'Adjunte al menos un archivo Excel (.xlsx).');
  const { marca } = z.object({ marca: z.string().trim().min(1).max(60).optional() }).parse(req.body ?? {});
  const docs = await leerAnexos(archivos);
  const registradas = await motosDelCotejo(req.usuario, idsDelBody(req.body), marca);

  // Las motos de la selección por chasis normalizado, como en el cruce en pantalla.
  const enSistema = new Map<string, { modelo: string; estado: string; operario: string }>();
  for (const m of registradas) {
    const n = normalizar(m.numero_chasis ?? '');
    if (n && !enSistema.has(n)) enSistema.set(n, { modelo: [m.marca, m.modelo].filter(Boolean).join(' '), estado: m.estado, operario: m.operario_nombre });
  }

  // Las filas de los anexos se agrupan por tipo: un chasis repetido dentro del mismo documento cuenta una vez.
  const porTipo = new Map<string, Map<string, FilaDoc>>();
  for (const d of docs) {
    if (!porTipo.has(d.tipo)) porTipo.set(d.tipo, new Map());
    const grupo = porTipo.get(d.tipo)!;
    for (const f of d.filas) if (!grupo.has(f.chasis)) grupo.set(f.chasis, f);
  }

  const ordenTipos = ['2540', '2563', 'family', 'otro'];
  const nombreHoja: Record<string, string> = { '2540': 'App vs 2540', '2563': 'App vs 2563', family: 'App vs family', otro: 'App vs otros anexos' };
  // Los datos propios que se traen del documento, en el orden en que salen en la hoja.
  const extrasPorTipo: Record<string, string[]> = {
    '2540': ['Marca', 'Línea', 'Bodega', 'Color', 'Motor'],
    '2563': ['Factura', 'Tipo documento', 'Fecha factura', 'Cliente', 'Vendedor', 'Motor'],
    family: ['Remisión', 'Fecha remisión', 'Razón social', 'Motor'],
    otro: [],
  };

  const libro = new ExcelJS.Workbook();
  const borde = { top: { style: 'thin' as const }, left: { style: 'thin' as const }, bottom: { style: 'thin' as const }, right: { style: 'thin' as const } };
  for (const tipo of ordenTipos) {
    const grupo = porTipo.get(tipo);
    if (!grupo) continue;
    const extras = extrasPorTipo[tipo];
    const hoja = libro.addWorksheet(nombreHoja[tipo]);
    const cabeceras = ['NO. CHASIS', 'EN LA APP', 'TIPO DE MOTO', 'ESTADO EN LA APP', 'REGISTRADA POR', 'EN EL DOCUMENTO', ...extras.map((x) => x.toUpperCase()), ...(tipo === 'otro' ? ['ARCHIVO'] : [])];
    hoja.columns = [
      { width: 22 }, { width: 9 }, { width: 20 }, { width: 13 }, { width: 24 }, { width: 12 },
      ...extras.map(() => ({ width: 20 })), ...(tipo === 'otro' ? [{ width: 26 }] : []),
    ];
    const filaCab = hoja.getRow(1);
    cabeceras.forEach((c, i) => { filaCab.getCell(i + 1).value = c; });
    filaCab.eachCell((celda) => {
      celda.font = { bold: true, size: 9 };
      celda.border = borde;
      celda.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    });

    // Unión completa: cada chasis una sola fila, esté en la app, en el documento o en ambos.
    // Primero las diferencias (solo de un lado), después las coincidencias: el hallazgo salta a la vista.
    const claves = new Set([...enSistema.keys(), ...grupo.keys()]);
    const filas = [...claves].map((chasis) => {
      const app = enSistema.get(chasis);
      const doc = grupo.get(chasis);
      return { chasis, app, doc, diferencia: !app || !doc };
    }).sort((a, b) => Number(b.diferencia) - Number(a.diferencia) || a.chasis.localeCompare(b.chasis));

    for (const f of filas) {
      const fila = hoja.addRow([
        f.chasis,
        f.app ? 'SÍ' : 'NO',
        f.app?.modelo ?? '',
        f.app?.estado ?? '',
        f.app?.operario ?? '',
        f.doc ? 'SÍ' : 'NO',
        ...extras.map((x) => f.doc?.datos[x] ?? ''),
        ...(tipo === 'otro' ? [f.doc?.archivo ?? ''] : []),
      ]);
      fila.eachCell((celda) => {
        celda.border = borde;
        celda.font = { size: 9 };
        celda.alignment = { horizontal: 'center', vertical: 'middle' };
      });
      // Las diferencias se marcan en amarillo para encontrarlas rápido en el papel.
      if (f.diferencia) fila.eachCell((celda) => { celda.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF2CC' } }; });
    }
  }

  const buf = Buffer.from(await libro.xlsx.writeBuffer());
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="cotejo-${fechaExcel(new Date()).slice(0, 10)}.xlsx"`);
  res.send(buf);
});

/** Registro con cámara: llegan los datos ya confirmados por el asesor y las fotos en una sola petición.
 *  La del chasis es la normal; si el carenado la imposibilita, basta la del motor — pero al menos una va. */
motos.post('/', permitir('admin', 'operario', 'jefe'), subir.fields([{ name: 'foto_chasis', maxCount: 1 }, { name: 'foto_motor', maxCount: 1 }]), async (req, res) => {
  const d = Moto.parse(req.body);
  await validarCliente(req.usuario, d.cliente_id);
  // Un chasis solo se registra una vez: el primer registro manda y el duplicado se descarta.
  // Lo mismo con el motor — de una carenada es el único número que la identifica.
  if (d.numero_chasis) {
    const [yaExiste] = await q('SELECT 1 FROM motocicletas WHERE concesionario_id=$1 AND numero_chasis=$2', [req.usuario.concesionario_id, d.numero_chasis]);
    if (yaExiste) throw new ErrorHttp(409, 'Ese chasis ya fue registrado anteriormente. Se conserva el registro original.');
  }
  if (d.numero_motor) {
    const [motorYaExiste] = await q('SELECT 1 FROM motocicletas WHERE concesionario_id=$1 AND numero_motor=$2', [req.usuario.concesionario_id, d.numero_motor]);
    if (motorYaExiste) throw new ErrorHttp(409, 'Ese motor ya fue registrado anteriormente. Se conserva el registro original.');
  }
  // Quien tiene marcas asignadas (asesor o jefe comercial) solo registra esas; el maestro no tiene restricción.
  if (d.marca && req.usuario.marcas?.length) {
    const permitida = marcasEfectivas(req.usuario.marcas).includes(d.marca.toLowerCase());
    if (!permitida) throw new ErrorHttp(400, `La marca ${d.marca} no está entre sus marcas asignadas (${req.usuario.marcas.join(', ')}).`);
  }
  const archivos = req.files as Record<string, Express.Multer.File[]> | undefined;
  const crudo = { CHASIS: archivos?.foto_chasis?.[0], MOTOR: archivos?.foto_motor?.[0] } as const;
  if (!crudo.CHASIS && !crudo.MOTOR) throw new ErrorHttp(400, 'Adjunte al menos una foto: la del chasis o, si el carenado la imposibilita, la del motor.');
  if (crudo.CHASIS && (!d.numero_chasis || !d.captura_chasis)) throw new ErrorHttp(400, 'Si adjunta la foto del chasis, confirme su número.');
  if (crudo.MOTOR && (!d.numero_motor || !d.captura_motor)) throw new ErrorHttp(400, 'Si adjunta la foto del motor, confirme su número.');

  const fotos: Partial<Record<'CHASIS' | 'MOTOR', Buffer>> = {};
  try {
    if (crudo.CHASIS) fotos.CHASIS = await aJpeg(crudo.CHASIS.buffer);
    if (crudo.MOTOR) fotos.MOTOR = await aJpeg(crudo.MOTOR.buffer);
  } catch { throw new ErrorHttp(400, 'Alguna foto no es una imagen válida.'); }

  // Solo se crean improntas de las fotos recibidas: sin foto del chasis el registro queda con el puro motor.
  const capturas = {} as Record<'CHASIS' | 'MOTOR', { captura: string; numero: string; foto: Buffer } | undefined>;
  if (fotos.CHASIS) capturas.CHASIS = { captura: d.captura_chasis!, numero: d.numero_chasis!, foto: fotos.CHASIS };
  if (fotos.MOTOR) capturas.MOTOR = { captura: d.captura_motor!, numero: d.numero_motor!, foto: fotos.MOTOR };
  let id: string;
  try {
    id = await tx(async (c) => {
      const { rows } = await c.query(`INSERT INTO motocicletas (concesionario_id,operario_id,vin,numero_chasis,numero_motor,marca,modelo,color,placa,factura_numero,manifiesto_numero,cliente_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
        [req.usuario.concesionario_id, req.usuario.id, d.vin ?? d.numero_chasis ?? d.numero_motor, d.numero_chasis ?? null, d.numero_motor ?? null, d.marca ?? null, d.modelo ?? null, d.color ?? null, d.placa || null, d.factura_numero ?? null, d.manifiesto_numero || null, d.cliente_id || null]);
      const moto = rows[0].id;
      await historial(c, moto, req.usuario.id, 'MOTO_RECIBIDA', d.factura_numero ? `Factura ${d.factura_numero}` : 'Sin factura registrada');
      for (const tipo of TIPOS) {
        const cap = capturas[tipo];
        if (!cap) continue;
        const local = await revisarCalidad(cap.foto);
        const calidad = local.problemas.length ? 'RECHAZADA' : 'APROBADA';
        const base = `${req.usuario.concesionario_id}/${moto}/${cap.captura}`;
        await guardar(`${base}-numero.jpg`, cap.foto);
        // El número lo confirma el asesor en el formulario: no hay OCR que comparar ni discrepancia posible.
        const { rows: [i] } = await c.query(`INSERT INTO improntas (captura_id,motocicleta_id,usuario_id,tipo,numero_esperado,numero_extraido,foto_key,
            calidad,confianza_ocr,discrepancia,motivo_rechazo,requiere_retoma,vigente,simulada,ia_raw,tomada_en)
          VALUES ($1,$2,$3,$4,NULL,$5,$6,$7,1,false,$8,$9,true,$10,$11,LEAST($12::timestamptz, now())) RETURNING id`,
          [cap.captura, moto, req.usuario.id, tipo, cap.numero, `${base}-numero.jpg`,
           calidad, local.problemas.join(' ') || null, calidad === 'RECHAZADA',
           config.VISION_PROVIDER === 'simulado', JSON.stringify({ local, confirmado_por_asesor: true }), d.tomada_en ?? new Date()]);
        await historial(c, moto, req.usuario.id, 'CAPTURA', `${tipo}. ${local.problemas.join(' ') || `Registrado: ${cap.numero}`}`, i.id);
      }
      await recalcular(c, moto, req.usuario.id);
      return moto;
    });
  } catch (e) {
    if ((e as pg.DatabaseError).code === '23505') throw new ErrorHttp(409, 'Ya existe una moto registrada con ese VIN.');
    throw e;
  }
  res.status(201).json({ id });
});

/** Edición de los datos del registro. El asesor solo las motos que creó; el jefe, las de sus marcas.
 *  El chasis y el motor no se editan a mano: se corrigen con una retoma (la foto manda). */
motos.patch('/:id', permitir('admin', 'operario', 'jefe'), async (req, res) => {
  const m = await motoVisible(req.usuario, req.params.id as string);
  const d = z.object({
    vin: z.string().optional(), marca: z.string().optional(), modelo: z.string().optional(), color: z.string().optional(),
    placa: z.string().optional(), factura_numero: z.string().optional(), manifiesto_numero: z.string().optional(),
    cliente_id: z.preprocess((v) => (v === '' ? null : v), z.string().uuid().nullable().optional()),
  }).parse(req.body);
  // Texto vacío significa borrar el dato; la ausencia de la clave significa no tocarlo.
  const limpio: Record<string, string | null> = {};
  const texto = (v?: string) => (v === undefined ? undefined : v.trim() || null);
  for (const k of ['marca', 'modelo', 'color', 'factura_numero', 'manifiesto_numero'] as const) {
    const v = texto(d[k]); if (v !== undefined) limpio[k] = v;
  }
  if (d.placa !== undefined) limpio.placa = d.placa.trim().toUpperCase().slice(0, 8) || null;
  if (d.vin !== undefined) {
    // El VIN es obligatorio en la base: no se puede vaciar, solo corregir por otro.
    const v = normalizar(d.vin);
    if (v.length < 5 || v.length > 25) throw new ErrorHttp(400, 'El VIN debe tener entre 5 y 25 caracteres.');
    limpio.vin = v;
  }
  if (limpio.marca && req.usuario.marcas?.length) {
    const permitida = marcasEfectivas(req.usuario.marcas).includes(limpio.marca.toLowerCase());
    if (!permitida) throw new ErrorHttp(400, `La marca ${limpio.marca} no está entre sus marcas asignadas (${req.usuario.marcas.join(', ')}).`);
  }
  if (d.cliente_id !== undefined) {
    if (d.cliente_id) await validarCliente(req.usuario, d.cliente_id);
    limpio.cliente_id = d.cliente_id || null;
  }
  const claves = Object.keys(limpio);
  if (!claves.length) throw new ErrorHttp(400, 'No llegó ningún cambio.');
  const asignaciones = claves.map((k, i) => `${k}=$${i + 2}`).join(',');
  const valores = claves.map((k) => limpio[k]);
  try {
    await tx(async (c) => {
      const r = await c.query(`UPDATE motocicletas SET ${asignaciones} WHERE id=$1`, [m.id, ...valores]);
      if (!r.rowCount) throw new ErrorHttp(404, 'Motocicleta no encontrada.');
      const cambios = claves.map((k) => `${k}: ${m[k] ?? '—'} → ${limpio[k] ?? '—'}`).join('; ');
      await historial(c, m.id, req.usuario.id, 'DATOS_EDITADOS', cambios);
    });
  } catch (e) {
    if ((e as pg.DatabaseError).code === '23505') throw new ErrorHttp(409, 'Ya existe una moto registrada con ese VIN.');
    throw e;
  }
  res.status(204).end();
});

motos.get('/:id', async (req, res) => {
  const m = await motoVisible(req.usuario, req.params.id);
  const interno = req.usuario.rol !== 'cliente';
  // El cliente ve solo las improntas vigentes, sin datos internos de auditoría ni de IA.
  const improntas = await q(`SELECT i.id,i.tipo,i.numero_esperado,i.numero_extraido,i.calidad,i.confianza_ocr::float,i.discrepancia,
      i.motivo_rechazo,i.requiere_retoma,i.vigente,i.simulada,i.tomada_en,(i.foto_contexto_key IS NOT NULL) AS tiene_contexto,u.nombre AS tomada_por
    FROM improntas i JOIN usuarios u ON u.id=i.usuario_id
    WHERE i.motocicleta_id=$1 ${interno ? '' : 'AND i.vigente'} ORDER BY i.creado_en DESC`, [m.id]);
  const eventos = interno
    ? await q(`SELECT h.id,h.accion,h.detalle,h.fecha,u.nombre AS usuario FROM improntas_historial h
        JOIN usuarios u ON u.id=h.usuario_id WHERE h.motocicleta_id=$1 ORDER BY h.id DESC`, [m.id])
    : [];
  res.json({ ...m, improntas, historial: eventos });
});

motos.patch('/:id/cliente', permitir('admin', 'operario', 'jefe'), async (req, res) => {
  const m = await motoVisible(req.usuario, req.params.id as string);
  const { cliente_id } = z.object({ cliente_id: z.string().uuid() }).parse(req.body);
  await validarCliente(req.usuario, cliente_id);
  await tx(async (c) => {
    await c.query('UPDATE motocicletas SET cliente_id=$1 WHERE id=$2', [cliente_id, m.id]);
    await historial(c, m.id, req.usuario.id, 'CLIENTE_ASIGNADO');
  });
  res.status(204).end();
});

motos.post('/:id/improntas', permitir('admin', 'operario', 'jefe'), subir.fields([{ name: 'foto', maxCount: 1 }, { name: 'contexto', maxCount: 1 }]), async (req, res) => {
  const m = await motoVisible(req.usuario, req.params.id as string);
  const d = z.object({ tipo: z.enum(TIPOS), captura_id: z.string().uuid(), tomada_en: z.coerce.date().optional() }).parse(req.body);
  const archivos = req.files as Record<string, Express.Multer.File[]> | undefined;
  const macro = archivos?.foto?.[0];
  if (!macro) throw new ErrorHttp(400, 'Falta la foto del número.');

  const previa = await q('SELECT id,calidad,discrepancia,motivo_rechazo,motocicleta_id FROM improntas WHERE captura_id=$1', [d.captura_id]);
  if (previa[0]) {
    if (previa[0].motocicleta_id !== m.id) throw new ErrorHttp(409, 'Identificador de captura repetido.');
    return void res.json(previa[0]); // reintento de la cola sin conexión
  }

  let foto: Buffer;
  try { foto = await aJpeg(macro.buffer); }
  catch { throw new ErrorHttp(400, 'El archivo no es una imagen válida.'); }

  // Ningún número se compara con la factura: la foto define lo registrado, en chasis y en motor.
  const esperado: string | null = null;
  const local = await revisarCalidad(foto);
  const motivos = [...local.problemas];
  let lectura: Lectura | null = null;
  if (!motivos.length) {
    try { lectura = await leerImpronta(foto, d.tipo, esperado); }
    catch (e) {
      console.error('Visión IA:', (e as Error).message);
      throw new ErrorHttp(503, 'El servicio de lectura no respondió. Reintente en unos segundos.');
    }
    // La confianza del OCR local (Tesseract) es mucho más baja que la de un modelo de nube aunque
    // lea bien — y una lectura puede venir del respaldo local aunque el proveedor configurado sea la nube.
    const lecturaEsLocal = config.VISION_PROVIDER === 'local' || lectura.observacion === 'OCR local';
    const umbral = lecturaEsLocal ? 0.4 : config.CONFIANZA_MINIMA;
    if (!lectura.legible) motivos.push('El número no es legible.');
    if (!lectura.completo) motivos.push('El número aparece incompleto.');
    if (lectura.confianza < umbral) motivos.push(`Confianza de lectura ${Math.round(lectura.confianza * 100)} %, menor a la mínima.`);
    if (normalizar(lectura.numero).length < 5) motivos.push('No se leyó un número válido.');
  }
  const calidad = motivos.length ? 'RECHAZADA' : 'APROBADA';
  const extraido = normalizar(lectura?.numero ?? '');
  const discrepancia = false;

  const base = `${m.concesionario_id}/${m.id}/${d.captura_id}`;
  await guardar(`${base}-numero.jpg`, foto);

  const nueva = await tx(async (c) => {
    // Bloquea la moto para que dos capturas simultáneas no se pisen.
    const { rows: [actual] } = await c.query('SELECT estado FROM motocicletas WHERE id=$1 FOR UPDATE', [m.id]);
    const { rows: [vig] } = await c.query('SELECT id,calidad,discrepancia FROM improntas WHERE motocicleta_id=$1 AND tipo=$2 AND vigente', [m.id, d.tipo]);
    // Un intento rechazado o discrepante queda registrado, pero no reemplaza una impronta que ya estaba bien.
    const vigenteBuena = vig && vig.calidad === 'APROBADA' && !vig.discrepancia;
    const reemplaza = !vigenteBuena || (calidad === 'APROBADA' && !discrepancia);
    if (vig && reemplaza) await c.query('UPDATE improntas SET vigente=false WHERE id=$1', [vig.id]);
    const { rows: [i] } = await c.query(`INSERT INTO improntas (captura_id,motocicleta_id,usuario_id,tipo,numero_esperado,numero_extraido,foto_key,foto_contexto_key,
        calidad,confianza_ocr,discrepancia,motivo_rechazo,requiere_retoma,vigente,simulada,ia_raw,tomada_en)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,LEAST($17::timestamptz, now()))
      RETURNING id,calidad,discrepancia,motivo_rechazo,motocicleta_id`,
      [d.captura_id, m.id, req.usuario.id, d.tipo, esperado, extraido, `${base}-numero.jpg`, null,
       calidad, lectura?.confianza ?? 0, discrepancia, motivos.join(' ') || null, calidad === 'RECHAZADA' || discrepancia, reemplaza,
       config.VISION_PROVIDER === 'simulado', JSON.stringify({ local, ia: lectura?.raw ?? null }), d.tomada_en ?? new Date()]);
    // La foto define el número: una retoma aprobada actualiza lo registrado, en chasis y en motor.
    if (calidad === 'APROBADA' && reemplaza)
      await c.query(`UPDATE motocicletas SET ${d.tipo === 'CHASIS' ? 'numero_chasis' : 'numero_motor'}=$1 WHERE id=$2`, [extraido, m.id]);
    const accion = calidad === 'RECHAZADA' ? 'RECHAZO' : vig ? 'RETOMA' : 'CAPTURA';
    const detalle = motivos.join(' ') || `Aprobada. ${d.tipo === 'CHASIS' ? 'Chasis' : 'Motor'} registrado: ${extraido}`;
    await historial(c, m.id, req.usuario.id, accion, `${d.tipo}. ${detalle}`, i.id);
    await recalcular(c, m.id, req.usuario.id);
    return i;
  });
  res.status(201).json(nueva);
});

/** Un admin puede resolver una discrepancia tras verificar físicamente, dejando el motivo. */
motos.post('/:id/improntas/:impronta/resolver', permitir('admin', 'jefe'), async (req, res) => {
  const m = await motoVisible(req.usuario, req.params.id as string);
  const { motivo } = z.object({ motivo: z.string().trim().min(10) }).parse(req.body);
  await tx(async (c) => {
    const r = await c.query(`UPDATE improntas SET discrepancia=false, requiere_retoma=false
      WHERE id=$1 AND motocicleta_id=$2 AND vigente AND discrepancia AND calidad='APROBADA' RETURNING tipo,numero_extraido,numero_esperado`,
      [z.string().uuid().parse(req.params.impronta), m.id]);
    if (!r.rowCount) throw new ErrorHttp(404, 'No hay una discrepancia vigente para resolver.');
    const i = r.rows[0];
    await historial(c, m.id, req.usuario.id, 'DISCREPANCIA_RESUELTA', `${i.tipo}: leído ${i.numero_extraido}, factura ${i.numero_esperado}. ${motivo}`, req.params.impronta as string);
    await recalcular(c, m.id, req.usuario.id);
  });
  res.status(204).end();
});

// Las fotos no tienen URL pública: se entregan solo a quien puede ver la moto.
motos.get('/:id/improntas/:impronta/:cual', async (req, res) => {
  const m = await motoVisible(req.usuario, req.params.id);
  const cual = z.enum(['numero', 'contexto']).parse(req.params.cual);
  const [i] = await q(`SELECT foto_key,foto_contexto_key FROM improntas WHERE id=$1 AND motocicleta_id=$2 ${req.usuario.rol === 'cliente' ? 'AND vigente' : ''}`,
    [z.string().uuid().parse(req.params.impronta), m.id]);
  const llave = cual === 'numero' ? i?.foto_key : i?.foto_contexto_key;
  if (!llave) throw new ErrorHttp(404, 'Foto no encontrada.');
  res.type('image/jpeg').set('Cache-Control', 'private, no-store').send(await leer(llave));
});

motos.get('/:id/expediente.pdf', permitir('admin', 'operario', 'jefe'), async (req, res) => {
  const m = await motoVisible(req.usuario, req.params.id as string);
  if (m.estado !== 'VALIDADAS') throw new ErrorHttp(409, 'El expediente se genera cuando las improntas están validadas.');
  const improntas = await q(`SELECT i.*, u.nombre AS tomada_por FROM improntas i JOIN usuarios u ON u.id=i.usuario_id
    WHERE motocicleta_id=$1 AND vigente ORDER BY tipo`, [m.id]);
  await q("INSERT INTO improntas_historial (motocicleta_id,usuario_id,accion) VALUES ($1,$2,'EXPEDIENTE_DESCARGADO')", [m.id, req.usuario.id]);
  res.type('application/pdf').attachment(`Expediente ${m.vin}.pdf`);
  await expedientePdf(m, improntas, res);
});


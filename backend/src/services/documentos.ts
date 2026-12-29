import ExcelJS from 'exceljs';
import { normalizar } from './reglas.js';

/** Los anexos del cotejo: el 2540 es el inventario de vehículos del ERP, el 2563 las vendidas
 *  (facturas MTE) y el family el reporte de despachos de Suzuki. Cualquier otro Excel con una
 *  columna de chasis igual sirve — se cruza como documento genérico. */
export type TipoDoc = '2540' | '2563' | 'family' | 'otro';

export interface FilaDoc {
  chasis: string;
  modelo: string;
  archivo: string;
  // Datos propios del documento según su tipo: factura y cliente en el 2563, bodega en el 2540, remisión en el family.
  datos: Record<string, string>;
}

export interface DocAnalisis {
  archivo: string;
  tipo: TipoDoc;
  filas: FilaDoc[];
}

// Un chasis es letras y dígitos sin separadores; exigimos al menos una letra para no confundir teléfonos o precios.
export const pareceChasis = (v: string) => {
  const n = normalizar(v);
  return n.length >= 6 && n.length <= 25 && /^[A-Z0-9]+$/.test(n) && /[A-Z]/.test(n) ? n : '';
};

const textoCelda = (v: unknown) => String(v ?? '').trim().toLowerCase();

function textoValor(v: unknown): string {
  if (v == null) return '';
  if (v instanceof Date) {
    const p = v.toISOString().slice(0, 10);
    return p;
  }
  if (typeof v === 'object' && 'result' in (v as object)) return textoValor((v as { result: unknown }).result);
  return String(v).trim();
}

/** La fila de encabezados: la primera dentro de las primeras 10 que nombre la identificación del vehículo. */
function buscarEncabezados(hoja: ExcelJS.Worksheet): { fila: number; columnas: Map<string, number> } | null {
  let encontrado: { fila: number; columnas: Map<string, number> } | null = null;
  hoja.eachRow((fila, n) => {
    if (n > 10 || encontrado) return;
    const columnas = new Map<string, number>();
    fila.eachCell((celda, col) => { const t = textoCelda(celda.value); if (t) columnas.set(t, col); });
    if (columnas.has('chasis') || columnas.has('vin') || columnas.has('motor')) encontrado = { fila: n, columnas };
  });
  return encontrado;
}

/** El tipo se reconoce por el título del reporte en las primeras filas o por la firma de sus columnas,
 *  nunca por el nombre del archivo: el usuario los guarda con nombres distintos cada vez. */
function detectarTipo(hoja: ExcelJS.Worksheet, columnas: Map<string, number>): TipoDoc {
  let cabecera = '';
  hoja.eachRow((fila, n) => { if (n <= 4) fila.eachCell((c) => { cabecera += ' ' + textoCelda(c.value); }); });
  if (cabecera.includes('2563')) return '2563';
  if (cabecera.includes('2540')) return '2540';
  if (hoja.name.toLowerCase().includes('reporte_diario_ventas')) return 'family';
  if (columnas.has('# remisión') || columnas.has('# remision')) return 'family';
  if (columnas.has('id factura') && columnas.has('tipo documento')) return '2563';
  if (columnas.has('id_cot_item') || (columnas.has('stock') && columnas.has('bodega'))) return '2540';
  return 'otro';
}

// Columnas de cada documento: la identificación y los datos que se llevan al Excel del cotejo.
const CAMPOS: Record<Exclude<TipoDoc, 'otro'>, { chasis: string[]; modelo: string[]; extras: [string, string][] }> = {
  '2540': {
    // El inventario del ERP no trae columna de chasis aparte: el VIN es el chasis.
    chasis: ['vin', 'chasis'],
    modelo: ['modelo', 'descripcion'],
    extras: [['marca', 'Marca'], ['linea', 'Línea'], ['bodega', 'Bodega'], ['color', 'Color'], ['motor', 'Motor']],
  },
  '2563': {
    chasis: ['chasis', 'vin'],
    modelo: ['modelo año', 'descripcion'],
    extras: [['número', 'Factura'], ['tipo documento', 'Tipo documento'], ['fecha', 'Fecha factura'], ['cliente', 'Cliente'], ['vendedor', 'Vendedor'], ['motor', 'Motor']],
  },
  family: {
    chasis: ['chasis'],
    modelo: ['modelo'],
    extras: [['# remisión', 'Remisión'], ['fecha remisión', 'Fecha remisión'], ['razón social', 'Razón social'], ['motor', 'Motor']],
  },
};

function tomar(fila: ExcelJS.Row, columnas: Map<string, number>, nombres: string[]): string {
  for (const nombre of nombres) {
    const col = columnas.get(nombre);
    if (col) { const v = textoValor(fila.getCell(col).value); if (v) return v; }
  }
  return '';
}

/** Extracción genérica para documentos desconocidos: encabezado explícito de chasis o, sin él,
 *  la columna con más valores con forma de chasis en las primeras filas. */
function extraerGenerico(hoja: ExcelJS.Worksheet, archivo: string): FilaDoc[] {
  let colChasis = 0, colModelo = 0, filaInicio = 1;
  hoja.eachRow((fila, n) => {
    if (n > 8 || colChasis) return;
    fila.eachCell((celda, col) => {
      const t = textoCelda(celda.value);
      if (!colChasis && t.includes('chasis')) { colChasis = col; filaInicio = n + 1; }
      if (!colModelo && (t.includes('tipo de moto') || t === 'modelo')) colModelo = col;
    });
  });
  if (!colChasis) {
    const votos = new Map<number, number>();
    hoja.eachRow((fila, n) => {
      if (n > 200) return;
      fila.eachCell((celda, col) => {
        const v = celda.value;
        if ((typeof v === 'string' || typeof v === 'number') && pareceChasis(String(v))) votos.set(col, (votos.get(col) ?? 0) + 1);
      });
    });
    const mejorColumna = [...votos.entries()].sort((a, b) => b[1] - a[1])[0];
    if (mejorColumna && mejorColumna[1] >= 2) { colChasis = mejorColumna[0]; filaInicio = 1; }
  }
  if (!colChasis) return [];
  const salida: FilaDoc[] = [];
  hoja.eachRow((fila, n) => {
    if (n < filaInicio) return;
    const crudo = fila.getCell(colChasis).value;
    if (typeof crudo !== 'string' && typeof crudo !== 'number') return;
    const chasis = pareceChasis(String(crudo));
    if (!chasis) return;
    const modelo = colModelo ? textoValor(fila.getCell(colModelo).value) : '';
    salida.push({ chasis, modelo, archivo, datos: {} });
  });
  return salida;
}

/** Analiza un anexo: reconoce su tipo y saca las filas con la identificación y los datos propios. */
export async function analizarDocumento(buffer: Buffer, archivo: string): Promise<DocAnalisis> {
  const libro = new ExcelJS.Workbook();
  await libro.xlsx.load(buffer as unknown as Parameters<ExcelJS.Workbook['xlsx']['load']>[0]);
  const salida: FilaDoc[] = [];
  let tipo: TipoDoc = 'otro';
  for (const hoja of libro.worksheets) {
    const enc = buscarEncabezados(hoja);
    if (!enc) { salida.push(...extraerGenerico(hoja, archivo)); continue; }
    const tipoHoja = detectarTipo(hoja, enc.columnas);
    if (tipoHoja === 'otro') { salida.push(...extraerGenerico(hoja, archivo)); continue; }
    tipo = tipoHoja;
    const campos = CAMPOS[tipoHoja];
    hoja.eachRow((fila, n) => {
      if (n <= enc.fila) return;
      const crudo = tomar(fila, enc.columnas, campos.chasis);
      const chasis = pareceChasis(crudo);
      if (!chasis) return;
      const datos: Record<string, string> = {};
      for (const [columna, etiqueta] of campos.extras) {
        const v = tomar(fila, enc.columnas, [columna]);
        if (v) datos[etiqueta] = v;
      }
      salida.push({ chasis, modelo: tomar(fila, enc.columnas, campos.modelo), archivo, datos });
    });
  }
  return { archivo, tipo, filas: salida };
}

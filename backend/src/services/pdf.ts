import PDFDocument from 'pdfkit';
import type { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { leer } from './storage.js';

const AZUL = '#19255b';
const fecha = (d: Date) => new Intl.DateTimeFormat('es-CO', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Bogota' }).format(d);

/** Expediente interno de soporte. Ajuste aquí cuando el organismo de tránsito entregue su formato. */
export async function expedientePdf(m: any, improntas: any[], salida: Writable) {
  const fotos = await Promise.all(improntas.map((i) => Promise.all([leer(i.foto_key), i.foto_contexto_key ? leer(i.foto_contexto_key) : null])));
  const doc = new PDFDocument({ size: 'LETTER', margin: 48 });
  doc.pipe(salida);
  doc.rect(0, 0, doc.page.width, 90).fill(AZUL);
  doc.image(fileURLToPath(new URL('../../assets/logo-blanco.png', import.meta.url)), 48, 32, { width: 190 });
  doc.fillColor(AZUL).font('Helvetica-Bold').fontSize(15).text('Expediente digital de improntas', 48, 112);
  doc.fillColor('#222').font('Helvetica').fontSize(10).moveDown(0.5);
  const vehiculo = [m.marca, m.modelo, m.color].filter(Boolean).join(', ') || 'Sin registrar';
  for (const [k, v] of [['VIN', m.vin], ['Chasis', m.numero_chasis || 'Pendiente de lectura'], ['Motor', m.numero_motor || 'Sin registrar'], ['Vehículo', vehiculo], ['Factura', m.factura_numero || 'Sin registrar'], ['Manifiesto', m.manifiesto_numero || 'Sin registrar'], ['Cliente', m.cliente_nombre || 'Sin asignar']])
    doc.text(`${k}: ${v}`);
  doc.moveDown(0.5).fontSize(8).fillColor('#555')
    .text('Documento de soporte interno. No reemplaza las improntas físicas adheridas a la factura o declaración de importación, salvo aceptación expresa del organismo de tránsito.');
  if (improntas.some((i) => i.simulada)) doc.fillColor('#b00020').font('Helvetica-Bold').fontSize(12).text('DEMOSTRACIÓN: lectura simulada. Sin validez.');

  improntas.forEach((i, n) => {
    if (doc.y > 500) doc.addPage();
    doc.moveDown().font('Helvetica-Bold').fontSize(12).fillColor(AZUL).text(`Impronta de ${i.tipo}`, 48);
    doc.font('Helvetica').fontSize(9).fillColor('#222')
      .text(`Leído: ${i.numero_extraido}${i.numero_esperado ? `    Factura: ${i.numero_esperado}` : '    (la fotografía define el número)'}    Confianza: ${Math.round(i.confianza_ocr * 100)} %`)
      .text(`Tomada por ${i.tomada_por} el ${fecha(i.tomada_en)}`);
    const y = doc.y + 6;
    const contexto = fotos[n][1];
    doc.image(fotos[n][0], 48, y, { fit: contexto ? [250, 170] : [360, 240] });
    if (contexto) doc.image(contexto, 314, y, { fit: [250, 170] });
    doc.y = y + (contexto ? 176 : 246);
  });
  doc.end();
}

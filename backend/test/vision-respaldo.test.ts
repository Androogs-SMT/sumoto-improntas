// Pruebas de la cadena de respaldo de visión: cuando la nube falla, el OCR local responde
// y el interruptor de circuito deja de golpear al proveedor congestionado unos minutos.
// Se prueba el servicio directo (sin base): la nube se simula fallando con fetch interceptado,
// y el OCR local corre de verdad — por eso estas pruebas tardan unos segundos.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';

Object.assign(process.env, {
  DATABASE_URL: 'postgres://x:x@localhost:1/x', JWT_SECRET: 'x'.repeat(32), NODE_ENV: 'test',
  VISION_PROVIDER: 'gemini', GEMINI_API_KEY: 'falsa', GEMINI_MODEL: 'falso',
  STORAGE_DRIVER: 'local', STORAGE_DIR: './uploads-test',
});

const { leerImpronta, cerrarOcr } = await import('../src/services/vision.js');

// El trabajador de Tesseract mantiene vivo el proceso de pruebas: se cierra al terminar.
after(async () => cerrarOcr());

const imagen = await sharp({ create: { width: 900, height: 300, channels: 3, background: { r: 210, g: 205, b: 200 } } })
  .composite([{ input: Buffer.from('<svg width="900" height="300"><text x="80" y="180" font-size="110" font-family="monospace" fill="#333">AB12CD34</text></svg>'), top: 0, left: 0 }])
  .jpeg().toBuffer();

// Tesseract arranca un trabajador y corre de verdad: por eso el tope de tiempo es generoso.
test('la nube caída no detiene la lectura: responde el OCR local y el circuito evita insistir', { timeout: 120_000 }, async () => {
  let llamadasNube = 0;
  const original = globalThis.fetch;
  // Solo se intercepta el proveedor de visión; lo demás (p. ej. datos de Tesseract) fluye normal.
  globalThis.fetch = (async (url: unknown, init?: unknown) => {
    if (String(url).includes('generativelanguage.googleapis.com')) {
      llamadasNube++;
      return new Response('congestionado', { status: 500 }); // 500: falla inmediata, sin espera de reintentos
    }
    return original(url as Parameters<typeof fetch>[0], init as Parameters<typeof fetch>[1]);
  }) as typeof fetch;
  try {
    const primera = await leerImpronta(imagen, 'CHASIS', null);
    assert.equal(primera.observacion, 'OCR local', 'la lectura debió venir del respaldo local, no de un error');
    assert.ok(llamadasNube >= 1, 'la primera foto sí intentó la nube antes del respaldo');

    const trasPrimera = llamadasNube;
    const segunda = await leerImpronta(imagen, 'MOTOR', null);
    assert.equal(segunda.observacion, 'OCR local');
    assert.equal(llamadasNube, trasPrimera, 'con el circuito abierto ni se intenta la nube: la espera condenada desaparece');
  } finally {
    globalThis.fetch = original;
  }
});

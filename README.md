# SUMOTO Improntas

PWA para capturar, validar y consultar las improntas (chasis y motor) de las motocicletas recibidas en SUMOTO S.A.

El registro se hace con la cámara, sin digitar primero en formularios vacíos: el asesor toma una foto del número de chasis (la única obligatoria) y decide si también toma la del número de motor, que es opcional. La app lee los números con OCR y presenta los datos extraídos en un formulario pre-llenado que el asesor confirma o corrige a mano antes de guardar. Lo que queda registrado es lo que el asesor confirma, no lo que el OCR creyó ver. La moto queda validada con la impronta de chasis aprobada; la foto del motor puede tomarse después desde el detalle, sin afectar el estado.

**Antes de usarla con trámites reales, lea [docs/DECISIONES.md](docs/DECISIONES.md).** La foto no reemplaza la impronta física ante tránsito mientras el organismo no lo confirme.

## Requisitos
- Node.js 22 o superior
- PostgreSQL 16 (incluido en `docker compose`, o uno instalado en su equipo)

## Primer arranque
```bash
npm run instalar     # dependencias
npm run preparar     # crea backend/.env con secretos propios
npm run db           # PostgreSQL con Docker (omita si ya tiene uno y ajuste DATABASE_URL)
npm run migrar       # tablas y primer administrador
npm run api          # terminal 1: http://localhost:4000
npm run web          # terminal 2: http://localhost:5173
```
Ingrese con `ADMIN_EMAIL` y `ADMIN_PASSWORD` de `backend/.env` y cambie la contraseña en **Mi cuenta**.

## Probar en el teléfono
La cámara exige HTTPS. Con `npm run api` activo, ejecute `npm run web:movil` y abra en el teléfono (misma red Wi-Fi) la dirección `https://IP-de-su-equipo:5173`. El navegador advertirá por el certificado de prueba: es esperado en desarrollo, no en producción.

El modo sin conexión de la app instalada solo se activa en la versión compilada (no con `npm run web`).

## Lectura de los números (OCR)
Por defecto `VISION_PROVIDER=local`: el OCR corre **en el propio servidor** con Tesseract (`tesseract.js`); ninguna foto sale del equipo y no se necesita llave ni internet (la primera lectura descarga `eng.traineddata`, ~5 MB, que queda guardado en `backend/`). Como el asesor siempre confirma o corrige lo leído antes de registrar, los errores habituales del OCR en metal estampado (confunde `1`/`I`, `0`/`O`) se corrigen en el formulario.

Alternativas en `backend/.env`:
```
VISION_PROVIDER=openai        # o gemini: modelos de nube, más precisos en metal estampado
OPENAI_API_KEY=...
OPENAI_MODEL=...              # un modelo vigente con visión, según el proveedor
VISION_PROVIDER=simulado      # demostración: NO lee la foto, prohibido en producción
```
Antes de enviar fotos a un proveedor externo, revise su tratamiento de datos (Ley 1581). El modo `local` no tiene ese problema porque todo se procesa en el servidor.

## Pruebas
Usan una base **desechable**: borran todas las tablas.
```bash
# macOS / Linux
TEST_DATABASE_URL=postgres://sumoto:sumoto@localhost:5432/sumoto_test npm test
# Windows PowerShell
$env:TEST_DATABASE_URL="postgres://sumoto:sumoto@localhost:5432/sumoto_test"; npm test
# En este equipo el puerto 5432 lo ocupa otro PostgreSQL y docker-compose.override.yml publica la base en 5433:
$env:TEST_DATABASE_URL="postgres://sumoto:sumoto@localhost:5433/sumoto_test"; npm test
```
Cree antes la base: `docker compose exec db createdb -U sumoto sumoto_test`.

## Producción
`docker build -t sumoto-improntas .` y ejecute con `DATABASE_URL`, `JWT_SECRET`, `CORS_ORIGIN`, las variables de visión y almacenamiento. Necesita HTTPS por delante, `STORAGE_DRIVER=s3` (o un volumen en `/app/uploads`) y copias de respaldo de la base y las fotos. Para el primer administrador: `docker exec -e ADMIN_EMAIL=... -e ADMIN_PASSWORD=... <contenedor> node dist/db/seed.js`. Los superusuarios maestros (`admin.master` y `yolanda.rojas`) se siembran con las variables `ADMIN_MASTER_PASSWORD` y `YOLANDA_PASSWORD`; sin ellas no se crean.

## Dónde ajustarx
| Qué | Archivo |
|---|---|
| Reglas y estados | `backend/src/services/reglas.ts` |
| Permisos por rol | `backend/src/routes/motos.ts` (`alcance`) |
| Umbrales de nitidez, reflejo y confianza | `backend/.env` |
| Instrucción al modelo de visión | `backend/src/services/vision.ts` |
| Formato del PDF del expediente | `backend/src/services/pdf.ts` |
| Base de datos | `backend/src/db/schema.sql` |
| Colores y estilos | `frontend/src/styles/app.css` |
| Logos | `frontend/public/brand/` y `backend/assets/` |

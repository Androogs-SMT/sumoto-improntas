# Decisiones y pendientes

## Por validar antes de operar
1. **Validez ante tránsito (riesgo principal).** La Resolución 12379 de 2012 (art. 8, compilada en la Resolución 20223040045295 de 2022) indica que las improntas se adhieren al reverso de la factura o declaración de importación. Algunos organismos publican que aceptan "fotoimprontas" o códigos QR cuando el **vehículo cuenta con ese tipo de identificación**; eso no significa que una foto tomada por el concesionario reemplace la impronta. Confirme por escrito con cada organismo de tránsito, y verifique con su área jurídica la versión vigente de la norma. Mientras tanto, mantenga la impronta física y use la plataforma como control y trazabilidad.
2. **Formato del expediente.** El PDF es un soporte interno propio; no se conoce un formato exigido.
3. **Calibración.** Los umbrales de nitidez y reflejo son valores iniciales sin fotos reales. Pruebe con motos del patio (chasis, motor, aluminio, pintura negra) y ajústelos.
4. **Proveedor de visión.** El OCR local (Tesseract) lee bien texto impreso plano pero no metal estampado real: caracteres cambiados e inventados. Por eso en producción se usa `VISION_PROVIDER=gemini` (gemini-3.5-flash-lite, nivel gratuito): en una placa real corroída de dos líneas leyó el VIN completo de 17 caracteres con confianza 0,98. Las lecturas de nube se corrigen en dos frentes: el prompt une estampados multilínea y excluye asteriscos decorativos, y el código normaliza I/O/Q→1/0 en chasis de largo VIN (17) — los seriales de motor no se tocan. El nivel gratuito congestiona a veces (503): el servidor reintenta dos veces antes de fallar. Ojo de privacidad: en el nivel gratuito Google puede usar las imágenes para mejorar sus productos; si eso no es aceptable, el nivel pago no lo hace y cuesta centavos por lectura. El asesor siempre confirma o corrige la lectura antes de registrar — ese paso no se quita.
5. **Datos personales.** Definir autorización de tratamiento, política de privacidad y tiempo de retención (Ley 1581 de 2012). Con `VISION_PROVIDER=local` las fotos no salen del servidor; con un proveedor de nube hace falta contrato de tratamiento de datos.

## Diferencias frente al brief
| Tema | Decisión | Motivo |
|---|---|---|
| Registro de usuarios | No hay registro público; el admin crea usuarios y el operario crea clientes | Evitar que alguien se asocie a motos ajenas |
| Registro de la moto | Empieza con la cámara: una foto del chasis y, si el asesor lo decide, una del motor; el OCR las lee y el asesor confirma o corrige en un formulario pre-llenado. Solo el chasis es obligatorio; el VIN se copia del chasis salvo que se corrija a mano, la marca se elige en una tira deslizable (Suzuki, Hero, Bajaj, AKT, Auteco, Fratelli u otra) y el resto de campos son opcionales | El patio no debe digitar en frío; la lectura automática es borrador, nunca verdad; el papeleo se completa después |
| Lo que vale | El número registrado es el que el asesor confirma en el formulario, no la salida cruda del OCR | El OCR en metal estampado confunde caracteres; la persona que tiene la moto al frente es la verificación |
| Motor opcional | Solo el chasis es obligatorio y valida la moto; la foto del motor es evidencia que el asesor elige tomar en el registro o después, y no afecta el estado | Decisión del patio: la impronta que importa es la del chasis de las barras |
| Capturas | Una sola foto por número, sin foto de ubicación, en chasis y en motor | Es el proceso corto pedido por el patio |
| VIN | No se captura como impronta; sigue siendo un dato de la moto digitado en el registro (identificador único y nombre del expediente) | El brief pedía chasis y motor en la cámara; el VIN de 17 caracteres suele ser el mismo número del chasis en motos nuevas |
| Discrepancia | Ya no se genera: no hay número de factura con qué comparar, porque el asesor confirma lo leído. El mecanismo (resolver con motivo) se conserva en el código para datos históricos | La comparación contra factura desapareció con el registro confirmado por el asesor |
| Retomas | Una retoma aprobada actualiza el número registrado (chasis o motor); una fallida queda en historial y no reemplaza una impronta aprobada | No perder una captura buena; poder corregir un error de digitación con evidencia |
| Marcas por asesor | Cada operario tiene asignadas las marcas que puede registrar (el admin las edita en Usuarios); en el registro solo ve esas opciones y el servidor rechaza cualquier otra. El admin y los operarios sin marcas asignadas usan el catálogo completo con opción de escribir otra. Los 45 asesores comerciales se siembran desde el directorio de empleados: usuario nombre.apellido, clave inicial su cédula, marcas según su centro de trabajo (Hero incluye Fratelli; Auteco incluye Zontes, Ceronte, Victory y Kymco); las cuentas genéricas usuario.<marca> quedaron desactivadas | El piso de ventas se reparte las marcas: cada asesor registra solo las suyas, con trazabilidad personal de quién registró cada moto |
| Ingreso con usuario | En el login vale el correo completo o solo el usuario (usuario.hero busca usuario.hero@sumoto.com.co) | Los asesores memorizan un usuario corto, no un correo |
| Vista por modelo | El listado puede agruparse por modelo con un interruptor: cada moto queda en el área de su modelo con el conteo por grupo, y las registradas sin modelo van en un grupo aparte al final | El cotejo de inventario del patio se hace contando por modelo |
| Exportación a Excel | El listado permite elegir motos con casillas (o todas las visibles) y descargar solo esas en un .xlsx con el formato del libro físico de control: NO. CHASIS, TIPO DE MOTO, IMPRONTA CHASIS (columna amplia para pegar la cinta al imprimir), VERIFICACIÓN MOTO FÍSICA en amarillo, factura y su fecha, verificación de improntas y la lista de chequeo (espejos, llaves, batería, manuales, manifiesto) en vertical. El operario solo exporta lo que él registró aunque pida ids ajenos | El cotejo contra el inventario físico se hace en el mismo formato que ya usa el patio: el Excel impreso reemplaza la hoja del libro |
| OCR | Tesseract en el servidor (`VISION_PROVIDER=local`), sin llaves ni salida de fotos; preproceso de imagen y lista blanca A-Z0-9 | El usuario no tiene llave de IA; la privacidad queda resuelta por diseño |
| Fotos | Se guarda la llave, no una URL; se entregan con sesión | No exponer fotos con enlaces públicos |
| Sin trámite de tránsito | El flujo termina en Validadas; no hay estados de envío ni matrícula | El trámite ante el organismo es externo al sistema |
| Rol asesor | No incluido | La tabla de roles define admin, operario y cliente |

## Marca
Se usan los valores HTML del Manual de Marca (`#19255b`, `#0052a1`), Roboto y los logos entregados sin alterar (solo se recortó el margen transparente). Los PNG tienen azules ligeramente distintos (`#222a5a`, `#24539d`) y los valores RGB impresos en el manual no corresponden a una escala válida: conviene que mercadeo confirme la referencia oficial.

## Siguientes pasos sugeridos
Firma de autorización de datos del cliente, restablecimiento de contraseña por correo, paginación y reportes, respaldo automático, y revisión de seguridad antes de publicar en internet.

## Dependencias
Al 21/12/2026, `npm audit` reporta 4 avisos moderados en las herramientas de compilación del frontend (cadena de `vite-plugin-pwa`); el backend reporta 0. Revise al actualizar.

## Qué se probó
11 pruebas automáticas de la API y recorridos en navegador de escritorio/móvil emulado, incluida la cola sin conexión y el PDF. El flujo de registro completo se verificó de punta a punta con el OCR real, en sus dos variantes: con foto de motor y omitiéndola (ambas llegan a Validadas). **No se probó:** teléfonos reales en el patio, OCR sobre metal estampado en condiciones reales de luz (hubo una sola foto real, con lectura deficiente: ver "Precisión del OCR local"), S3/R2 ni la imagen Docker.

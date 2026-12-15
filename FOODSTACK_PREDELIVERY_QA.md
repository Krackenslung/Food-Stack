# FoodStack: QA de preentrega

**Fecha:** 15 de diciembre de 2026 · **Rama:** `feat/pre-delivery-qa` (solo local, sin push, PR ni merge) · **Base:** `d905600`

## Veredicto: NO LISTO para entregar

El código corregido está estable y probado, y la rama está lista para revisión. La entrega al cliente sigue bloqueada por dos puntos que no son de código:

1. **Domicilio (A2, P0).** Se puede pedir a domicilio, se cobra envío y solo se puede "pagar en mostrador". No hay repartidores activos. Falta decidir si se oculta o se opera.
2. **Dirección del local (A1, P0).** `STORE_ADDRESS` está vacío en el servidor: quien recoge no sabe a dónde ir.

Con esos dos resueltos pasaría a **listo con condiciones**. Faltarían los textos legales (B2) y las decisiones comerciales de abajo.

## Entorno de pruebas

Windows 11, Node 22.24, Python 3.11.9 y PostgreSQL 16.14 portátil, solo en `127.0.0.1` y con datos ficticios. No se usó ni modificó ningún servicio, base de datos o credencial de producción. No se tocaron `deploy/`, `.github/workflows/`, `_headers`, `_redirects`, precios, moneda, impuestos ni pagos.

## Commits

| Commit | Contenido |
|---|---|
| `2a83694` | Cancelación sin Stripe y carreras entre pedidos |
| `ee08423` | Validación de contacto, pedidos de invitado y textos falsos |
| `b44ae73` | Inicio, menú, encabezado móvil y textos según la página 12 de Figma |
| último | Este reporte y `CLAUDE.md` |

## Defectos nuevos, fuera de la auditoría original

| ID | Gravedad | Defecto | Estado |
|---|---|---|---|
| N1 | P0 | **Nadie podía cancelar su pedido.** Sin Stripe, como en producción, el cliente recibía `PAYMENTS_NOT_CONFIGURED`, aunque el carrito promete cancelación gratis. | Corregido. Un pedido pagado con tarjeta no se cancela si no se puede reembolsar. |
| N2 | P0 | **Dos compras simultáneas del mismo producto podían bloquearse** (*deadlock* de PostgreSQL) y una fallaba. | Corregido. 12 compras simultáneas, todas correctas. |
| N3 | P1 | Varias cancelaciones simultáneas de un pedido devolvían el stock más de una vez. | Corregido |
| N4 | P1 | Cocina podía aceptar un pedido mientras se cancelaba, y ambas acciones "ganaban". | Corregido |
| N5 | P1 | Un cliente que iniciaba sesión perdía acceso a sus pedidos de invitado. | Corregido |
| N6 | P2 | En celular y tableta no había forma de cerrar sesión. | Corregido (menú del encabezado) |
| N7 | P2 | Muchos errores de la API se mostraban con un mensaje genérico. | Corregido |
| N8 | P1 | Si se pierde la respuesta al comprar y el cliente reintenta, se crean dos pedidos. El doble toque sí está protegido. | **Pendiente:** requiere una columna nueva (decisión 9) |

## Hallazgos de la auditoría

| ID | Estado | Nota |
|---|---|---|
| A1 | **Abierto** (configuración) | Si falta la dirección, la tienda lo dice y pide confirmarla |
| A2 | **Abierto** (decisión) | No se implementó, como pide el handoff |
| A3, A4, A5 | Corregido | Validación igual en formulario, API y mock |
| B1, B2, B4 | **Abierto** | Necesitan proveedor, textos legales y cobertura |
| B3 | Corregido en parte | Nombre, horario y dirección (si existe) en inicio y pie. El teléfono no está en la API |
| B5, B6 | Corregido | La vista previa al compartir usa la URL pública: comprobarla después de publicar |
| C1–C7 | Corregido | |
| D1, D2, D8, D12 | **Abierto** (decisión) | Sin cambios |
| D3–D7, D9–D11, D13, D14 | Corregido | |

## Pruebas y resultados reales

| Prueba | Base `d905600` | Final |
|---|---|---|
| `ruff check` y `ruff format --check` | Correcto | Correcto |
| `pytest` con PostgreSQL local | 554 pasan | **586 pasan, 0 omitidas** |
| `pytest` sin base de datos | 492 pasan, 62 omitidas | 520 pasan, 66 omitidas |
| Lint, tipos y formato del frontend | Correcto | Correcto |
| `npm test` | 219 pasan | **251 pasan** |
| `npm run build` | Correcto | Correcto (aviso previo: archivo principal de 811 kB, 243 kB comprimido) |
| E2E con API simulada | 51 pasan, 1 omitida | **54 pasan, 1 omitida** (contraste, ver decisión 10) |
| E2E con Flask y PostgreSQL reales | No ejecutado | 12 pasan, 1 falla |
| Auditoría de API local | No ejecutado | **76 de 76**, sin errores 500 |

La falla con backend real es la prueba del punto de venta. Esa pantalla solo existe en modo simulado, así que el resultado es el esperado.

La auditoría de API cubrió manipulación de precios y cantidades, producto deshabilitado, permisos por rol, pedidos ajenos, CSRF, flujo completo de cocina, stock, compras simultáneas y promoción de invitado. Aparte, un pedido se conservó tras reiniciar el servidor.

**Recorrido visual** con backend real, de inicio a seguimiento, como invitado: 360, 390, 430, 768, 1280 y 1440 px, alternando español e inglés, claro y oscuro. Sin errores de consola ni desplazamiento horizontal. También cocina y 9 pantallas de administración a 1280 px. Sin conexión, la tienda avisa y conserva el carrito.

Las capturas y los scripts están en `FoodStack_Evidencias_QA`, junto al repositorio y no dentro, porque el repositorio es público.

**No se probó:** Stripe, Google, Uber ni Pey reales; teléfonos físicos ni Safari; administración en celular; el sitio publicado con estos cambios.

## Decisiones que necesita tomar Martín

1. **Domicilio:** ¿ocultarlo en esta entrega? Recomendado mientras no haya repartidores ni pago en línea.
2. **Datos del local:** dirección oficial para `STORE_ADDRESS`, teléfono y horario.
3. **Moneda:** ¿USD o MXN? En pesos se necesitan precios nuevos, no una conversión.
4. **Cargos:** 12.99 termina en 15.65 al llegar al carrito. ¿Mostrar el precio final desde el menú? Confirmarlo con el contador.
5. **Overkill Doble:** la descripción dice dos carnes y doble queso; la receta tiene una y uno.
6. **Términos y Aviso de privacidad:** quién entrega los textos. Hoy se mencionan sin enlace.
7. **Correo o SMS:** proveedor para recibos y recuperación de contraseña.
8. **Fotos:** ¿se conservan o habrá fotos reales?
9. **Pedidos duplicados por red (N8):** autorizar una migración para reconocer reintentos.
10. **Contraste:** el blanco sobre naranja y algunos textos naranjas no cumplen AA. Requiere ajustar los colores de marca.
11. **Figma, página 12:** sus productos, precios y la ausencia de cargo por servicio no coinciden con el catálogo real. Solo se siguió la distribución.
12. **Cloudflare Pages:** confirmar repositorio y configuración antes de publicar.

## Para revisar e integrar

- Sin migraciones ni variables nuevas. Cambios de API: dos códigos de error (`PHONE_INVALID`, `DELIVERY_ADDRESS_INVALID`) y cancelación disponible sin Stripe.
- Revisar con más cuidado `backend/Infrastructure/sql_repositories.py` y `backend/Services/payment_service.py`.
- Publicar API y sitio juntos. Para revertir basta volver a `d905600`, sin cambios en la base de datos.

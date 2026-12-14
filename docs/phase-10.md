# FoodStack · Fase 10 con Pey CoDi

**Proveedor oficial del hackatón: pey.mx mediante su API REST de CoDi, de Banco de México.** Base aprobada `2ed4173`, repositorio `Krackenslung/Food-Stack`.

Martín y su equipo gestionan el receptor público en Oracle/Caddy, el subdominio estable, el registro del webhook en Pey y el siguiente ensayo financiero. Esta rama contiene el receptor y el cliente local y el contrato para integrarlos. La configuración de infraestructura y el cableado SQL de producción quedan fuera de su alcance.

## Arquitectura y alcance del hackatón

Flask llama a Pey por HTTPS con Bearer desde `backend/Infrastructure/pey_client.py`. `PeyPaymentService` obtiene importe y moneda de un pedido autorizado y persistido, reserva un intento y concilia pagos a través de un puerto de repositorio. `POST /api/pey/webhook` verifica Standard Webhooks sobre bytes originales antes de interpretar el evento. Se mantiene la arquitectura Flask y PostgreSQL (Neon) existente. El backend de Pey está desactivado por defecto y el arranque normal carece de repositorio de Pey hasta aprobar 012. Las escrituras del adaptador requieren habilitación explícita.

- **WhatsApp** sigue previsto como canal de pedido con Meta Cloud API. El canal usará el catálogo y precios del servidor, referencia por pedido, un enlace alojado de Pey verificado para CoDi y estados derivados de abonos conciliados. Requisitos pendientes de equipo incluyen identidad de clientes, deduplicación de mensajes, notificaciones y confirmación de entrega. El diseño de chat anterior exige actualización antes de usarlo como referencia de pago.
- **Presencial** podrá usar QR de importe fijo, acotado a un intento y a una vigencia. La doble lectura de un mismo QR y sus abonos extra son casos de conciliación. El QR puede recibir varios pagos durante su vigencia.
- **Push CoDi** está documentado en `POST /codi/pn`. Implica número móvil mexicano de diez dígitos y una solicitud dirigida por Banxico. Se considera una futura alternativa si la experiencia móvil del enlace lo requiere. La API permite avanzar con QR y links sin push.

## Contratos activos de Pey

| Operación | Método y ruta del proveedor | Campos de enlace con FoodStack |
|---|---|---|
| Crear QR | `POST /codi/qr` | Importe numérico MXN positivo, referencia auxiliar `numRef` de siete dígitos como máximo, expiración de 600 s, `metadata.foodstackAttempt` y `bankAccountId` opcional. Guardar el `id` IDC retornado. |
| Crear link | `POST /payment-link/create` | Importe numérico MXN, `successUrl` y `backUrl` HTTPS, `clientReferenceId` único por intento. Propina y pagos múltiples desactivados. Guardar el ULID y la URL. |
| Consultar link | `GET /payment-link/{id}` | Confirmar ID, referencia e importe pendiente y exigir `CODI` como único método antes de compartir. Pey aloja el checkout. La API no documenta un selector de método en el POST ni `bankAccountId` para links. |
| Consultar transacción | `GET /transaction/{id}` | Verificar ID, `payableType=PAYMENT_LINK`, `payableId`, estado `PAID`, `paymentMethod=CODI`, `currency=MXN` y `amountBreakdown.base`. |
| Listar transacciones QR | `GET /transaction/codi/qr/{id}` | Resolver el IDC con la API autenticada. Comparar las transacciones por ULID y paginar con `nextToken`. El listado ya está acotado al QR solicitado. Los campos de recurso pagado no son obligatorios en cada elemento. |
| Recibir notificaciones | `codi.qr.payment_received`, `payment_link.status_updated` | Verificar `webhook-id`, `webhook-timestamp` y `webhook-signature` con el SDK de Standard Webhooks. Tomar los identificadores del evento y verificar los importes y el estado mediante lecturas posteriores; el evento no es por sí solo un asiento financiero. |

La documentación de Pey muestra el método `CODI` en su checkout alojado y permite vincular una cuenta CoDi a la clave del portal. Para el ensayo en un teléfono, confirmar con una clave dedicada que el enlace ofrece ese método y verificar la interacción concreta con el banco del pagador. Llevar dos dispositivos para el QR presencial si el teléfono del pagador no permite cargar su imagen. Las fuentes oficiales no especifican un deep link bancario universal. [API REST y OpenAPI](https://docs.pey.mx/docs/category/api-reference/) · [OpenAPI 2026-10-20](https://docs.pey.mx/openapi.json) · [Pagos alojados](https://docs.pey.mx/)

El adjunto coincide en las once operaciones, autenticación, identificadores, paginación y ausencia de sandbox. El OpenAPI confirma que `qrImage` puede omitirse o ser nulo, aun si el QR fue creado. El contrato de una transacción resumida de link carece de estado y moneda, por lo que se consulta su recurso completo. El nombre de cuenta CoDi y CLABE de prueba solo se consultan en la referencia oficial y no se copian al repositorio. [Transacción resumida](https://docs.pey.mx/docs/types/transaction-object/) · [Configuración de una API key](https://docs.pey.mx/docs/tutorials/getting-started/create-an-api-key/)

## Identidad, abono y concurrencia

La referencia principal es el UUID del intento. Se envía en metadata y, para links, en `clientReferenceId`. La referencia corta de Banxico es auxiliar. La relación pedido → intento → recurso, y recurso → transacción, se comprueba antes de autorizar el avance. Para un QR se usa el listado autenticado del IDC almacenado y se coteja metadata o referencias adicionales cuando estén disponibles. Para un link se consulta el recurso y cada transacción. El link debe estar en `PAID` con remanente cero antes de permitir que una transacción exacta de CoDi avance el pedido. `successUrl` y `backUrl` son solo navegación.

Los importes se mantienen como `Decimal` a dos posiciones y se envían como números JSON exactos. El importe base del proveedor se coteja con el total persistido del pedido, independientemente de comisión o propina. CoDi requiere MXN. Un pago exacto confirmado puede reservar una sola transición. Un pago parcial, excedente, de método distinto, tardío o asociado a otro recurso queda registrado para revisión. Las observaciones parciales no se suman automáticamente. Un nuevo ULID para el mismo QR queda registrado aunque ya se haya reservado la transición.

El repositorio debe atomizar la marca de `webhook-id`, la deduplicación transaccional y la decisión bajo bloqueo del pedido. La coincidencia de ID de webhook significa una entrega repetida. La coincidencia de ID de transacción significa el mismo abono, aunque haya llegado por otro evento o por conciliación manual. Se procesan las transacciones pagadas visibles en orden de liquidación. Un evento viejo vuelve a consultar el estado actual. Ante lecturas con retraso, errores transitorios o un evento que llega antes de guardar el cobro, la ruta responde 503 y conserva la posibilidad de reentrega. El listado QR tiene un límite local de páginas por ejecución y corta cursores repetidos. En el ensayo, el servidor aislado confirma en SQLite la entrega firmada antes de responder. Un comando aparte concilia con Pey y permite retomar una entrega pendiente sin repetir el cobro. [Firma de webhooks](https://docs.pey.mx/docs/webhooks/introduction/) · [Pagos múltiples del QR](https://docs.pey.mx/docs/webhooks/codi/qr/) · [Eventos de link](https://docs.pey.mx/docs/webhooks/payment-link/status-update/)

Las escrituras hacen una sola petición. Ante 429, 503, timeout, respuesta mal formada u otro resultado no verificable, el intento conserva su reserva y queda incierto. Un link creado se persiste antes de comprobar `paymentMethods`. Si esa lectura falla se recupera el enlace por su ID ya guardado, sin otro POST. Sin ID de proveedor, reconciliar en el portal por referencia o metadata antes de solicitar cualquier reemplazo. Si el proceso cae tras guardar `creating`, tratar el intento abandonado como incierto. No hay una garantía de idempotencia de creación documentada. Los límites de compensación, reposición de intentos y cobros parciales quedan pendientes.

## Configuración de moneda y compatibilidad

- `backend/config.py` usa `CURRENCY` primero, luego `STRIPE_CURRENCY` y finalmente USD. `public_service.py` publica esa moneda en `/store`, `checkout_service.py` la persiste en `Orders.Currency` y Stripe usa el snapshot del pedido. La migración 009 tiene defaults USD en pedidos y pagos. Las cifras del catálogo y las tarifas carecen de moneda por fila, por lo que cambiar solo el entorno puede reinterpretar todo el catálogo.
- La SPA usa `/store` para diversos precios, con fallback USD. MSW, el formateador por defecto y gráficas de administración contienen USD. El diseño y los ejemplos actuales se revisarán como parte de la configuración MXN, incluida la etiqueta explícita MXN y los informes cuando puedan coexistir monedas.
- Propuesta para Martín: una base local dedicada con un catálogo nuevo de importes **acordados expresamente en MXN** y tarifas mexicanas aprobadas, `CURRENCY=MXN` en esa instancia, movimiento de cocina y pantallas coherentes con MXN, y una configuración separada para el flujo USD existente. Verificar Stripe y el mostrador en su configuración vigente. Un pedido USD se rechaza antes de crear un intento CoDi. La única excepción de prueba es el pedido aislado de un centavo del diario SQLite, sin catálogo ni conversión automática.

## Propuesta de migración 012 pendiente de aprobación

- **Pedido y pago.** Método explícito propuesto `codi`, separado de `card` y `counter`. El checkout actual usa `not card` para consumir al crear. Al integrar CoDi se debe bifurcar explícitamente por método, crear en `pending_payment` con estado financiero pendiente, y posponer stock y promociones. Confirmar el abono, el registro financiero y la transición a `received` en la misma transacción. Mantener el historial del pedido y no ejecutar la ruta de Stripe `mark_paid(... intent_id=...)` para Pey.
- **`Payments`.** Añadir `pey` al CHECK de `Provider` que deja la migración 009. El tamaño actual admite ese literal. Conservar `stripe` y `counter`. Usar `Payment_State` para el estado financiero y mantener `Status` como indicador lógico. `Provider_Ref` puede guardar el ULID de la transacción Pey, que cabe en la longitud actual. Evaluar ampliar la clave de unicidad de referencias con `Provider` sin invalidar las garantías de Stripe. No guardar IDC ni link ID como si fueran transacciones.
- **Intentos.** UUID local, FK de pedido, tipo QR/link, ID de recurso único por proveedor/tipo, importe y moneda esperados, `numRef` auxiliar, metadata de correlación, estado, timestamps UTC, expiración, versión y motivo de revisión. Restricción de un intento por pedido mientras no exista política de sustitución. Permitir conservar una referencia pendiente/incierta sin relajar la reserva.
- **Webhooks y recibos.** Clave única `(provider, webhook_id)`, fecha de procesamiento y resultado. Cada transacción ligada tiene unicidad independiente por `(provider, transaction_id)`. Registrar discrepancias por intento y transacción sin reclamar como propio un ID atribuido a otro recurso. Guardar importe base y total, moneda, estado, fecha de liquidación y disposición. Los abonos adicionales quedan visibles y no producen una segunda transición. Minimizar el payload almacenado y evitar metadata bancaria o personal innecesaria.
- **Atomicidad.** La transacción vuelve a leer el pedido bajo bloqueo, comprueba que importe, moneda, orden y estado coinciden, y aplica una sola liberación. Una restricción o una actualización condicional debe materializar esa exclusión. Si hay una carrera con cancelación, registrar el recibo como tardío. Validar el mecanismo con varias conexiones SQL locales, reinicio del proceso y redelivery. En esta fase el protocolo y sus dobles verifican el diseño, no su durabilidad en SQL Server.

### Borrador PostgreSQL de 012 (14 de diciembre de 2026)

El borrador está en `docs/sql/postgres/drafts/012_pey_codi.sql`, **fuera de `migrations/`** a propósito: `scripts/migrate.py` solo lee `migrations/`, así que ni el corte a producción (Fase 11, paso 1) ni el CI lo aplican por accidente. Implementa esta propuesta con cuatro piezas: `Pey_Attempts` (un intento vivo por pedido y un recurso del proveedor por intento), `Pey_Webhook_Events` (clave del webhook como idempotencia), `Pey_Receipts` (una transacción se registra una sola vez; la liberación del pedido la materializa un índice único parcial sobre `Releases_Order = 1` y una restricción que solo permite liberar a un recibo `confirmed`) y el valor `pey` en `Payments.Provider`. `Orders.Payment_Method` no tiene CHECK y `codi` cabe en `VARCHAR(10)`, por lo que no cambia; la lista de métodos permitidos sigue en `checkout_service.py` (`card | counter`). No se amplía la unicidad `(Provider_Ref, Kind)`, porque un ULID de Pey no puede chocar con un id de Stripe.

`tests/test_pey_migration_draft.py` ejecuta el borrador solo dentro de una transacción de la base scratch que siempre se revierte (comprueba idempotencia, `pey` permitido en `Payments`, un intento por pedido, una transacción registrada una vez y una sola liberación por pedido). Sigue pendiente la revisión de Jesús, moverlo a `migrations/` él mismo, el adaptador SQL y `codi` en el checkout.

## Roadmap corregido

| Entrega | Estado |
|---|---|
| 10.1 Persistencia y método CoDi | Propuesta anterior sustituida. Pendiente de aprobación y SQL. |
| 10.2 REST Pey y contratos | Cliente directo para QR, enlaces y consultas, más pruebas simuladas. |
| 10.3 Servicio, webhook y conciliación | Implementación desacoplada, verificación de firma y pruebas locales. Pendiente cablear SQL, autorización de creación y transición transaccional. |
| 10.4 WhatsApp | Vincular pedido y enlace en el mismo dispositivo después de comprobar el checkout CoDi. |
| 10.5 Seguimiento | Emitir estados y confirmación de entrega desde eventos autorizados. |
| 10.6 Cocina y administración | Mostrar método y abonos, y habilitar revisión de casos excepcionales. |
| 10.7 QR presencial | Presentar imágenes de QR con vencimiento y registro por pedido. |
| 10.8 Ensayo supervisado | Un pago real de 0,01 MXN quedó conciliado por API en SQLite. La entrega a la URL temporal anterior falló en DNS. Martín coordinará la validación de un webhook auténtico en el hostname estable. |
| 10.9 Push opcional | Evaluar tras la prueba móvil del enlace y la autorización para tratar números de teléfono. |

Para la entrega del hackatón, las reglas piden un flujo CoDi funcional en la demo y un video de hasta tres minutos que muestre desde la creación del cobro hasta la reacción del proyecto. Registrar componentes previos y de terceros. Los mocks sirven para las pruebas de desarrollo. [Reglas del Hackatón México](https://hackatonmexico.com/reglas) · [Ensayo supervisado](pey-smoke.md)

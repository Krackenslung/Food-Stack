# Primer ensayo supervisado con Pey CoDi

Pey documenta pruebas controladas contra su API productiva con **0,01 MXN**. Aquí esa operación se limita a un pedido fijo en el diario SQLite local. La aplicación normal, el catálogo, SQL Server y el checkout de Stripe y mostrador quedan fuera del ensayo.

## Preparar credenciales y HTTPS

1. Martín y su equipo gestionan Oracle, Caddy, el subdominio HTTPS, el registro del webhook y el siguiente ensayo financiero. Confirmar con ellos el origen estable que expone el receptor aislado. En Pey se registra `<origen>/api/pey/webhook` de la API key dedicada. Conservar los bytes originales y los headers de Standard Webhooks al pasar por el proxy. [Configuración del webhook](https://docs.pey.mx/docs/tutorials/getting-started/set-up-webhooks/)
2. En el portal, confirmar que la cuenta receptora CoDi de pruebas está `ACTIVE` y vinculada a la API key dedicada. Dejar `PEY_BANK_ACCOUNT_ID` vacío para usar esa vinculación. Si el equipo elige una cuenta explícita, guardar su ULID de Pey y verificarlo mediante `check-account`. [Cuentas y API keys de Pey](https://docs.pey.mx/docs/tutorials/getting-started/create-an-api-key/)
3. Desde la raíz del checkout, preparar el `.env` local con la plantilla `.env.example` y confirmar su exclusión con `git check-ignore -- .env`. Configurar `PEY_API_KEY`, `PEY_WEBHOOK_SECRET` y `PEY_SMOKE_PUBLIC_ORIGIN` por un canal privado. Después de cualquier cambio de URL o rotación en Pey, obtener el secreto vigente y reiniciar el receptor. Conservar ambas banderas en `0` hasta autorizar el ensayo.

## Levantar el receptor del ensayo

Habilitar localmente `PEY_ENABLED=1` y `PEY_SMOKE_REAL=1` solo después de la autorización. El CLI lee el `.env` de este worktree y limita la configuración a las variables Pey. El archivo de diario debe ser el mismo en todas las terminales. Se recomienda una ejecución por diario y un solo proceso de conciliación a la vez.

```powershell
$diario = Join-Path (Get-Location) 'pey-smoke-ensayo.sqlite3'
.\.venv\Scripts\python.exe -m scripts.pey_smoke serve --db $diario --confirm-real-pey
```

El receptor escucha en `127.0.0.1:5099` sin depurador ni recarga automática. Solo publica el webhook y la página informativa de retorno. Comprueba el acceso HTTPS abriendo `/pey-smoke/return`. El webhook verifica la firma y la ventana temporal del SDK, guarda solo identificadores y referencias mínimas en SQLite y contesta 204 después de confirmar la escritura. La recepción no consulta Pey. Una repetición del mismo `webhook-id` aumenta el contador de entregas sin duplicar el evento. Ante un fallo de SQLite responde 503. La conciliación manual hace la consulta autenticada fuera de la petición HTTP.

## Crear exactamente un cobro

En una segunda terminal, desde el mismo worktree, volver a asignar `$diario`. Si se eligió una cuenta explícita, comprobar por lectura autenticada que devuelve `codiStatus=ACTIVE`. Para la cuenta vinculada a la clave, usar la confirmación del portal.

```powershell
$diario = Join-Path (Get-Location) 'pey-smoke-ensayo.sqlite3'
.\.venv\Scripts\python.exe -m scripts.pey_smoke check-account --confirm-real-pey
```

Elegir **un solo** comando. Para el enlace en el mismo teléfono:

```powershell
.\.venv\Scripts\python.exe -m scripts.pey_smoke create-link --db $diario --confirm-real-pey
```

El enlace se presenta solo si la lectura autenticada confirma un link pendiente por 0,01 MXN con **CoDi como método único**. Abrirlo en el teléfono y confirmar manualmente en la app bancaria que el importe mostrado es 0,01 MXN. El retorno del navegador no confirma el pago.

Para elegir **QR presencial** en lugar del enlace:

```powershell
.\.venv\Scripts\python.exe -m scripts.pey_smoke create-qr --db $diario --confirm-real-pey
```

Abrir el PNG que imprime el comando en una segunda pantalla y escanear con la app bancaria. Si Pey devuelve solo el contenido QR, el comando guarda `.qr.txt` para renderizarlo con una herramienta local. El QR vence a los diez minutos. La operación de pago es manual y se autoriza por 0,01 MXN en la app bancaria.

## Conciliar el webhook y revisar duplicados

Después de la autorización bancaria, ejecutar **status**. Esperar que `inbox.queued` registre al menos un webhook. Luego ejecutar **reconcile** para conciliar una entrega pendiente y volver a consultar el estado.

```powershell
.\.venv\Scripts\python.exe -m scripts.pey_smoke status --db $diario
.\.venv\Scripts\python.exe -m scripts.pey_smoke reconcile --db $diario --confirm-real-pey
.\.venv\Scripts\python.exe -m scripts.pey_smoke status --db $diario
```

El resultado esperado es un solo recibo `confirmed`, `additional_receipts=0` y al menos un webhook aplicado. `duplicate_deliveries` cuenta retransmisiones del mismo mensaje. `duplicate_transactions`, en la salida del comando de conciliación, cuenta transacciones ya registradas. Otros webhooks legítimos pueden referirse al mismo pago. Si el proveedor tarda en mostrar el abono, el evento permanece pendiente. Ejecutar `reconcile` más tarde, sin repetir el cobro. Una discrepancia definitiva del evento queda en `review`. Las lecturas QR respetan cursores y límite de páginas. `poll` permite reconciliar por API un cobro conocido si falta el webhook; un resultado de `poll` por sí solo no acredita la recepción del webhook.

## Recuperación y alternativa

- **Emitido:** usar `present` con el mismo diario y la confirmación explícita para recuperar el enlace o archivo QR sin crear otro cobro. Para links vuelve a comprobar estado, monto y método único. Para QR rechaza presentar de nuevo un QR vencido y permite seguir conciliando un posible abono.
- **Fallido, incierto o creando:** conservar el diario. `status` muestra la referencia del intento para consultar el portal o escalar a Pey. La reserva impide un segundo POST. `poll` funciona cuando se guardó el identificador del proveedor. Sin él, revisar el portal con la referencia antes de considerar otro cobro.
- **Link que falla en el mismo teléfono:** elegir el QR si todavía no se ha creado el cobro. Si ya existe un link, comprobar primero en Pey que no se pagó y que no puede recibir un pago posterior. Usar un diario nuevo para el QR únicamente con autorización de sustitución. Pasar a otro diario omite deliberadamente la reserva anterior.

Al cerrar el ensayo, conservar el diario local si hay una conciliación pendiente. Devolver ambas banderas a `0`, retirar las credenciales locales del operador y cerrar sus procesos de ensayo. La configuración estable de Oracle, Caddy y Pey queda a cargo de Martín.

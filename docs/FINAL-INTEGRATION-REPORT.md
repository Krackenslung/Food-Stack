# Informe de integración final

Fecha: 2026-12-15. Rama: `feat/features-integration`.

| | SHA |
|---|---|
| Inicial (remoto, sin cambios) | `c059eab20da9af226516ec3d1ea84dc04cbdefe3` |
| Final del código | `67453bccd38d10a47cd114c430d5dc3b2e64d147` |

El commit que añade este informe va después del SHA final y solo toca documentación. Todo es local: no hubo
push, PR, merge, despliegue ni cambios en Neon. No se llamó a Pey, Stripe, Google, Uber ni WhatsApp.

## Qué significa cada nivel de prueba

| Nivel | Qué se hizo aquí |
|---|---|
| Código implementado | F-00 a F-09 |
| Pruebas unitarias | Servicios con dobles (`tests/fakes*.py`) y componentes en Vitest |
| Simulación | Pantallas en Chromium con la API simulada (MSW); pey y tarjeta siempre simulados |
| Integración local | Flask, la SPA compilada y un PostgreSQL 16 local y desechable, sin MSW; solo efectivo |
| Validación real | **Ninguna.** Sin proveedores, teléfonos, televisores, kiosco, impresora ni QR impreso |

## Qué quedó terminado

| ID | Resultado de esta etapa | Nivel más alto |
|---|---|---|
| F-01 Caja | Nombre de la mesa, avisos de cambio de mesa, cambio de método cancelando y cobrando de nuevo, diseño P3 a P22 | Integración local (efectivo) |
| F-02 Pantalla del cliente | Diseño vertical y horizontal, estado de cada pantalla conectada, reenvío si se pierde un estado | Integración local |
| F-03 Kiosco | Recibo por QR y botón de imprimir para pedidos pagados, diseño horizontal | Integración local (pago en mostrador); tarjeta y pey, simulación |
| F-04 y F-05 Menú digital | Todos los contenidos en ambas orientaciones, configuración inicial | Integración local (contenido `full`); el resto, simulación |
| F-06 QR de mesas | Sin cambios de código; pedido desde la mesa y cambio de lugar comprobados | Integración local |
| F-07 Web móvil | Seguimiento (W6, M3) e historial (W7), de 320 a 430 px | Integración local |
| F-08 pey | Sin cambios de reglas; sigue apagado | Pruebas unitarias y simulación |
| F-09 Tap to Pay | Revisado y corregido; sigue apagado y fuera de la caja | Pruebas unitarias; la app no tiene APK |

## Errores encontrados y corregidos

| Error | Efecto |
|---|---|
| El kiosco leía el vencimiento de pey en otra unidad | La cuenta regresiva mostraba `NaN` |
| "Publicar en pantallas" podía adelantarse al último cambio | Las pantallas recibían el diseño anterior |
| La pantalla del cliente perdía un estado si fallaba un envío | Se quedaba con el pedido viejo |
| El menú completo en español no cabía en horizontal | Se cortaban productos |
| La caja se desbordaba a 390 px | Desplazamiento lateral |
| Botones de producto del kiosco sin precio para lectores de pantalla | Fallo WCAG |
| En demo, lo publicado no llegaba a otra pestaña | El menú digital no podía demostrarse |
| Cobro con toque cerrado en el teléfono | El cajero quedaba en "Acerca la tarjeta" sin poder reintentar |
| Conexión perdida después de un cobro con toque | El panel no mostraba el pago confirmado por el servidor |
| App Expo: ver la sección siguiente | No instalaba y habría fallado en el primer cobro |
| Dos pruebas E2E obsoletas y una que medía la página vacía | Fallos falsos |

## App Expo (`mobile/`)

| Paso | Resultado |
|---|---|
| `npm install` | Fallaba: `^0.0.1-beta.26` elegía la beta.34, que exige React 19.2 y React Native 0.83. Versión fijada; ahora instala |
| `npm run typecheck` | Dos errores de API corregidos; pasa |
| `expo-doctor` | 18 de 18 |
| `expo prebuild` (Android) | Genera el proyecto |
| `expo export` (Android) | Genera el paquete JS: 570 módulos, 1.67 MB |
| `gradlew assembleDebug` | **Falla:** `NDK not configured. Preferred NDK version is '26.1.10909125'` |
| APK, teléfono, NFC, iOS | No se hizo |

También se corrigió: los lectores llegan por evento y no en la respuesta; las funciones del SDK se usaban antes
de que estuviera listo; nunca se pedía el permiso de ubicación; y faltaba evitar que la app arrancara dentro del
proceso de Tap to Pay (`plugins/withTapToPayProcess.js`). Esto se verificó con tipos y prebuild, no en un teléfono.

El NDK no se instaló porque modifica el SDK de Android del equipo y ocupa varios GB; quedaban unos 19 GB libres.

## Resultados de las pruebas

| Comando | Resultado |
|---|---|
| `ruff check .` y `ruff format --check .` | Pasan |
| `pytest` con PostgreSQL local | 938 pasan, 1 omitida |
| `pytest` sin base de datos | 823 pasan, 116 omitidas |
| `npm run lint`, `typecheck`, `format:check` | Pasan |
| `npm test` | 332 pasan (28 archivos) |
| `npm run build` | Pasa, con aviso de un archivo mayor de 500 kB |
| `npm run e2e` con MSW | 63 pasan, 1 omitida (contraste, ya conocida) |
| `npm run e2e` con Flask y PostgreSQL | 20 pasan, 5 omitidas (usan dispositivos de demostración) |

- Punto de partida: 2 fallos en `pytest` con base de datos, 2 en `npm test` y 2 en E2E.
- Se usó Node 24.15; el proyecto pide Node 22. CI no se ejecutó.
- El tiempo máximo por prueba de Vitest subió de 5 a 20 s, porque dos pruebas fallaban con el equipo cargado.
  No se quitó ninguna comprobación.
- En el servidor real se excluyen las pruebas de repartidor, WhatsApp, mesas de muestra y accesibilidad: sus datos
  solo existen en MSW o ya corren allí.

`frontend/e2e/real-stack.spec.ts` sigue un pedido por todo el local: el administrador crea el kiosco y el menú
digital, el kiosco pide, la caja cobra en efectivo, la pantalla del cliente muestra el pago y el QR del recibo, la
cocina recibe el pedido y el menú digital arranca. Otro caso pide desde una mesa y cambia de lugar.

## Evidencia de Figma

Comparación visual con los marcos del archivo `9sr5AsgjAjfKeh5HQPnreo`, hecha a ojo, no píxel a píxel:

- [Caja](evidence/pos.jpg)
- [Kiosco](evidence/kiosk.jpg)
- [Pantalla del cliente](evidence/customer-display.jpg)
- [Menú digital](evidence/menu-board.jpg)
- [Web móvil](evidence/web-mobile.jpg)

Diferencias que se dejaron a propósito:

- Logotipo rojo y amarillo y texto oscuro sobre naranja: decisión de diseño.
- Precios, catálogo y cargo de servicio: Q2 y Q6.
- "Beverages" en lugar de "Drinks": es la categoría del proyecto.
- El botón "Call" de W6: la API pública no da el teléfono de la tienda.
- La barra inferior de M3: la página 12 la eliminó.

## Pendientes técnicos

1. Instalar el NDK 26.1.10909125, compilar la app y probarla en un Android 13 o posterior con NFC.
2. Confirmar con Stripe si Tap to Pay en México exige un SDK más nuevo. Si es así, primero hay que subir a Expo 55.
3. Probar en equipos reales: televisores (también 4K), kiosco, impresora, QR impreso y la red Wi-Fi del local.
4. La impresión silenciosa del kiosco necesita Chrome con `--kiosk-printing`; no se probó.
5. Contraste de color de varios tokens de Figma, ya registrado.
6. Dividir el archivo JS principal, que pesa unos 950 kB.

## Decisiones del equipo

| Tema | Qué falta decidir |
|---|---|
| Q2, Q3, Q4, Q6 y Q8 | Siguen sin autorización. Los valores actuales son solo para demostración |
| Pedidos sin pagar al cambiar de método | Tres opciones en [blocked.md](blocked.md). Recomendada: que quien creó el pedido pueda cancelarlo tras confirmar que el intento de pago está cerrado |
| `POST /api/kiosk/orders/<id>/receipt` | Aprobar el nuevo endpoint. Solo lo usa un kiosco y solo para sus pedidos |
| `tableName` en `GET /api/staff/pos/waiting` | Aprobar el campo nuevo |
| Roles, migraciones 016 a 019, `dine_in`, cobro en efectivo y `codi` | Aprobaciones previas que siguen abiertas en [blocked.md](blocked.md) |
| Logotipo, color del texto en botones e Iced Horchata | Diseño y catálogo |

## Pasos para una publicación futura autorizada

1. Jesús y Martín revisan los commits y las aprobaciones de la tabla anterior.
2. Autorizar el push de `feat/features-integration`, abrir el PR y esperar a que CI pase.
3. Elegir el dominio final y configurar `TABLE_QR_BASE_URL` antes de imprimir códigos QR.
4. Jesús respalda la base de producción y aplica a mano las migraciones pendientes, en orden. La 012 se queda fuera.
5. Configurar las variables de `.env.example` en el servidor, con pey, Tap to Pay y reparto apagados.
6. Comprobar `TRUSTED_PROXY_HOPS` con el `X-Forwarded-For` real del servidor.
7. Desplegar siguiendo [deploy-oracle-cloudflare.md](deploy-oracle-cloudflare.md) y repetir el recorrido con un pedido en efectivo.
8. Activar cada pago por separado, después de resolver Q2 y Q8 y de una prueba real autorizada.

## Commits

| SHA | Contenido |
|---|---|
| `aebe8f5` | Pruebas: semilla renombrada, página de QR y equipos lentos |
| `c60a57c` | F-01 caja |
| `aeed849` | F-03 kiosco |
| `ec86c0a` | F-02 pantalla del cliente |
| `370309a` | F-04 menú digital |
| `4e0e941` | F-07 seguimiento e historial |
| `ecc0e07` | F-09 panel de cobro con toque |
| `9353c01` | F-09 app Expo |
| `053e20e` | E2E de pantallas y los errores que encontró |
| `e3243f1` | E2E con Flask y PostgreSQL; propuesta de pedidos sin pagar |
| `67453bc` | E2E: medir la página ya dibujada |

## Archivos modificados

Son 76 archivos, más los documentos del último commit. Lista completa: `git diff --stat c059eab..67453bc`.

| Zona | Archivos |
|---|---|
| Backend | `display_controller.py`, `display_service.py`, `display_ports.py`, `sql_display.py`, `sql_pos.py` |
| Pantallas | `frontend/src/features/`: `staff/pos`, `staff/tap`, `kiosk`, `display`, `menuboard`, `orders`, `admin/DevicesPage.tsx` |
| Compartidos | `tokens.css` (`--color-success-solid`), `locales/parts/*.json`, `lib/api/{kiosk,pos}.ts`, `mocks/*` |
| Pruebas | `frontend/e2e/`, `tests/`, `playwright.config.ts`, `vite.config.ts` |
| App | `mobile/`, `.gitignore` |
| Documentos | `CLAUDE.md`, `docs/MISSING-FEATURES.md`, `docs/blocked.md`, este informe y `docs/evidence/` |

No se tocó ninguna migración ni archivo SQL.

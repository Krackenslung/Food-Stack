# Deploy: Neon + Oracle (Caddy) + Cloudflare Pages

Destino: base de datos en Neon, API Flask en la VM de Oracle detrás de Caddy, SPA en Cloudflare Pages.

| Pieza | Dónde | Host |
|---|---|---|
| SPA | Cloudflare Pages | `foodstack.bajatek.com` |
| API | VM de Oracle (gunicorn + systemd, Caddy delante) | `api.foodstack.bajatek.com` |
| Base de datos | Neon, rama `production` | cadena pooled |

Todo lo de este archivo está **preparado en el repo, no aplicado**. Nada de esto se ha ejecutado en Neon, la VM, Cloudflare ni GitHub. Los pasos son tuyos y van en este orden.

## Por qué así

- **gunicorn + systemd, no Docker.** La VM ya corre Caddy y gunicorn ya está en `requirements.txt`. Un servicio systemd no añade capas, se reinicia solo y los logs van a `journalctl`.
- **Un worker con hilos** (`--workers 1 --threads 4`). El limitador de peticiones guarda sus contadores en memoria por proceso: con varios workers cada límite se multiplicaría.
- **`TRUSTED_PROXY_HOPS=1`.** Solo hay un proxy (Caddy) si el registro DNS de la API está en "DNS only" (nube gris). Caddy sobrescribe `X-Forwarded-For`, así que el limitador ve la IP real.
- **Cookies entre `foodstack.bajatek.com` y `api.foodstack.bajatek.com`.** Los dos hosts son del mismo sitio (`bajatek.com`), así que `SameSite=Lax` funciona con `fetch(..., credentials: 'include')`. La cookie de sesión (`auth_token`) es HttpOnly y solo de la API. La cookie `csrf_token` debe poder leerla el SPA, por eso se le pone `Domain=foodstack.bajatek.com` (`COOKIE_DOMAIN`). El cliente del SPA manda `credentials: 'include'` cuando `VITE_API_BASE_URL` es absoluta.

Archivos preparados: `deploy/Caddyfile.foodstack`, `deploy/foodstack-api.service`, `deploy/api.env.example`, `frontend/public/_redirects` (rutas del SPA) y `frontend/public/_headers`.

## Tus pasos, en orden

### 1. Neon: respaldo y migraciones (producción)

1. En Neon crea una **rama de respaldo** de `production` (punto de restauración) y apunta su nombre.
2. Aplica las migraciones a `production` **a mano, tú**: `python scripts/migrate.py --url "<cadena de production>" --i-know-this-is-not-local`. La cadena va en tu terminal, no en un chat ni en un archivo del repo. `migrate.py` aplica en orden `000`, `013`, `014` y `015` (015 hace opcional `Orders.User_Id` y añade `Guest_Token`, para pedir sin cuenta; **hay que aplicarla antes de actualizar el backend de la VM**, que sin ella falla al crear pedidos). Primero corre `python scripts/migrate.py --status` con la misma URL para ver qué falta.
3. `migrate.py` rechaza hosts remotos: añade el host de Neon a `MIGRATE_ALLOWED_HOSTS` solo en esa terminal.
4. Sin `--seed` a menos que quieras el catálogo de ejemplo. Si la base viene de la copia de datos de Azure SQL (Fase 11, `copy_data.py`), haz esa copia antes de abrir al público.
5. La migración 012 (Pey) **no** está en `migrations/`: sigue como borrador y no se aplica.

### 2. VM de Oracle: backend

1. Usuario y carpeta: `sudo useradd -r -m -d /opt/foodstack foodstack`, clona el repo en `/opt/foodstack/app` (rama o commit que decidas desplegar).
2. Entorno: `python3 -m venv /opt/foodstack/venv && /opt/foodstack/venv/bin/pip install -r requirements.txt` (la VM trae Python 3.12; CI prueba con 3.11).
3. Variables: crea `/etc/foodstack/api.env` a partir de `deploy/api.env.example` (`chmod 600`, dueño root). Rellena `DATABASE_URL` (pooled, con `-pooler`), genera `JWT_SECRET_KEY` y `FLASK_SECRET_KEY` con `python -c "import secrets; print(secrets.token_urlsafe(48))"`. Las llaves de proveedores pueden quedar vacías: esa función queda apagada.
4. Servicio: copia `deploy/foodstack-api.service` a `/etc/systemd/system/`, luego `sudo systemctl daemon-reload && sudo systemctl enable --now foodstack-api` y `journalctl -u foodstack-api -f`.
5. Caddy: agrega el bloque de `deploy/Caddyfile.foodstack` al Caddyfile que ya sirve `martin.bajatek.com`, luego `sudo caddy validate --config /etc/caddy/Caddyfile && sudo systemctl reload caddy`. Crea antes `/var/log/caddy` si no existe, o quita el bloque `log`.
6. Firewall: puertos 80 y 443 abiertos en la lista de seguridad de Oracle y en el firewall de la VM (ya lo están si Caddy sirve el otro dominio). El 8000 queda solo en `127.0.0.1`.
7. Prueba: `curl https://api.foodstack.bajatek.com/api/test` y `curl https://api.foodstack.bajatek.com/api/store`.
8. Revisa el `X-Forwarded-For` real: registra una petición y confirma que llega tu IP y no la del proxy. Si la IP no es la tuya, no dejes `TRUSTED_PROXY_HOPS=1`.

### 3. Cloudflare DNS (zona `bajatek.com`)

| Nombre | Tipo | Destino | Proxy |
|---|---|---|---|
| `api.foodstack` | `A` | IP pública de la VM | **DNS only** (nube gris) |
| `foodstack` | `CNAME` | `<proyecto>.pages.dev` (lo crea Pages al añadir el dominio personalizado) | proxied |

### 4. Cloudflare Pages (frontend)

1. Crea el proyecto conectado al repo `Krackenslung/Food-Stack` en GitHub.
2. Rama de producción: la que decidas (ver paso 7). Otras ramas dan vistas previas.
3. Ajustes de build:
   - **Root directory:** `frontend`
   - **Build command:** `npm ci && npm run build`
   - **Build output directory:** `dist`
   - **Node:** 22 (variable `NODE_VERSION=22`)
4. Variables de entorno (se leen **al compilar**, hay que volver a desplegar si las cambias):
   - `VITE_API_BASE_URL=https://api.foodstack.bajatek.com/api`
   - `VITE_GOOGLE_CLIENT_ID=<client id web>` (si ya lo tienes)
   - `VITE_STRIPE_PUBLISHABLE_KEY=<pk_...>` (si ya lo tienes)
   - `VITE_MOCK_API=false`
5. Añade el dominio personalizado `foodstack.bajatek.com` en el proyecto.
6. Las rutas del SPA salen de `frontend/public/_redirects` y las cabeceras de `_headers`; no hace falta nada más.

### 5. Proveedores y dominio nuevo

- **Google OAuth** (cliente web): orígenes JavaScript autorizados `https://foodstack.bajatek.com` y `http://localhost:5173`. El flujo es Google Identity (ID token), no hay URI de redirección propia que añadir; si tu cliente tiene redirects configurados, agrega ahí el dominio nuevo.
- **Stripe:** endpoint de webhook `https://api.foodstack.bajatek.com/api/payments/webhook`; su secreto (`whsec_...`) va en `STRIPE_WEBHOOK_SECRET` en `/etc/foodstack/api.env`. Empieza con llaves de prueba.
- **Google Maps** (solo con despacho de entregas, hoy apagado): restringe la llave por IP de la VM (Geocoding y Routes se llaman desde el servidor). La llave nunca va en el frontend.
- **Uber Direct y Pey:** se quedan apagados (`DELIVERY_DISPATCH_ENABLED=0`, `PEY_ENABLED=0`). Pey además necesita tu revisión del borrador 012.
- Cada cambio en `/etc/foodstack/api.env` pide `sudo systemctl restart foodstack-api`.

### 6. Modo demo (sin llaves ni API)

Para publicar el frontend con la API simulada (MSW), en Pages pon `VITE_MOCK_API=true` y **no** pongas `VITE_API_BASE_URL`, y vuelve a desplegar. Todo funciona en el navegador con datos de ejemplo: no hay pagos, ni cuentas reales, ni base de datos. Para pasar a producción real, cambia `VITE_MOCK_API=false`, define `VITE_API_BASE_URL` y vuelve a desplegar. Sin llaves de Stripe o Google, el backend real sale igual: esas funciones quedan apagadas (el pago en mostrador sigue funcionando).

### 7. Apagar el deploy a Azure (importante antes de mergear)

`.github/workflows/main_foodstack-api-jl.yml` se ejecuta en **cada push a `main`**. Antes de mergear la PR #3 o la #4:

- **Opción A (sin tocar código):** GitHub → Actions → "Build and deploy Python app to Azure Web App - foodstack-api-jl" → menú `⋯` → **Disable workflow**.
- **Opción B (en el repo):** quitar el disparador `push` del archivo o borrarlo, en una PR aparte. Esa PR también dispara el deploy al mergearse, así que hazla después de la opción A, o desactiva el workflow primero.

Cloudflare Pages desplegará solo la rama de producción que elijas; mientras Azure siga activo, un merge a `main` lo despliega allí también.

### 8. Antes del primer merge a `main`

- PR #3 sigue abierta y sin mergear. Los commits locales de la rama aún no están en la PR: decide si los empujas para que corra CI.
- Pasa los pasos 1 a 5 antes de abrir el dominio al público.

## Comprobación final

1. `https://foodstack.bajatek.com` carga y muestra el menú (viene de `/api/menu` de la API).
2. Regístrate: en las cookies del navegador deben aparecer `auth_token` (HttpOnly, host `api.foodstack...`) y `csrf_token` (dominio `foodstack.bajatek.com`).
3. Haz un pedido en mostrador: debe responder 201, no 403 `CSRF_FAILED`.
4. Recarga una ruta profunda, por ejemplo `/menu`: debe cargar, no dar 404.
5. Haz 25 intentos de inicio de sesión fallidos desde una IP: debe responder 429 solo a esa IP.

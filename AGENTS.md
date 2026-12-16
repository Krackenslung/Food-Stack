# FoodStack · Guía para Codex y Claude Code

## Antes de trabajar

Lee la sección pertinente de [CLAUDE.md](./CLAUDE.md), la documentación técnica compartida, y el encargo vigente del equipo. Las etiquetas Current y Target, las casillas del roadmap y los comandos de ejemplo requieren contraste con la rama elegida. Un ejemplo de despliegue, migración o cambio funcional no concede permiso para ejecutarlo.

Comprueba el directorio, `git status --short --branch`, `git remote -v` y el SHA. Para este hackatón Martín indicó `https://github.com/Krackenslung/Food-Stack.git`. Si otra fuente menciona un repositorio distinto, conserva los remotos y aclara la base con el equipo. Puedes inspeccionar ramas sin cambiar el checkout con `git show <ref>:<ruta>` y `git ls-tree`.

Sigue la ruta real desde la pantalla o el blueprint hasta el servicio, repositorio y esquema. Revisa las pruebas, las banderas de configuración y el modo MSW. En el relevo indica si una capacidad está especificada, existe en código, pasó con dobles o se verificó de extremo a extremo. Cita rama, SHA y archivos.

## Trabajo simultáneo

- Acordar un SHA base, un responsable por entrega y los archivos compartidos antes de comenzar una funcionalidad. Trabajar en ramas y, si se comparte máquina, en worktrees distintos. Usar la convención de ramas de CLAUDE.md y dirigir los PR de cada entrega a la rama de integración acordada.
- Asignar un único editor por ronda a la numeración de migraciones, los contratos y tipos, el registro de blueprints, el contenedor de servicios, las rutas y los archivos de traducción compartidos. Intercambiar ejemplos sin datos personales para desarrollar con dobles.
- Antes de cambiar de rama, comparar las copias locales de CLAUDE.md con la versión de destino. Un archivo local sin seguimiento puede coincidir con una ruta versionada en otra rama. Conservar ambas versiones hasta acordar cómo conciliarlas. Revisar también cambios locales ajenos antes de editar. Evitar checkout forzado, reset destructivo, limpieza de archivos o reescritura de historial compartido.
- Entregar el SHA, alcance, archivos tocados, pruebas ejecutadas, dependencias y decisiones pendientes. Reservar los cambios del roadmap para el responsable de documentación y la tarea autorizada.

## Arquitectura y decisiones

Respetar la arquitectura de la **rama aprobada**. En las ramas con servicios, Flask registra blueprints bajo `/api`. Mantener los controladores delgados, el cálculo y las transiciones en los servicios, los puertos en `backend/Services/ports.py` y el SQL parametrizado y los adaptadores en infraestructura. Conservar el contrato HTTP, la autorización por rol y propietario, y la compatibilidad que esa rama ofrece. En React, reutilizar el cliente tipado, los componentes, tokens, traducciones EN/ES y el marco Figma correspondiente.

Para precios, tarifas, estados, credenciales de usuarios, autenticación, roles, tipos o nombres de columnas y contratos públicos, obtener la aprobación indicada en CLAUDE.md antes de cambiar el comportamiento. En fase 10, el proveedor oficial es Pey mediante CoDi. Usar los contratos, el roadmap y las decisiones pendientes de [docs/phase-10.md](docs/phase-10.md). Registrar la aprobación del equipo para esquema, moneda y transición. Cualquier prueba real usa el mecanismo aislado de un centavo bajo autorización expresa. Verificar el abono con la API autenticada y conservar los casos inciertos para conciliación. La infraestructura de webhook en Oracle/Caddy y el siguiente ensayo real los coordina el equipo de Martín.

## Git, datos y despliegues

- Respetar el alcance de cada sesión. En reconocimiento se permiten inspección y documentación local. Commits, push, merge, ejecución de workflows, despliegues y cambios funcionales requieren un encargo que los autorice. Antes de una futura integración revisar la rama de destino y su YAML de Actions. Un push a `main` puede desplegar en Azure.
- Las migraciones y seeds autorizados se prueban solo en un PostgreSQL local o en una rama de desarrollo de Neon identificada (`MIGRATE_ALLOWED_HOSTS`), nunca en la rama `production`. Las pruebas de integración usan una base desechable dedicada. Verificar destino sin imprimir credenciales, conservar las migraciones aplicadas, añadir la siguiente migración idempotente y respetar el borrado lógico. Nunca ejecutar automáticamente el script manual de auditoría ni saltar la protección del runner. Producción queda a cargo de su responsable.
- Martín facilitará el entorno por un canal privado. Mantener fuera de Git los `.env`, perfiles de publicación, claves y secretos del webhook de Pey, perfiles de pago y datos personales. Comprobar la exclusión efectiva de cualquier archivo nuevo antes de crear secretos. Documentar solo nombres de variables en las plantillas. Las variables `VITE_*` son públicas.
- Elegir las comprobaciones que existan en la rama. Las pruebas unitarias usan dobles para proveedores externos. Identificar expresamente el destino antes de ejecutar pruebas SQL o E2E reales. Registrar qué se verificó y qué requiere entorno o aprobación.

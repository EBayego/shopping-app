# Actualización programada de catálogo y precios

## Scheduler elegido

La automatización usa un workflow efímero de GitHub Actions
(`.github/workflows/ingestion-scheduler.yml`) una vez al día a las 03:17 UTC
(05:17 en Madrid en verano, 04:17 en invierno). Cada invocación
ejecuta `pnpm ingest:scheduler`, pide a Supabase que encole únicamente los
trabajos vencidos y drena la cola hasta el límite configurado. No existe un
servidor o worker residente.

GitHub Actions solo aporta el pulso. Supabase es la fuente de verdad para la
cadencia, el estado, los reintentos y la exclusión mutua. Esto reutiliza la CLI,
los pipelines, `refresh_requests`, `provider_sync_runs` y `provider_health` ya
existentes, y permite ejecutar exactamente el mismo tick en local.

## Configuración

La única fila de `ingestion_runtime_config` centraliza la política:

| Campo                                 | Valor inicial | Uso                                            |
| ------------------------------------- | ------------: | ---------------------------------------------- |
| `price_refresh_interval_minutes`      |          4320 | Cadencia de `PRICE_REFRESH` (72 horas)         |
| `catalog_sync_interval_minutes`       |          4320 | Cadencia de `CATALOG_SYNC` (72 horas)          |
| `refresh_request_max_attempts`        |             3 | Máximo de intentos por solicitud               |
| `refresh_request_retry_delay_minutes` |            15 | Espera entre intentos                          |
| `max_jobs_per_tick`                   |            50 | Límite de trabajos por invocación              |
| `running_timeout_minutes`             |           120 | Lease de recuperación de workers interrumpidos |

`CATALOG_SYNC` debe conservar una frecuencia menor o igual que `PRICE_REFRESH`; la base
de datos valida esa relación. Para cambiar la política:

```sql
update public.ingestion_runtime_config
set price_refresh_interval_minutes = 4320,
    catalog_sync_interval_minutes = 4320,
    refresh_request_max_attempts = 3
where singleton;
```

`provider_job_schedules` conserva la configuración de cada provider, tipo de
trabajo y código postal. Al despachar, Mercadona agrupa los códigos verificados
por almacén y Eroski usa un solo trabajo para su tienda pública. DIA y Alcampo
mantienen sus trabajos por código postal. En Mercadona, un código nuevo o
verificado hace siete días o más se vuelve a resolver. Si el almacén resuelto
ya tiene un catálogo completo dentro de su cadencia, se reutiliza.

El dispatcher descubre códigos a partir de listas y mercados conocidos. Los
scopes individuales también se pueden crear explícitamente:

```sql
insert into public.provider_job_schedules (
  retailer_id, request_type, postal_code
)
select id, 'PRICE_REFRESH', '50009'
from public.retailers
where code = 'DIA'
on conflict (retailer_id, request_type, postal_code) do nothing;
```

En cada tick, los refreshes de precio seleccionan productos de listas activas,
ofertas stale/very-stale y productos indicados en solicitudes manuales usando
la política de frescura. Cuando están en curso o listos para ejecutarse ambos
trabajos del mismo mercado, el catálogo tiene prioridad. El refresco programado
omite las ofertas que ya cubrió un catálogo completo o un refresco programado
reciente. Las solicitudes manuales conservan su selección explícita.

El pulso diario atiende solicitudes manuales y reintentos en el siguiente tick,
aunque su delay configurado sea de 15 minutos. No se garantiza ejecución exacta
a las 72 horas: un retraso o fallo de GitHub Actions desplaza el siguiente tick.
El aviso de precio desactualizado empieza a los 14 días y el de precio muy
antiguo a los 30 días. Se conserva el `observed_at` de cada observación.
Aplica las migraciones de ingesta y frescura antes de ejecutar el worker
actualizado en Supabase remoto.

## Retención y liberación de espacio

`dispatch_due_provider_jobs()` ejecuta automáticamente
`private.cleanup_ingestion_history()` antes de encolar trabajos, incluso si
no hay ingestas vencidas. No requiere habilitar `pg_cron`.

- `price_history`: conserva 90 días desde `created_at`.
- `provider_sync_runs`: elimina ejecuciones terminadas hace más de 30 días.
- `refresh_requests`: elimina solicitudes `SUCCEEDED`/`FAILED` terminadas
  hace más de 30 días; conserva `PENDING` y `RUNNING`.
- `admin_audit_log`: conserva 90 días.

Cada tick elimina hasta 5.000 filas por tabla, con locks que omiten filas en uso.
La retención requiere ticks exitosos y no es un límite absoluto en MB: un volumen
mayor que la limpieza diaria puede dejar un backlog. Los productos nuevos,
mercados y datos de usuario también pueden aumentar el tamaño. No se eliminan
catálogo actual, clasificaciones manuales, usuarios, grupos ni listas.

La migración `20261003090000_ingestion_cadence_and_retention.sql` configura la
cadencia y permite precios y catálogo con el mismo intervalo. Deja los schedules
habilitados vencidos para que el primer tick los atienda. Aplícala con
`pnpm exec supabase db push --linked` antes de activar el workflow modificado;
también puede ejecutarse su contenido completo en el SQL Editor si no dispones
de una conexión CLI. No crea otra automatización de limpieza.

`TRUNCATE` ya devuelve el espacio ocupado por las tablas vaciadas; no necesita
`VACUUM`. Después de `DELETE`, autovacuum permite reutilizar espacio. Si deseas
ejecutar un vacuum manual, selecciona **una sola sentencia** y ejecútala sola:

```sql
vacuum (analyze) public.price_history;
```

Ejecuta las demás tablas por separado, sin `BEGIN`/`COMMIT` ni otras sentencias
en la misma petición: PostgreSQL prohíbe `VACUUM` dentro de una transacción.
`VACUUM FULL` solo se justifica tras medir bloat, durante mantenimiento y con
espacio temporal disponible; bloquea la tabla. No se ejecuta desde la función.

Si anteriormente se habilitó otro job de `pg_cron`, su histórico
`cron.job_run_details` necesita retención independiente. Esta solución no
crea registros en esa tabla.

## Entornos

Actualmente hay un único proyecto Supabase remoto. El workflow ejecuta un solo
tick contra ese proyecto usando estos Repository Secrets:

- `SUPABASE_URL`: URL del proyecto Supabase remoto.
- `SUPABASE_SECRET_KEY`: secret key server-side del mismo proyecto.

Development continúa usando Supabase local y una ejecución manual. Las builds
móviles que apunten al mismo proyecto remoto comparten su catálogo y sus
precios; no necesitan un scheduler independiente.

Los workflows programados usan la rama por defecto del repositorio, actualmente
`develop`. Cuando exista un segundo proyecto Supabase para producción, se deben
separar sus credenciales y su ciclo de despliegue antes de añadir un segundo
tick. No definas la secret key como variable `EXPO_PUBLIC_*`.

## Bootstrap de retailers y catálogo

Los registros operativos de DIA, Mercadona, Alcampo y Eroski se crean mediante
migraciones, por lo que existen después de `supabase db push` sin ejecutar el
seed. `seed.sql` solo contiene mercados, productos, matches, precios y ofertas
demo para desarrollo local.

El primer tick descubre los códigos postales presentes en `shopping_lists` y
`retailer_market_postal_codes`, crea los correspondientes
`provider_job_schedules`, encola los trabajos vencidos y los procesa. Para
comprobar el bootstrap de un entorno:

```sql
select code, operational_status, capabilities
from public.retailers
order by code;

select retailer_id, request_type, postal_code, enabled, next_run_at
from public.provider_job_schedules
order by postal_code, request_type, retailer_id;

select status, request_type, postal_code, count(*)
from public.refresh_requests
group by status, request_type, postal_code
order by postal_code, request_type, status;
```

Mercadona, Alcampo, DIA y Eroski disponen de estrategia de catálogo. DIA obtiene el
árbol desde `menu-data` y recorre las páginas PLP de cada subcategoría, además
de conservar su búsqueda bajo demanda. Eroski inicia una sesión anónima limpia,
usa la tienda pública de alimentación `157` y recorre el HTML y la paginación
Tapestry de las categorías. También ofrece búsqueda y refresh directo mediante
`/productdetail/{id}-x/`. Como esa tienda no se resuelve desde el código postal,
sus precios son orientativos y el retailer permanece `DEGRADED`.

DIA consulta la ficha `pdp-back/{sku}` para refrescar precios conservando las
condiciones Club y las promociones. Alcampo obtiene todos los IDs de una
categoría desde `catalogue.data.productGroups` y consulta sus datos en lotes;
el `ItemList` visible solo contiene el primer bloque de productos.

La [auditoría de providers del 4 de octubre de 2026](ingestion-provider-audit.md)
documenta los endpoints comprobados, la limitación de mercado de Eroski y los
bloqueos intermitentes de Alcampo por AWS WAF.

## Variables y secretos

La CLI necesita:

- `SUPABASE_URL`
- `SUPABASE_SECRET_KEY` (`sb_secret_...`)
- `REFRESH_WORKER_ID` (opcional)

Configura las dos primeras como Repository Secrets con esos nombres. Para local
usa un `.env` no versionado o variables de sesión; el repositorio solo incluye
`tooling/ingest/.env.example` con valores ficticios.

`SUPABASE_SECRET_KEY` es exclusivamente server-side: nunca debe aparecer en
`apps/mobile`, código enviado al navegador, variables `EXPO_PUBLIC_*`, URLs ni
logs. El runtime REST la envía únicamente en el header `apikey`; no la duplica
como `Authorization: Bearer`, porque las nuevas secret keys son opacas y no son
JWT. Consulta la [guía oficial de API keys de Supabase](https://supabase.com/docs/guides/getting-started/api-keys).

## Ejecución manual

Con las variables cargadas, el mismo tick usado por GitHub Actions se ejecuta
con:

```bash
pnpm ingest:scheduler
```

Para consumir exactamente una solicitud ya encolada:

```bash
pnpm ingest:worker
```

La CLI de diagnóstico sigue disponible para un refresh dirigido:

```bash
pnpm ingest refresh --provider dia --postal-code 50009 --product-id 261354
```

## Pausas y estados

Marcar un provider como `DISABLED` desde el admin impide nuevas solicitudes y
el claim de solicitudes pendientes. No elimina configuración ni historial. Al
reactivarlo, los schedules vencidos se atienden en el siguiente tick.

`DEGRADED` sí se ejecuta: conserva la política existente de concurrencia por
provider, retries con backoff y circuit breaker. Para pausar solo un scope sin
deshabilitar todo el provider:

```sql
update public.provider_job_schedules
set enabled = false
where id = '<schedule-id>';
```

## Fallos, locking y observabilidad

El claim usa `FOR UPDATE SKIP LOCKED`, por lo que varios ticks pueden consumir
solicitudes distintas. Un índice único parcial en `provider_sync_runs` impide
dos ejecuciones `running` del mismo `provider + market + strategy`. Los leases
vencidos se cierran como fallidos y las solicitudes huérfanas se recuperan.

Un fallo de provider se completa y se reprograma con delay hasta alcanzar el
límite de intentos. Después queda `FAILED`; los éxitos quedan `SUCCEEDED`
(equivalente operativo a `SUCCESS`). El runner continúa con la siguiente
solicitud, así que el fallo de un provider no bloquea los demás.

Cada pipeline persiste su run en `provider_sync_runs`, actualiza
`provider_health` y emite logs JSON. La cola conserva `PENDING`, `RUNNING`,
`SUCCEEDED` y `FAILED`, número de intentos, error saneado y worker. El workflow
conserva los logs estructurados de scheduler, retries y pipelines.

El cortacircuitos cuenta operaciones que agotan sus reintentos, no cada intento
individual. Los errores de transporte durante la resolución de mercado de
Eroski conservan su carácter transitorio. Los logs de retry y preflight incluyen
estado HTTP, tipo de transporte y código de red cuando existen, sin serializar
las causas completas ni las credenciales de sesión.

`ProviderAccessBlockedError` identifica denegaciones `401`/`403` y los challenges
WAF de Alcampo. No se reintentan inmediatamente; siguen contando para el
cortacircuitos. El scheduler conserva el código de salida 1 cuando uno o más
trabajos terminan en `FAILED`. Una salida parcial puede haber persistido precios
válidos aunque el tick termine con fallo.

Para Mercadona, un refresh de 500 o más productos obtiene los precios actuales
del catálogo y selecciona las ofertas solicitadas. Mantiene las consultas
individuales para selecciones pequeñas y SKUs ausentes del listado. La ausencia
en catálogo no retira productos: sigue siendo necesario confirmar un `404` por
ficha. El refresh conserva las fechas de observación recibidas y no actualiza
los metadatos de producto ni registra ausencias de un sync de catálogo.

## Acceso desde el entorno de ejecución

El scheduler del 4 de octubre de 2026 terminó con cinco trabajos fallidos por
denegaciones de acceso desde el runner hospedado. DIA y Eroski recibieron `403`,
Alcampo un challenge WAF y Mercadona tuvo errores `403` entre sus éxitos. La
comprobación local posterior funcionó para los tres providers que recibieron
`403`. Los detalles y las mediciones están en el apartado de seguimiento de la
[auditoría de providers](ingestion-provider-audit.md).

La siguiente validación se realiza con el workflow manual `Provider live tests`:
selecciona `provider=all` y activa `compare_runners`. Ejecuta las pruebas en
`ubuntu-latest`, `windows-latest` y `macos-latest` y conserva los resultados de
todos aunque uno falle. La comparación usa únicamente runners hospedados de
GitHub y no persiste datos en Supabase. Su opción está desactivada por defecto.
Incluye una prueba del refresh de Mercadona con al menos 500 IDs reales que
registra cuántas consultas de categoría y ficha necesita.

Según la [referencia de runners de GitHub](https://docs.github.com/en/actions/reference/runners/github-hosted-runners#ip-addresses),
Ubuntu y Windows utilizan Azure y macOS utiliza la nube propia de GitHub.
Compara los resultados antes de elegir otra etiqueta fija para el scheduler.
Cambiar el sistema operativo no garantiza resolver el bloqueo. El scheduler
continúa en `ubuntu-latest` hasta validar un destino alternativo; no se ha
instalado un runner propio.

Los trabajos que agotan intentos permanecen en `FAILED`. Después de solucionar
el acceso, solicita nuevos trabajos desde el admin o espera a la siguiente
cadencia. Volver a ejecutar el workflow no restablece los intentos ni fuerza
los scopes que todavía no están vencidos.

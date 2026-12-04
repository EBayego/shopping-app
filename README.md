# shopping-app

Beta end-to-end de una lista de compra compartida: identidad anónima, grupos e
invitaciones, colaboración Realtime, escritura offline con outbox, catálogo y
ofertas, entrada por voz y comparación de cesta por retailer.

Las [plantillas de compra](docs/shopping-templates.md) y la interpretación IA
incluyen [control premium configurable](docs/premium.md), instalado en modo
gratuito. La guía explica configuración de compras, publicación del interruptor
de servidor y vuelta al modo gratuito.

## Arquitectura y monorepo

```text
Expo mobile ── public anon key ──> Supabase Auth/Postgres/Realtime
     │                                  ▲
     └── SQLite cache + outbox           │ service-role (solo backend)
                                        │
providers -> ingestion/scheduler/worker ┘
                         │
                         └── admin SSR interno
```

- `apps/mobile`: Expo Router, React Native, TanStack Query, SecureStore y
  SQLite. PostgreSQL es la fuente de verdad; SQLite permite lectura optimista y
  replay idempotente.
- `apps/admin`: servidor SSR interno con Basic Auth; no entrega service-role al
  navegador.
- `packages/domain`: dominio y comparador determinista.
- `packages/database`: tipos generados desde PostgreSQL.
- `packages/ingestion`: persistencia, matching, retry/backoff, circuit breaker y
  refresh de precios.
- `packages/product-normalization`, `packages/retailer-contracts` y
  `packages/voice-parser`: normalización, contratos y parser de voz.
- `providers/*`: adaptadores aislados por retailer.
- `tooling/ingest`: CLI, scheduler y consumidor de refresh requests.
- `supabase`: configuración local, migraciones, seed demo y pgTAP.

Los cambios concurrentes de cantidad se aplican mediante RPCs atómicas. Cada
operación lleva un UUID idempotente; el outbox conserva orden, reintenta al
recuperar red y después reconcilia el snapshot. Los triggers emiten broadcasts
privados `group:<uuid>` autorizados por membresía.

## Requisitos

- Node.js 22.
- pnpm 11.20.0 mediante Corepack.
- Docker Desktop para Supabase local.
- Android Studio/JDK para builds Android locales; macOS/Xcode para iOS local.
- Una development build (Expo Go no incluye el módulo nativo de voz).
- Para builds cloud: cuenta Expo/EAS. Para staging/production: proyectos
  Supabase separados.

## Instalación y desarrollo local

```powershell
corepack enable
pnpm install --frozen-lockfile
pnpm supabase:start
pnpm supabase:reset
pnpm exec supabase status -o env
Copy-Item apps/mobile/.env.example apps/mobile/.env
```

Rellena `apps/mobile/.env` con URL y public anon/publishable key. En Android
Emulator usa normalmente `http://10.0.2.2:54321`; en un dispositivo, la IP LAN
del host. Conserva `APP_ENV=development`,
`EXPO_PUBLIC_APP_SCHEME=shopping-app-dev` y usa el código postal `50009` para el
catálogo demo.

```powershell
pnpm --filter @shopping-app/mobile android
pnpm --filter @shopping-app/mobile start
```

La primera orden compila/instala el development client; la segunda inicia Metro
para ejecuciones posteriores. El seed contiene fixtures realistas de “leche
semidesnatada” y cuatro ofertas sin llamadas externas.

## Entornos y variables

Hay ejemplos sin secretos en `.env.example`, `.env.development.example`,
`.env.staging.example` y `.env.production.example`. Cada entorno necesita su
propio Supabase y sus propias credenciales:

| Variable                           | Dónde              | Sensibilidad              |
| ---------------------------------- | ------------------ | ------------------------- |
| `APP_ENV`                          | build Expo         | pública                   |
| `EXPO_PUBLIC_APP_SCHEME`           | bundle móvil       | pública                   |
| `EXPO_PUBLIC_SUPABASE_URL`         | bundle móvil       | pública                   |
| `EXPO_PUBLIC_SUPABASE_ANON_KEY`    | bundle móvil       | pública, limitada por RLS |
| `SUPABASE_URL`                     | ingest/admin       | servidor                  |
| `SUPABASE_SECRET_KEY`              | ingest/scheduler   | secreta                   |
| `SUPABASE_SERVICE_ROLE_KEY`        | admin              | secreta                   |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | admin              | secretas                  |
| `REFRESH_WORKER_ID`                | workers            | no secreta                |
| `RUN_LIVE_PROVIDER_TESTS`          | tests manuales     | no secreta                |
| `OPENAI_API_KEY`                   | Supabase Functions | secreta                   |
| `OPENAI_EXTRACTION_MODEL`          | Supabase Functions | no secreta                |
| `OPENAI_EXTRACTION_REASONING`      | Supabase Functions | no secreta                |

Nunca pongas secret/service-role bajo `EXPO_PUBLIC_*`. Los valores de staging y
production deben vivir en el gestor de secretos del host, GitHub Environments y
EAS Environment Variables, no en Git.

Las variantes móviles son independientes:

| Perfil      | Identifier iOS/Android           | Scheme                 | Distribución               |
| ----------- | -------------------------------- | ---------------------- | -------------------------- |
| development | `com.shoppingapp.mobile.dev`     | `shopping-app-dev`     | development client interno |
| staging     | `com.shoppingapp.mobile.staging` | `shopping-app-staging` | interna                    |
| production  | `com.shoppingapp.mobile`         | `shopping-app`         | stores                     |

## Supabase: local, staging y production

Local usa Docker, anonymous auth y Realtime definidos en
`supabase/config.toml`:

```powershell
pnpm supabase:start
pnpm supabase:reset
pnpm supabase:test
pnpm supabase:types
pnpm supabase:stop
```

`supabase:reset` aplica en orden todos los archivos de `supabase/migrations` y
después `supabase/seed.sql`. El seed es solo local/demo: `db push` no lo aplica.
No ejecutes `seed.sql` en staging o production. Crea cambios de esquema como
nuevas migraciones; no edites una ya desplegada. Regenera y versiona
`packages/database/src/database.types.ts` tras cambiar el esquema.

Para cada backend remoto, crea un proyecto independiente, habilita Anonymous
Sign-Ins y verifica Realtime. Después:

```powershell
pnpm exec supabase login
pnpm exec supabase link --project-ref YOUR_PROJECT_REF
pnpm exec supabase db push --dry-run
pnpm exec supabase db push
pnpm exec supabase secrets set --env-file supabase/.env.local
pnpm exec supabase functions deploy extract-shopping-intents
```

Ejecuta primero contra staging, valida el checklist y repite el link/push con el
project ref de production. Haz backup y revisa el plan SQL antes de production.
Las credenciales del admin/worker se configuran en sus runtimes Node. La
`OPENAI_API_KEY` debe configurarse como secreto de Supabase y nunca como
`EXPO_PUBLIC_*`. Crea un proyecto de OpenAI con facturación y acceso a los
modelos elegidos; la suscripción de ChatGPT no configura esta API.
Guarda en el archivo ignorado `supabase/.env.local` únicamente:

```dotenv
OPENAI_API_KEY=YOUR_SERVER_ONLY_KEY
OPENAI_EXTRACTION_MODEL=gpt-6-luna
OPENAI_EXTRACTION_REASONING=none
```

No añadas claves `SUPABASE_*` al archivo que se envía a `secrets set`: el
runtime proporciona URL y service-role. Puedes cambiar la extracción a
`gpt-5.6-luna` y el razonamiento a `low`, y comparar con el corpus opt-in.
OpenAI solo interpreta texto; no se usa ninguna API de transcripción de audio.
Para probar la función localmente, ejecuta en otro terminal:

```powershell
pnpm exec supabase functions serve extract-shopping-intents --env-file supabase/.env.local
```

## Providers e ingestión

Estado funcional de beta:

| Provider  | Estado              | Capacidades confirmadas                                             |
| --------- | ------------------- | ------------------------------------------------------------------- |
| DIA       | ACTIVE              | búsqueda, catálogo paginado y refresh por mercado                   |
| Mercadona | ACTIVE              | catálogo por categorías y refresh; sin búsqueda live confirmada     |
| Alcampo   | DEGRADED            | catálogo y refresh; WAF intermitente limita barridos completos      |
| Eroski    | DEGRADED            | catálogo, búsqueda y refresh con tienda pública; precio orientativo |
| DISABLED  | ninguno por defecto | se puede pausar desde admin                                         |

La app nunca consulta al retailer: busca en PostgreSQL. Ejemplos de ingesta:

```powershell
pnpm ingest --provider dia --postal-code 50009 --query "leche"
pnpm ingest refresh --provider dia --postal-code 50009
pnpm ingest:worker
pnpm ingest:scheduler
```

Usa `--dry-run` para inspección cuando la estrategia lo admita. La ingesta de
catálogo Mercadona se crea desde la planificación del scheduler, no desde un
flag de búsqueda manual. El scheduler de
`.github/workflows/ingestion-scheduler.yml` ejecuta cada 30 minutos un único job
contra el proyecto Supabase remoto configurado en los Repository Secrets
`SUPABASE_URL` y `SUPABASE_SECRET_KEY`. Evita runs concurrentes por scope, usa
leases/`SKIP LOCKED`, reintentos y conserva auditoría. Bootstrap, operación y
pausas: `docs/ingestion-scheduler.md`.

## Mobile, deep links y voz

La interpretación con AI desactivado, su vocabulario compartido y los comandos de
evaluación se describen en [Interpretación local de voz](docs/local-voice-parser.md).

`apps/mobile/app.config.ts` valida la variante, configura identifiers, scheme,
icon/splash placeholder y permisos iOS/Android. Las invitaciones nuevas usan seis
cifras y enlaces `https://shoppingapp.ebia.cloud/join/CODE`, con siete días de
validez y hasta 100 usos. Los códigos caducados pueden asignarse de nuevo y las
invitaciones antiguas se conservan. Configuración del subdominio del VPS y de los
App Links / Universal Links: [docs/invitation-links.md](docs/invitation-links.md).
Los schemes por variante siguen disponibles como respaldo. Anonymous Auth
se restaura desde SecureStore; desinstalar la app puede perder esa identidad
hasta que se vincule una cuenta.

En Ajustes, una identidad anónima sin grupos solo ofrece iniciar sesión. Con
grupos también puede proteger sus datos vinculando una cuenta. Una sesión iniciada
muestra únicamente sus proveedores vinculados y el botón de cerrar sesión; este
espera a que no haya cambios locales pendientes y limpia la caché sincronizada
antes de cambiar de identidad. Se usa Google y Apple mediante OAuth
PKCE. La vinculación conserva la identidad anónima y sus datos; iniciar sesión
con una cuenta existente sustituye la sesión local después de mostrar una
advertencia. Para habilitarlo en cada proyecto Supabase remoto:

1. Activa **Enable Manual Linking** en Authentication > Providers.
2. Configura Google y Apple con sus credenciales propias del entorno.
3. Añade `shopping-app-dev://auth/callback`,
   `shopping-app-staging://auth/callback` o
   `shopping-app://auth/callback` a las redirect URLs permitidas según la
   variante desplegada.

Los secretos de Google y Apple nunca forman parte del bundle móvil. La
configuración local deja ambos proveedores desactivados hasta que existan
credenciales válidas.

Voz requiere una build Android/iOS con el módulo nativo (no Expo Go) y un
dispositivo con reconocimiento disponible.
Solo solicita permisos al empezar, muestra transcript/preview y añade únicamente
las líneas confirmadas. La voz siempre se convierte a texto con el transcriptor
nativo habitual, sin llamadas a OpenAI para el audio. Con `AI` desactivado,
el parser local interpreta ese texto. Con `AI` activado, `gpt-6-luna` extrae
productos, cantidades, tamaños, envases, variantes y marcas del texto completo
con JSON Schema estricto, a través de una función autenticada de Supabase.
Solo se envía el texto a OpenAI, nunca audio. El reconocedor nativo puede utilizar
los servicios del sistema operativo; no se fuerza reconocimiento offline.
Máximo 8000 caracteres y 40 productos. La función tiene timeout de 45 segundos
y el cliente de 60 segundos.
Si falla la interpretación, se conserva el texto para reintentar sin grabar o
utilizar explícitamente el parser local. Los productos ambiguos requieren selección.

La migración `20261003100000_voice_ai_and_package_type.sql` conserva el tipo de
envase en un enum nullable (4 bytes cuando está presente, sin índice adicional).
Las agrupaciones anidadas se aplanan a envases individuales con su tamaño; el
texto original confirmado conserva la agrupación dicha. No se almacenan audio,
respuestas completas de IA, prompts ni historiales de peticiones. Los contadores
de cuota ocupan como máximo una fila por usuario y una global; se reutilizan
y se eliminan con el usuario. La migración posterior
`20261003110000_voice_ai_text_only.sql` elimina únicamente los contadores de audio
obsoletos y rechaza ese ámbito de cuota, incluso si la primera migración ya se
había aplicado. Límite de extracción: 6 peticiones/minuto/usuario,
60/día/usuario y 500/día globales (UTC), contando también los intentos fallidos.
Las sesiones anónimas autenticadas de la app están sujetas a esos mismos límites.

La extracción usa Responses con `store: false`, sin herramientas y con prompt
versionado en código. No significa retención cero por parte del proveedor:
consulta [los controles de datos de OpenAI](https://developers.openai.com/api/docs/guides/your-data).
Antes de producción, aplica las migraciones, despliega `extract-shopping-intents` y la
actualización móvil, revoca las credenciales del proveedor anterior y prueba voz
en dispositivos Android/iOS reales. Los tests normales no consumen API.

Si llegaste a desplegar la antigua función de audio, elimínala del proyecto
Supabase objetivo y retira su variable obsoleta del servidor (también del archivo
local de secretos si la añadiste):

```powershell
pnpm exec supabase functions delete transcribe-audio
pnpm exec supabase secrets unset OPENAI_TRANSCRIPTION_MODEL
```

No uses `functions deploy --prune`: podría eliminar otras funciones ajenas a voz.
Genera otra APK después de actualizar el código y retirar las dependencias de
audio; las instrucciones de build de abajo siguen siendo válidas.

Comparación manual (consume API, clave solo en el entorno del terminal):

```powershell
$env:RUN_LIVE_VOICE_AI_TESTS='true'
# OPENAI_API_KEY debe estar ya configurada de forma segura en este terminal.
$env:OPENAI_EVAL_MODELS='gpt-6-luna,gpt-5.6-luna'
pnpm exec vitest run packages/voice-parser/src/ai-contract.live.test.ts
```

Repite con `OPENAI_EXTRACTION_REASONING=low` para comparar precisión, latencia
y tokens. El corpus es inicial: añade transcripciones reales anonimizadas antes
de afirmar una mejora cuantificada. Estos tests validan texto, no micrófonos ni
la precisión de reconocimiento del audio.

### Android

Build local de desarrollo:

```powershell
pnpm --filter @shopping-app/mobile android
```

Build EAS interno o production:

```powershell
pnpm dlx eas-cli login
Set-Location apps/mobile
pnpm dlx eas-cli init
pnpm dlx eas-cli build --platform android --profile staging
pnpm dlx eas-cli build --platform android --profile production-apk
pnpm dlx eas-cli build --platform android --profile production
```

Antes configura en EAS las dos variables públicas Supabase del entorno. EAS
solicitará o reutilizará el keystore; conserva su custodia. Verifica el enlace
de invitación y voz sobre el AAB/APK resultante.

`production-apk` genera una APK release instalable directamente con el nombre,
identifier, scheme y canal de producción. Usa las variables del entorno EAS
`production`: si comparte backend con staging, configura allí la misma URL y
clave pública de Supabase. `production` genera un AAB para Google Play.

`app.json` registra `expo-build-properties`, heredado por `app.config.ts`,
para comprimir bibliotecas nativas en la APK y habilitar minificación R8 y
eliminación de recursos no utilizados en builds release. El tamaño final debe
medirse después de compilar y las funciones nativas deben probarse en un
dispositivo. `supabase db push` solo es necesario si hay migraciones pendientes;
se ejecuta desde la raíz del repositorio y no forma parte de la compilación.

### iOS

En macOS, build local: `pnpm --filter @shopping-app/mobile ios`. Desde cualquier
host, EAS cloud:

```powershell
Set-Location apps/mobile
pnpm dlx eas-cli build --platform ios --profile staging
pnpm dlx eas-cli build --platform ios --profile production
```

Se necesita Apple Developer, bundle id registrado y certificados/provisioning.
EAS puede administrarlos con autorización. La publicación final requiere
metadatos, privacidad, icono de marketing definitivo y revisión en App Store
Connect; los assets actuales son placeholders técnicos.

## Admin

```powershell
Copy-Item apps/admin/.env.example apps/admin/.env
pnpm admin
```

Escucha en `127.0.0.1:4010`. Si se expone, usa proxy HTTPS, control de red y rate
limiting. Sus acciones usan RPCs service-role, registran `admin_audit_log` y
encolan refreshes; el navegador no llama providers.

## Tests y validación end-to-end

```powershell
pnpm lint
pnpm typecheck
pnpm test
pnpm supabase:reset
pnpm supabase:test
pnpm exec supabase db lint --local --level warning
```

La suite cubre RLS, grupos/invitaciones, incrementos realmente concurrentes,
idempotencia, checked/broadcast, búsqueda, seed demo, comparación, offline replay
y voz. Los flujos de dos dispositivos, conectividad y micrófono se validan con
`docs/beta-e2e-checklist.md`.

Los tests live no forman parte del gate reproducible:

```powershell
$env:RUN_LIVE_PROVIDER_TESTS='true'; pnpm exec vitest run providers/dia/src/dia-provider.live.test.ts
$env:RUN_LIVE_PROVIDER_TESTS='true'; pnpm exec vitest run providers/mercadona/src/mercadona-provider.live.test.ts
$env:RUN_LIVE_PROVIDER_TESTS='true'; pnpm exec vitest run providers/eroski/src/eroski-provider.live.test.ts
```

También pueden lanzarse manualmente desde `provider-live-tests.yml`. Sus fallos
pueden reflejar cambios o bloqueos externos y deben degradar/pausar un provider,
no romper la demo local.

## Estado de beta y deuda

Completos: auth anónima, grupo/invite/join, lista compartida, cantidades
atómicas, checked, Realtime, outbox offline, búsqueda/ofertas, alta de producto,
preview/confirmación de voz y comparación con total/cobertura/no encontrados/
stale/promos.

Parciales: discovery de Alcampo, búsqueda live de Mercadona, recuperación
de identidad anónima tras desinstalar, telemetría UX de reintentos Realtime y
assets/metadata de store definitivos. Deuda adicional: retención de
`price_history`, breaker distribuido, checkpoint de catálogos grandes y Basic
Auth del admin. Auditoría ampliada: `docs/beta-hardening-audit.md`.

BLOCKERS para publicar fuera de un entorno controlado:

1. Crear y validar staging/production Supabase, habilitar anonymous auth, aplicar
   migraciones y configurar backups/alertas/secrets.
2. Vincular el proyecto EAS, configurar signing y variables por entorno.
3. Completar el checklist en dos dispositivos reales y ejecutar live tests de
   cada provider que vaya a declararse operativo.
4. Sustituir placeholders por assets de publicación y completar privacidad y
   fichas de stores.

## Checklist antes de publicar

- [ ] Working tree limpio; CI, lint, typecheck, unit/integration y pgTAP verdes.
- [ ] `db push --dry-run` revisado; backup y rollback operativo disponibles.
- [ ] RLS/anonymous auth/Realtime comprobados en el proyecto objetivo.
- [ ] Ningún secret aparece en bundle, logs, Git o `.env` versionado.
- [ ] Dos usuarios reales completan invitación, concurrencia, Realtime y offline.
- [ ] Búsqueda/comparación respetan postal code y explican stale/promos/cobertura.
- [ ] Voz probada concediendo, denegando y bloqueando permisos.
- [ ] Provider health coincide con ACTIVE/DEGRADED/DISABLED real.
- [ ] Android/iOS staging instalados; deep links y permisos verificados.
- [ ] Signing, backups, monitorización, soporte, privacidad y assets finales listos.

## Troubleshooting

- `Missing EXPO_PUBLIC...`: crea `apps/mobile/.env` y reinicia Metro con caché
  limpia (`pnpm --filter @shopping-app/mobile start -- --clear`).
- El móvil no conecta: `127.0.0.1` apunta al propio dispositivo; usa `10.0.2.2`
  en Android Emulator o la IP LAN y revisa firewall.
- Docker/Supabase no arranca: abre Docker Desktop, ejecuta
  `pnpm exec supabase status` y después `pnpm supabase:start`.
- El enlace abre otra variante: comprueba que `APP_ENV`,
  `EXPO_PUBLIC_APP_SCHEME` y el perfil EAS coinciden; recompila el binario.
- Voz no disponible en Expo Go: instala la development build.
- Outbox pendiente: recupera red, lleva la app a foreground y comprueba sesión;
  no borres los datos de la app antes de recoger logs.
- Comparador vacío: usa lista postal `50009`, ejecuta `pnpm supabase:reset` y
  añade el resultado canónico, no solo texto libre.

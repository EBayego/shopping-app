# Premium: configuración y operación

La implementación usa una política privada de Supabase compartida por la IA y la
RPC de plantillas. **Las migraciones instalan el modo gratuito.** Ni añadir las
claves de compras ni publicar la app activa las restricciones.

## Funciones y permisos

Con el modo de pago activado, una suscripción individual verificada permite
interpretar dictados con IA y guardar/aplicar plantillas. La cuota inicial es de
50 solicitudes de IA por período de suscripción y es configurable en servidor.
Se conservan los límites técnicos de 6 peticiones/minuto, 60/día por usuario y
500/día para toda la app.

Consultar, renombrar y eliminar plantillas sigue disponible para los miembros del
grupo. También se mantienen listas, productos ya añadidos, colaboración, modo
offline, comparación, transcripción nativa y parser local. Ser miembro de un grupo
con un suscriptor no convierte a los demás miembros en suscriptores.

Se exige vincular la cuenta con Google/Apple antes de comprar. El SDK usa el UUID
de esa cuenta como App User ID. El móvil no puede escribir permisos, suscripciones,
cuotas ni la política. La verificación del servidor, no la respuesta del SDK,
concede acceso.

## Entornos y credenciales

Usar proyectos de RevenueCat separados para staging/sandbox y producción. Mantener
las claves SDK públicas de cada build y la clave secreta del backend en el mismo
proyecto. Se ha instalado `react-native-purchases` 11.1.0, compatible con los peers
actuales de React Native; las compras reales requieren un nuevo build nativo.

| Variable                                 | Dónde                                     | Uso                                                                             |
| ---------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------------------- |
| `PREMIUM_ENFORCEMENT_ENABLED`            | Entorno administrativo                    | `true` exige premium; `false` deja las funciones gratuitas                      |
| `PREMIUM_AI_MONTHLY_LIMIT`               | Entorno administrativo                    | Entero 1–10000; predeterminado 50 al publicar                                   |
| `APP_ENV`                                | Entorno administrativo/build              | `development`, `staging` o `production`                                         |
| `PREMIUM_EXPECTED_SUPABASE_URL`          | Entorno administrativo/GitHub Environment | Confirmación explícita del destino; debe coincidir con `SUPABASE_URL`           |
| `SUPABASE_SERVICE_ROLE_KEY`              | Solo servidor/administración              | Publicar política y ejecutar reparaciones; nunca `EXPO_PUBLIC_*`                |
| `BILLING_ENVIRONMENT`                    | Administración y Edge Functions           | `sandbox` en development/staging; `production` en producción                    |
| `PREMIUM_BILLING_READY`                  | Entorno administrativo                    | Confirmación explícita `true` requerida para activar restricciones              |
| `REVENUECAT_SECRET_API_KEY`              | Secret de Edge Functions                  | Consultar el estado real mediante REST v1                                       |
| `REVENUECAT_ENTITLEMENT_ID`              | Secret de Edge Functions                  | Identificador del entitlement configurado en RevenueCat                         |
| `REVENUECAT_PRODUCT_IDS`                 | Secret de Edge Functions                  | IDs mensuales admitidos, separados por comas; usar los IDs que devuelve REST v1 |
| `REVENUECAT_WEBHOOK_AUTHORIZATION`       | Secret de Edge Functions                  | Valor completo y aleatorio del encabezado Authorization del webhook             |
| `EXPO_PUBLIC_REVENUECAT_IOS_API_KEY`     | Build iOS                                 | Clave pública del SDK, no la clave secreta REST                                 |
| `EXPO_PUBLIC_REVENUECAT_ANDROID_API_KEY` | Build Android                             | Clave pública del SDK, no la clave secreta REST                                 |

El booleano de monetización no es una credencial. Su escritura está protegida por
el rol del servidor y se publica en `private.premium_policy`. No ponerlo en
`EXPO_PUBLIC_*`: la app consulta el estado del servidor por identidad, con refresco
en primer plano y cada 60 segundos mientras está activa. Las comprobaciones
efectivas en SQL no esperan a esa caché.

## Preparar las tiendas y RevenueCat

1. Crear los productos de suscripción mensual de iOS/Android y el entitlement en
   RevenueCat. En la offering actual, configurar el paquete mensual. La app solo
   muestra y compra ese paquete; usa el precio localizado de la tienda.
2. Asociar exactamente esos productos al entitlement y a `REVENUECAT_PRODUCT_IDS`.
   No se incluyen IDs reales ni precios fijos en el repositorio. El precio objetivo
   de 1 €/mes depende de la configuración y opciones de cada tienda.
3. Configurar la restauración para mantener las compras con su App User ID
   original. La implementación no concede acceso a aliases de otra cuenta ni a
   compras de tipo familiar/promocional. Un conflicto pide iniciar sesión con la
   cuenta original; no transfiere la suscripción silenciosamente.
4. Revisar las condiciones del servicio de RevenueCat y disponibilidad de sus
   webhooks. Configurar el webhook a la URL de la función desplegada
   `billing-webhook`, con el mismo Authorization aleatorio que el secret del servidor.
5. Configurar los avisos de las tiendas hacia RevenueCat, los datos comerciales,
   soporte y las páginas de privacidad/condiciones requeridas para publicar el plan.
6. Probar en development builds y sandbox en Android/iOS: compra, restauración,
   cancelación, pago pendiente, expiración, gracia, reembolso y cambio de cuenta.

Fuentes de contratos usados: [Expo](https://www.revenuecat.com/docs/getting-started/installation/expo),
[cliente REST v1](https://www.revenuecat.com/docs/api-v1/customers),
[estado de cliente](https://www.revenuecat.com/docs/api-v1/customer-info-model),
[eventos](https://www.revenuecat.com/docs/integrations/webhooks/event-types-and-fields).

## Desplegar en modo gratuito

1. Aplicar las migraciones pendientes primero en staging. Las de plantillas deben
   preceder a `20261128100000_premium_policy_and_billing.sql` y
   `20261128110000_premium_locking_and_retention.sql` y
   `20261128120000_premium_status_identity.sql`. No reejecutar migraciones
   antiguas para modificar la política.
2. Desplegar `extract-shopping-intents`, `billing-webhook` y `billing-reconcile`.
   Las dos funciones de billing tienen `verify_jwt = false` porque validan en su
   handler el JWT del usuario, la credencial de servidor o el encabezado del
   proveedor. No retirar esas comprobaciones al desplegar.
3. Configurar los secrets de billing en Edge Functions sin claves `EXPO_PUBLIC_*`.
   En modo gratuito no son necesarios para usar voz ni plantillas. Mantenerlos
   configurados si ya hay suscriptores para seguir procesando sus estados.
4. Publicar la app con el SDK nativo y configurar sus claves públicas.
5. Verificar `get_premium_status` desde un usuario sin plan: las funciones continúan
   disponibles y no se ofrecen nuevas compras. Instalar un SDK no activa el cobro.

## Publicar o desactivar las restricciones

Cargar las credenciales desde el gestor de secretos del terminal o del CI. El CLI
requiere el entorno de destino explícito, `APP_ENV` coincidente y la URL de destino
confirmada. Rechaza valores ausentes/incorrectos del interruptor sin cambiar nada.

Ejemplo de configuración de staging, con credencial de servidor ya cargada:

```powershell
$env:APP_ENV = "staging"
$env:SUPABASE_URL = "https://your-staging-project.supabase.co"
$env:PREMIUM_EXPECTED_SUPABASE_URL = $env:SUPABASE_URL
$env:BILLING_ENVIRONMENT = "sandbox"
$env:PREMIUM_AI_MONTHLY_LIMIT = "50"
$env:PREMIUM_ENFORCEMENT_ENABLED = "false"
pnpm premium:configure --environment staging
```

Para activar después de probar tiendas, backend y app:

```powershell
$env:PREMIUM_BILLING_READY = "true"
$env:PREMIUM_ENFORCEMENT_ENABLED = "true"
pnpm premium:configure --environment staging
```

Para volver al modo gratuito:

```powershell
$env:PREMIUM_ENFORCEMENT_ENABLED = "false"
pnpm premium:configure --environment staging
```

En producción, usar las credenciales/URL de ese proyecto, `APP_ENV=production`,
`BILLING_ENVIRONMENT=production` y `--environment production`. El CLI confirma
destino, valor y versión tras leer de nuevo la política; no muestra la credencial.
Los fallos de red/publicación no se interpretan como un cambio a gratuito.

**Cambiar una variable o secret sin ejecutar `premium:configure` no actualiza la
política SQL.** La publicación y su lectura de confirmación son la operación
completa. No requiere recompilar el móvil ni modificar código.

Al desactivar, desaparece la contratación y se recupera el acceso a las funciones.
Gestionar una suscripción existente sigue disponible. Esto **no cancela las
renovaciones ya contratadas en las tiendas**: una conversión definitiva a gratuito
requiere gestionar esos cobros y la comunicación a suscriptores por separado.

## Verificación y reparación

`billing-reconcile` valida el JWT y verifica exclusivamente la cuenta autenticada,
con un límite de una petición cada 10 segundos. El cliente no puede solicitar
verificación de otro usuario ni usar el modo de reparación. La clave de servidor
permite procesar un lote de hasta 25 identidades pendientes/obsoletas, con cinco
consultas concurrentes y timeout al proveedor.

El webhook conserva un registro mínimo e idempotente antes de llamar a RevenueCat.
Los eventos disparan una lectura del estado completo; no conceden acceso por su
tipo. La fecha del snapshot evita que una respuesta anterior sobrescriba otra más
reciente. Fallos del proveedor no revocan ni conceden permisos. La expiración se
comprueba en cada acceso; una verificación de más de 24 horas pide actualizarse.

La cancelación de renovación mantiene el acceso hasta la fecha verificada; los
reembolsos, expiración y períodos de gracia se calculan desde la respuesta REST.
Las compras sandbox no conceden acceso en una política de producción.

Reparación manual con las variables del destino cargadas:

```powershell
pnpm premium:reconcile --environment staging
```

El workflow `billing-reconciliation.yml` prepara esta misma reparación cada 15
minutos en el GitHub Environment `production`. Requiere los secrets `SUPABASE_URL`,
`SUPABASE_SERVICE_ROLE_KEY` y la variable `PREMIUM_EXPECTED_SUPABASE_URL` de ese
entorno. Sin ellos informa que billing no está configurado y no llama al backend.
La reparación debe seguir funcionando cuando las funciones se dejen gratuitas.
Cada ejecución procesa un lote; vigilar retrasos si el número de suscriptores
requiere ampliar la capacidad del worker o ejecutar más lotes.

## Cuota de IA, reintentos y retención

La cuota comercial se reserva tras validar el texto y antes de enviarlo al modelo.
Cuenta intentos enviados, incluidos fallos/respuestas inciertas del proveedor.
Una nueva interpretación manual es otro intento. El UUID de la solicitud evita
que un reintento técnico dispare otra llamada o descuente dos veces la cuota.

No se guardan textos ni respuestas de IA en el registro de solicitudes: solo UUID,
usuario, hash y fecha. Por ello, repetir una solicitud ya enviada responde 409 en
vez de recuperar una respuesta cacheada. El usuario puede iniciar otro dictado
si necesita repetirlo. La ventana de deduplicación es de siete días.

Las reservas mensuales son atómicas por cuenta/período. Renovaciones duplicadas
o cambios en el interruptor no reinician el contador del mismo período. Cambiar
el límite del plan se aplica también al período actual; bajar el límite no crea
cuota negativa. En modo gratuito no se descuenta cuota comercial.

El uso gratuito elimina de forma acotada solicitudes de más de siete días. La
reparación elimina también eventos procesados de más de 30 días y cuotas de
períodos de más de 180 días. No almacena payloads completos de recibos/webhooks,
transcripciones, datos de tarjetas ni credenciales. Los permisos desaparecen
automáticamente al eliminar el perfil por sus claves externas.

## Validación y límites de esta entrega

Se incluyen pruebas SQL de la política, permisos, aislamiento, idempotencia, cuotas
y cambio gratuito/pago; pruebas de handlers/contratos RevenueCat con respuestas
simuladas; y pruebas del adaptador móvil, configuración y pantalla de suscripción.

Comandos: `pnpm test`, `pnpm lint`, `pnpm typecheck`,
`pnpm mobile:bundle-check`, `pnpm exec supabase test db` y comprobaciones Deno de
los tres entrypoints de Edge Functions.

La publicación real requiere productos, precios, proyectos/claves RevenueCat,
secrets, build nativo y pruebas sandbox con cuentas/dispositivos de ambas tiendas.
No hay productos ni credenciales reales inventados en esta implementación. Las
migraciones y la verificación local no activan ni despliegan cobros remotos.

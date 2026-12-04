# Plan de implementación de funciones de pago

Fecha: 28 de noviembre de 2026.

Implementación de referencia añadida: consultar [configuración y operación](premium.md)
para los comandos reales, el comportamiento entregado y la configuración externa
pendiente antes de activar cobros. La política se instala en modo gratuito.

Este documento recoge el plan para monetizar el modo IA y las plantillas de compra.
El precio de referencia es 1 €/mes; el importe final y su presentación se configuran
en las tiendas. El estado entregado y las instrucciones de operación están en la
guía de Premium enlazada arriba.

## 1. Situación de partida y alcance

- Expo SDK 57, React Native, pnpm, Supabase Auth/Postgres/Realtime y caché SQLite.
- La transcripción nativa y el parser local funcionan sin OpenAI. La interpretación
  IA pasa por `extract-shopping-intents`, con autorización y cuotas de servidor.
- Las plantillas son compartidas por grupo. Se leen con RLS y sus escrituras pasan
  directamente por `manage_shopping_template`, que comprueba membresía e idempotencia.
- Hay sesiones anónimas y vinculación con Google/Apple. No hay SDK de compras,
  suscripciones, permisos premium ni configuración de monetización.
- Las cuotas actuales de IA son protecciones técnicas, no una suscripción mensual:
  6 solicitudes/minuto y 60/día por usuario, y 500/día para toda la aplicación.

Primera versión propuesta: un plan individual ligado a la cuenta de Supabase.
Compartir grupo no concede automáticamente permisos premium a otros miembros.
Los productos añadidos por un suscriptor siguen siendo editables por todo el grupo.
El posible plan por hogar queda como una decisión comercial posterior.

| Acción                                               | Modo gratuito global            | Monetización activada, sin suscripción | Suscriptor vigente                               |
| ---------------------------------------------------- | ------------------------------- | -------------------------------------- | ------------------------------------------------ |
| Listas, colaboración, offline y comparación actual   | Disponible                      | Disponible                             | Disponible                                       |
| Transcripción nativa y parser local                  | Disponible                      | Disponible                             | Disponible                                       |
| Interpretación con IA                                | Disponible con límites técnicos | Requiere premium                       | Disponible con cuota del plan y límites técnicos |
| Guardar y aplicar plantillas                         | Disponible                      | Requiere premium                       | Disponible                                       |
| Consultar, renombrar y eliminar plantillas del grupo | Disponible                      | Disponible                             | Disponible                                       |
| Editar productos añadidos desde plantillas           | Disponible                      | Disponible                             | Disponible                                       |
| Pantalla de contratación y nuevas compras            | Oculta/deshabilitada            | Disponible con cuenta vinculada        | Mostrar gestión de suscripción                   |

No incluir inicialmente funciones que aún no existen, como pegar texto con IA,
alertas de precios o favoritos. Decidir la monetización del enlazado automático
por separado; este plan conserva su comportamiento actual.

## 2. Interruptor global y fuente de verdad

Variable propuesta, exclusivamente en el entorno de administración/despliegue:

```dotenv
PREMIUM_ENFORCEMENT_ENABLED=false
```

- `false`: las funciones de la tabla anterior quedan gratuitas, sin comprobar una
  suscripción ni mostrar ofertas de compra. Permanecen la autenticación, la RLS,
  las validaciones y los límites técnicos que protegen el gasto de OpenAI.
- `true`: se exigen los permisos premium para las acciones indicadas.
- La primera migración inicializa el valor a `false`, conservando el acceso actual.
- El publicador acepta únicamente `true` o `false`. Un valor ausente o inválido
  rechaza la publicación y conserva la configuración vigente.

El booleano no necesita ser confidencial; necesita ser modificable solo por
administración. Puede almacenarse como variable o secret del entorno de despliegue.
Las credenciales para publicar la configuración sí deben ser secrets de servidor.
No usar `EXPO_PUBLIC_*` como autorización ni como interruptor efectivo.

### Publicación de la variable

Una variable de entorno de Expo queda incorporada al bundle. Además, un secret de
Edge Functions no se convierte automáticamente en configuración de PostgreSQL.
Como las plantillas usan una RPC SQL, limitar el control a la app o a una Edge
Function dejaría un camino alternativo sin proteger.

Propuesta:

1. Añadir una fila de política en un esquema privado de Postgres, con el valor
   publicado, versión y fecha de cambio. Esta fila será la única fuente efectiva
   para autorización, cuotas y estado mostrado por el móvil.
2. Crear una operación administrativa de publicación accesible únicamente al rol
   de servidor; los usuarios normales no podrán escribirla ni ejecutarla.
3. Crear una herramienta en `tooling` que lea `PREMIUM_ENFORCEMENT_ENABLED`,
   compruebe el entorno/proyecto de destino y publique el valor atómicamente.
   Debe leer el resultado para confirmar que quedó aplicado y registrar el cambio
   sin volcar credenciales. No ejecutar esta publicación en cada petición de usuario.
4. Las funciones SQL de autorización leen siempre esa política. La Edge Function
   de voz consulta esas mismas funciones; no mantiene un segundo booleano propio.
5. Exponer al móvil únicamente el estado necesario para su usuario, sin datos de
   facturación de otras personas. Refrescarlo al abrir la app, volver a primer plano,
   comprar/restaurar y recibir un rechazo de autorización. Definir una caducidad
   máxima de 60 segundos para la caché de la política mientras la app está activa.

**Cambiar únicamente el secret no activa el cambio en SQL:** hay que ejecutar el
publicador. Documentar y automatizar ambas cosas en una única operación de
configuración. No requiere una nueva versión móvil ni editar las funciones de negocio.

Todos los nombres de herramientas, tablas y operaciones nuevos de este documento
son propuestas internas; sus contratos se definirán durante la implementación.

## 3. Compras, identidad y permisos premium

Propuesta técnica: compras de App Store/Google Play mediante un adaptador de
facturación. RevenueCat es el candidato inicial por su integración documentada
con Expo y sus notificaciones al servidor. Confirmar condiciones, disponibilidad
de webhooks y versión compatible antes de añadir dependencias. La elección del
proveedor no debe cambiar las comprobaciones de permisos del dominio.

- Elegir una versión compatible con Expo 57/React Native existentes; no actualizar
  el resto del proyecto como consecuencia accidental. Necesita development builds
  con el módulo nativo, además de pruebas de compra en sandbox de ambas tiendas.
  Revisar los requisitos de CocoaPods/SPM de la versión elegida antes del build iOS.
- Crear productos mensuales en los entornos de prueba y producción. Mostrar el
  precio y la moneda devueltos por la tienda, sin fijar «1 €» en el texto del botón.
- Exigir una cuenta vinculada antes de comprar. Vincular la identidad anónima con
  el flujo existente para conservar grupos y listas. No vender sobre un ID anónimo
  que el usuario pueda perder al reinstalar.
- Usar una identidad estable asociada al usuario de Supabase y definir recuperación,
  restauración y conflictos si una compra ya está vinculada a otra cuenta.
- El resultado del SDK en el móvil no concede permisos de servidor. Después de
  comprar/restaurar, solicitar reconciliación verificada antes de dar acceso.
- Ofrecer restaurar compras, gestionar suscripción y estados claros de cancelación,
  compra pendiente, fallo y actualización en curso.

Proponer almacenamiento privado para suscripciones verificadas, permisos por
usuario y eventos procesados. El cliente no podrá escribir ninguno de ellos.
Guardar identificadores y fechas necesarios, sin datos de tarjeta ni transcripciones.

El receptor de notificaciones debe autenticar al proveedor según su documentación,
separar sandbox y producción y persistir el evento de forma duradera antes de
confirmarlo. Procesar con idempotencia y reconciliación: un evento retrasado no
debe reactivar una compra expirada o reembolsada. Mantener una tarea de reparación
para eventos perdidos y consultas verificadas tras compra/restauración.

La cancelación de renovación conserva el acceso hasta el fin del período pagado.
Expiración, reembolsos, revocación y períodos de gracia seguirán el estado verificado
de la tienda/proveedor. El interruptor gratuito no debe alterar estas fechas.

## 4. Comprobación efectiva de acceso

Crear una función común de política por usuario y capacidad, diferenciando al menos
`voice_ai` y `shopping_templates`. Mantener suscripción, permiso y cuota como
conceptos separados: pagar no elimina los límites técnicos ni concede acceso a
grupos ajenos.

### Voz con IA

- Extender la autorización en `supabase/functions/_shared/voice-runtime.ts`.
- Comprobar sesión y política antes de llamar a OpenAI. Con monetización activada,
  exigir permiso vigente y cuota mensual disponible; con ella desactivada, omitir
  los requisitos comerciales y conservar las protecciones actuales.
- La comprobación efectiva y la reserva de cuota deben ser atómicas en el servidor.
  El móvil no decide su propio saldo ni su fecha de renovación.
- Propuesta inicial pendiente de validación comercial: 50 interpretaciones por
  período mensual de suscripción. La fecha se deriva del período verificado, no
  del reloj del teléfono. Renovaciones y reintentos de eventos no reinician dos
  veces el mismo contador.
- Los rechazos por sesión, pago o entrada inválida no consumen cuota comercial.
  Reservar al enviar una solicitud válida; los reintentos técnicos de la misma
  operación no deben descontar dos veces ni disparar dos llamadas. Definir el
  estado de solicitudes enviadas con resultado incierto antes de publicar el plan.
- Diferenciar respuestas de permiso requerido, cuota agotada y fallo temporal,
  manteniendo mensajes compatibles con el manejo de errores actual.
- El transcriptor nativo y el parser local continúan disponibles.

### Plantillas

- Añadir una nueva migración que proteja `save` y `apply` dentro de
  `manage_shopping_template`; conservar su firma y la comprobación de membresía.
- No basta con deshabilitar botones: una llamada directa a PostgREST/RPC debe
  recibir la misma decisión de permisos.
- Conservar lectura, renombrado y eliminación para los miembros del grupo sin
  suscripción, incluso después de una baja. No borrar plantillas ni productos
  porque cambie el plan.
- Mantener snapshots, transacciones e idempotencia. Una operación ya completada
  debe poder recuperar su resultado sin ejecutarse otra vez, aunque el permiso
  comercial haya cambiado; comprobar siempre identidad y autorización del grupo.
- El permiso se evalúa sobre quien ejecuta la acción, no sobre quien creó la
  plantilla ni sobre cualquier miembro premium que haya pasado por el grupo.

### Fallos y versiones antiguas

- Si la política o el permiso no se pueden comprobar, mostrar un fallo temporal
  para las operaciones protegidas. No convertir un error de red en «no suscrito»
  ni solicitar otra compra para solucionar un estado incierto.
- Un `false` publicado y verificable permite usar estas funciones aunque el
  proveedor de facturación esté caído; no necesita consultar suscripciones.
- Mantener las funciones básicas y los datos cacheados disponibles sin conexión.
  La IA y las escrituras de plantillas ya requieren conexión.
- Antes de activar restricciones, comprobar la experiencia de versiones anteriores
  que llaman a las RPC existentes y no tienen pantalla de compra. Prever un mensaje
  comprensible y una política de actualización; no retirar endpoints por sorpresa.

## 5. Interfaz y activación gradual

Añadir un módulo de facturación separado en móvil, con adaptador del proveedor,
consulta de permisos identificada por usuario y una pantalla de suscripción.
Integrarlo con el panel de voz, el diálogo de plantillas y Ajustes. Limpiar los
estados al cambiar de cuenta y volver a verificarlos al recuperar sesión.

La pantalla explicará funciones incluidas, precio localizado, renovación, límites,
restauración y gestión de la compra. Mostrar avisos premium solamente cuando el
servidor indique que la monetización está activada. Si cambia a gratuito mientras
se está contratando, refrescar el estado y evitar iniciar una nueva compra.

Orden de implementación, con el interruptor en `false` hasta el último paso:

1. **Política común:** migración privada, función de decisión, publicador desde
   entorno y lectura del estado propio desde el móvil.
2. **Identidad y permisos:** modelo privado de suscripciones/permisos, controles de
   acceso y pruebas. Permisos de prueba exclusivamente en local/staging.
3. **Facturación:** adaptador, productos sandbox, notificaciones y reconciliación;
   restauración, bajas y cambio de cuenta.
4. **Protección de funciones:** comprobación en voz y SQL de plantillas, cuotas
   mensuales y respuestas de error compatibles. Probar llamadas directas.
5. **Experiencia móvil:** suscripción, estados de carga/fallo, compra/restauración
   y gestión de suscripción, conservando datos y funciones gratuitas.
6. **Validación integral:** builds y compras sandbox Android/iOS, seguridad SQL,
   regresión offline y ensayo del cambio gratuito → pago → gratuito.
7. **Publicación:** desplegar primero migraciones/backend en modo gratuito,
   después la app; configurar productos reales y soporte; verificar que la versión
   con compras está disponible antes de publicar `true` en el entorno elegido.

## 6. Volver a dejarlo gratuito

Procedimiento previsto para administración:

1. Configurar `PREMIUM_ENFORCEMENT_ENABLED=false` en el entorno correcto y ejecutar
   el publicador de política. Verificar proyecto, versión y lectura de confirmación.
2. Comprobar desde un usuario sin suscripción que funcionan IA y guardar/aplicar
   plantillas, también mediante llamadas directas al backend.
3. Verificar que la app deja de ofrecer nuevas compras dentro del plazo de refresco
   previsto. Una caché antigua en el móvil no puede mantener el bloqueo del servidor.
4. Conservar suscripciones y procesar sus notificaciones: podrán necesitarse para
   soporte, restauración o una futura reactivación. Mantener las cuotas técnicas.

**Desactivar el requisito de pago no cancela los cobros de suscripciones ya
contratadas en Apple/Google.** Antes de una conversión permanente a gratuito debe
existir un procedimiento comercial separado para nuevos productos, renovaciones,
comunicación a suscriptores y posibles compensaciones, usando las opciones reales
de cada tienda. No dar por canceladas suscripciones porque el interruptor sea `false`.
La gestión de una suscripción existente debe seguir siendo accesible.

Para reactivar, verificar los permisos y fechas actuales antes de publicar `true`.
No restaurar una copia antigua del estado de suscripciones.

## 7. Pruebas y criterios de aceptación

- Matriz de acciones de la sección 1 con interruptor activado/desactivado,
  usuario anónimo, cuenta vinculada sin plan y cuenta con plan vigente/expirado.
- Usuarios normales no pueden cambiar política, suscripciones ni permisos; un
  miembro premium tampoco puede operar sobre plantillas de otro grupo.
- Con `false`, funcionan IA y plantillas sin proveedor de facturación configurado;
  sin sesión o sin permisos de grupo siguen rechazándose.
- Con `true`, solicitudes directas a IA y RPC de plantillas exigen permiso. Dos
  llamadas concurrentes no exceden la última unidad de cuota mensual disponible.
- Compra, restauración, renovación, cancelación, gracia, expiración, reembolso,
  notificaciones duplicadas/desordenadas y recuperación de eventos perdidos.
- Cambio de cuenta, reinstalación y compra vinculada a otra identidad; sandbox no
  concede permisos en producción.
- Interruptor cambiado con la app abierta, fallo de publicación, valor inválido,
  caché antigua, caída del proveedor y resultado incierto de una compra.
- Una baja no elimina plantillas ni productos. Reintentar una aplicación completada
  conserva la idempotencia y los límites de seguridad actuales.
- Ejecutar `pnpm test`, `pnpm lint`, `pnpm typecheck`, `pnpm mobile:bundle-check`,
  pruebas SQL de Supabase y comprobaciones Deno de las funciones modificadas.
  Añadir validación sandbox en dispositivos Android/iOS al incorporar el SDK.

Registrar decisiones de acceso, consumos y retrasos de reconciliación sin incluir
textos dictados, listas, recibos completos ni credenciales. Medir coste por usuario
y errores de compra antes de ajustar cuotas o ampliar el plan.

## 8. Decisiones pendientes antes de activar cobros

1. Confirmar plan individual o por hogar; la propuesta inicial es individual.
2. Confirmar productos/precio admitido por las tiendas, proveedor y condiciones de
   su servicio; no asumir que sus webhooks están incluidos en cualquier plan.
3. Aprobar cuota mensual y tratamiento de intentos de IA con resultado incierto;
   decidir si habrá pruebas gratuitas o acceso transitorio para usuarios actuales.
4. Definir atención al cliente y procedimiento para convertir suscripciones activas
   a una oferta gratuita. La reversibilidad del acceso técnico no resuelve los cobros.

## Fuentes técnicas consultadas

- [Variables y secrets de Edge Functions — Supabase](https://supabase.com/docs/guides/functions/secrets).
- [Integración con Expo — RevenueCat](https://www.revenuecat.com/docs/getting-started/installation/expo).
- [Notificaciones al servidor — RevenueCat](https://www.revenuecat.com/docs/integrations/webhooks).

Las tablas y flujos actuales se contrastaron con `voice-runtime.ts`,
`voice-http.ts`, `shopping_templates`, `manage_shopping_template`, los repositorios
de plantillas, las consultas móviles y la gestión de sesión/vinculación existente.

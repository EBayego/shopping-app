# Sincronización offline de listas

SQLite es la fuente inmediata de lectura/escritura de una lista ya cargada. El
esquema local separa `cached_groups`, `cached_lists`,
`cached_shopping_intents`, `cached_group_members`, `pending_operations` y
`sync_metadata`. Las sesiones y sus tokens continúan exclusivamente en
SecureStore; SQLite no contiene credenciales ni claves.

## Arranque y lectura

Los hooks publican primero la caché SQLite en TanStack Query y mantienen la
petición remota en segundo plano. Los resúmenes de grupos se guardan por cuenta
en `cached_group_summaries`; los detalles locales solo se muestran si la membresía
cacheada pertenece al perfil activo. La última pantalla se restaura desde esa
membresía sin esperar a descargar todos los grupos. Sin datos locales se espera
al servidor, y una primera instalación necesita conexión para crear su sesión.

El detalle remoto usa una consulta relacional PostgREST con las claves foráneas
existentes y las mismas políticas RLS. Las cancelaciones se propagan a las
peticiones y se comprueban dentro de las transacciones antes de guardar. Una
denegación de acceso elimina la caché del grupo; los errores de transporte
conservan la proyección local, incluidos los cambios añadidos durante la espera.

## Productos frecuentes

`shopping_product_additions` conserva una observación por alta y grupo, incluso
si después se elimina el producto o su lista. Las lecturas y ediciones no suman
altas, y la confirmación del servidor sustituye el ID local para evitar contar
dos veces la misma incorporación. Se aprovechan los productos ya cacheados al
actualizar la app; no se puede recuperar lo eliminado antes de esta versión.

Durante las tres primeras altas del historial del grupo se muestran los productos
añadidos, aunque solo tengan una aparición. Desde la cuarta alta solo se muestran
los añadidos al menos dos veces. Se muestran hasta 12 productos ordenados por el
número total de altas y después por fecha de la última incorporación. El historial
completo cuenta: no hay caducidad por inactividad ni una ventana de 90 días.
Si no hay candidatos, se muestra una tarjeta inactiva «Sin productos...».
Las cantidades no cuentan como nuevas altas. Se conservan variantes y marcas,
pero no cantidades, envases ni enlaces al volver a añadir un frecuente.
El historial es local al dispositivo, incorpora las altas que se observan en
los snapshots del grupo y se borra al cerrar sesión.

## Escritura y replay

Una edición actualiza la proyección de la lista y añade su `operation_id` a la
outbox dentro de la misma transacción exclusiva. Solo entonces se completa la
mutation local. El replay consume la outbox por su secuencia autoincremental.
Las escrituras locales actualizan solo las filas afectadas; no reemplazan todos
los productos, listas y miembros del grupo. Los reemplazos completos se reservan
para snapshots remotos. El alta, la edición y el borrado conservan el historial
de productos frecuentes y la idempotencia de la outbox.
Supabase conserva el ledger idempotente definitivo: repetir el mismo UUID con
el mismo payload devuelve el resultado anterior. La fila local se elimina solo
después de esa confirmación.

Las altas usan inicialmente `local:<operation_id>`. Cuando Supabase devuelve el
UUID real, SQLite cambia el ID y reescribe las operaciones posteriores que aún
apunten al ID local, todo en una transacción. Un fallo de red deja intacta la
operación actual, incluidos sus intentos y último error, por lo que otro arranque
continúa exactamente desde ella.

## Reconciliación y conflictos

Tras el replay se descarga un snapshot autoritativo. SQLite reemplaza la base
cacheada y vuelve a aplicar, en orden, las operaciones todavía pendientes. Así
un replay parcial o un refetch de Realtime no borra cambios locales sin enviar.

La estrategia de conflictos es determinista y no usa CRDT:

- Para un recurso que el servidor ya eliminó, **gana la eliminación del
  servidor**.
- La operación local imposible no se descarta: pasa a `conflict`, conservando
  UUID, tipo, payload, fecha, intentos y error para poder informar o resolverla.
- Errores de autorización o payload inválido también son conflictos permanentes.
- Errores de transporte son reintentables y detienen el replay para respetar el
  orden.

Realtime sigue activo mientras hay conexión y provoca un refetch reconciliado.
Después de estar offline no se intenta reproducir el historial de broadcasts:
se ejecuta `outbox -> backend -> snapshot/refetch`. Al volver la app a primer
plano se reanuda el refresco de Auth y se intenta la misma sincronización.

Las señales de conectividad y sesión se agrupan antes de ejecutar el replay.
Un replay vacío no invalida consultas. Tras un replay con cambios se publica la
proyección ya reconciliada y se invalidan únicamente búsquedas y comparaciones
de sus listas. Realtime, reconexión y primer plano comparten una cola de refresco
por grupo, con una actualización posterior si llega otro evento durante la
petición. Las preferencias de supermercados comparten una caché de 60 segundos
entre ajustes, búsqueda y comparación, y se invalidan cuando cambian.

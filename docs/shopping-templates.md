# Plantillas de compra

Desde la pantalla de un grupo, **Plantillas de compra** permite guardar una copia
de la lista activa con un nombre, consultar sus productos, añadirlos a otra lista
del mismo grupo, renombrar la plantilla o eliminarla con confirmación. No hay
restricciones de pago.

Las plantillas pertenecen al grupo: sus miembros pueden consultarlas y
gestionarlas. Son independientes de la lista de origen, por lo que editar o
eliminar esa lista no modifica la plantilla. Para actualizar su contenido se
guarda una nueva plantilla y se puede eliminar la anterior.

## Qué se copia

Se incluyen todos los productos, también los marcados, con cantidades, unidades,
envases, tamaños, marca, variante y concepto de producto cuando siga existiendo.
No se guardan precios, enlaces a ofertas ni el estado de compra. El nombre admite
entre 1 y 80 caracteres y cada plantilla entre 1 y 500 productos.

Aplicar una plantilla **añade** todos sus productos como pendientes con nuevos
identificadores. Conserva lo que ya había en la lista y no fusiona duplicados;
la confirmación lo indica antes de añadir. Los productos añadidos se pueden editar
con los controles habituales y permanecen aunque se elimine la plantilla.

## Persistencia y sincronización

La migración `20261128090000_shopping_templates.sql` añade `shopping_templates`
con lectura protegida por RLS y escrituras exclusivamente a través de
`manage_shopping_template`. La función comprueba pertenencia al grupo y listas,
guarda snapshots de servidor y aplica cada plantilla en una transacción. Reutiliza
el registro privado de operaciones para que repetir un `operation_id` no vuelva
a guardar o añadir productos. La interfaz conserva el ID al reintentar una
petición fallida mientras el diálogo sigue abierto.

Guardar, añadir, renombrar y eliminar requieren conexión y ausencia de cambios
pendientes/conflictos. Las plantillas ya consultadas pueden mostrarse desde la
caché en memoria, pero esta primera versión no encola operaciones de plantillas
sin conexión ni las guarda en SQLite. Los productos añadidos sí utilizan el flujo
habitual de listas y su caché. Los cambios de plantilla se difunden por el canal
privado existente del grupo e invalidan la consulta correspondiente, separada por
identidad de usuario.

## Despliegue y comprobación

Aplicar las migraciones pendientes en staging antes de publicar la versión móvil;
la pantalla requiere la nueva tabla y RPC. No necesita nuevas claves ni servicios.

- Pruebas de interfaz y repositorio: `pnpm exec vitest run apps/mobile/features/templates apps/mobile/repositories/shopping-templates-repository.test.ts`.
- Permisos, copia, independencia e idempotencia: `pnpm exec supabase test db supabase/tests/database/shopping_templates.test.sql`.
- Comprobación en dispositivo: guardar una compra con cantidades y marcas,
  consultar la plantilla desde otro miembro del grupo, aplicarla a una lista con
  productos, editar los añadidos y comprobar que la plantilla sigue igual.

La futura monetización y el interruptor global para mantener estas funciones
gratuitas se describen en el [plan de funciones de pago](premium-implementation-plan.md)
y en la [guía de configuración de Premium](premium.md). El control en servidor ya
está implementado y se instala desactivado.

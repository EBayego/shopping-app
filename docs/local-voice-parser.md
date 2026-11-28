# Interpretación local de voz

El interruptor AI desactivado utiliza el reconocedor nativo y el parser de
`packages/voice-parser`. El parser funciona sin conexión ni servicios externos;
el reconocedor nativo puede depender de servicios del dispositivo. No se guarda
audio. El vocabulario y los resultados parciales se mantienen en memoria.

## Interpretación y revisión

- Texto y segmentos tienen la misma política de aceptación. Un nombre desconocido
  se conserva con confianza baja para que el usuario lo revise.
- La puntuación separa evidencia de producto, cantidad, atributos y segmentación.
  Una cantidad válida no convierte por sí sola un producto desconocido en fiable.
  Las categorías son reglas explicables, no probabilidades calibradas.
- Se conservan el tipo de envase y todos los atributos compatibles. `variant`
  mantiene el contrato de texto existente. El comparador exige todos los atributos
  y mantiene juntas las expresiones de negación, aunque aparezcan en otro orden.
- La misma gramática interpreta medidas iniciales, interiores y finales, incluidas
  fracciones como «un litro y medio». Las agrupaciones de envases se aplanan al tipo
  de envase interior y conservan el tamaño individual.
- Las correcciones numéricas inequívocas sustituyen el valor previo y requieren
  revisión. Si hay varios tamaños/cantidades posibles, se conserva la incertidumbre.
  `rawText` conserva la corrección completa para comprobarla.
- Las pausas se resuelven comparando hasta cuatro segmentos consecutivos mediante
  programación dinámica. Los saludos y las muletillas no se convierten en artículos.
  «Arroz / basmati» se une; dos productos independientes se conservan separados.
- Solo los resultados HIGH sin revisión pendiente se preseleccionan. La pantalla
  explica los motivos de incertidumbre y permite editar y seleccionar el artículo.
  El fallback tras un fallo de AI conserva los segmentos y la ambigüedad nativa.

## Alternativas del reconocedor

Se comparan como máximo tres alternativas. La puntuación combina evidencia nativa
(70%) con calidad estructural y léxica acotada (30%). La confianza nativa ausente,
negativa o inválida se trata como desconocida. Las correcciones conocidas de ASR
reciben una penalización que favorece una alternativa reconocida correctamente.
Si dos interpretaciones diferentes quedan a menos de 0,08 puntos, los resultados
requieren revisión. Variaciones de escritura o del orden de atributos que expresan
lo mismo no generan esa advertencia.

Un único candidato no necesita ejecutar el parser durante el reconocimiento.
Cada sesión dispone de una caché de hasta 64 evaluaciones para alternativas
repetidas; el resultado final no vacío tiene prioridad sobre una hipótesis parcial.
Los pesos y umbrales son decisiones conservadoras cubiertas por regresiones;
deben calibrarse con dictados reales antes de afirmar una tasa de precisión.

## Vocabulario y conceptos

`product-vocabulary.generated.ts` se genera a partir de las migraciones que
introducen los conceptos y alias del catálogo, con una versión por hash. El léxico
de productos, el contexto del reconocedor y las sugerencias locales lo reutilizan.
Se mantienen además los términos de compra que el parser ya soportaba.

```powershell
pnpm --filter @shopping-app/voice-parser vocabulary:generate
pnpm --filter @shopping-app/voice-parser vocabulary:check
```

Al incorporar nuevas migraciones con semillas de conceptos, añade su nombre a
`scripts/generate-vocabulary.mjs` y regenera el snapshot. Las modificaciones de
conceptos realizadas en un entorno remoto no se sincronizan automáticamente a
esta versión local; esto evita añadir consultas de red al dictado.

La similitud por distancia de edición propone sugerencias; no sustituye el nombre
dictado ni asigna automáticamente un SKU. La resolución local automática exige
alias exacto, ausencia de exclusiones y margen sobre el siguiente candidato.
La migración `20261118100000_voice_concept_resolution.sql` añade exclusiones y un
margen de 0,08 a la resolución de conceptos en servidor, respetando los contratos
y las asignaciones existentes. No permite que un candidato inferior se asigne
cuando el primero es ambiguo. Debe aplicarse antes de validar este comportamiento
del servidor. La selección comercial conserva las validaciones actuales de
marca, atributos, cantidad, clasificación, disponibilidad y ubicación.

## Evaluación

```powershell
pnpm --filter @shopping-app/voice-parser evaluate
pnpm test
pnpm typecheck
pnpm lint
pnpm supabase:test
pnpm mobile:bundle-check
```

El corpus etiquetado en `src/fixtures/local-corpus.ts` cubre los fallos detectados
y sus variantes: productos omitidos, pausas, envases, atributos, negaciones y
autocorrecciones. El evaluador comprueba número de artículos y campos anotados,
preselecciones indebidas y tiempos p50/p95 de interpretación en el equipo actual.
Son métricas de regresión sobre texto, no de reconocimiento de audio ni de latencia
en móvil. Las pruebas también incluyen listas largas para detectar recursión o
pérdida de artículos.

La siguiente evaluación de producto necesita dictados consentidos en Android e
iOS, diferentes acentos, ruido y pausas. Un conjunto reservado debería medir
productos omitidos/adicionales, exactitud de cantidades/atributos, correcciones
del usuario y latencia. Un CRF o embeddings requieren ese conjunto de datos y
validación propia; no se añaden modelos, dependencias ni APIs para esta mejora.

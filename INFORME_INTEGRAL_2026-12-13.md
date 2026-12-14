# Informe integral de Kinetic — 13 de diciembre de 2026

> **Decisión de producto:** mejorar la experiencia de uso de lo que ya existe, sobre todo al entrenar. La etapa 1 está implementada localmente y la etapa 2 en validación. Las demás etapas y los bocetos son propuestas para revisar, no compromisos. Las funciones nuevas quedan fuera del alcance actual.

## Lectura rápida

Kinetic tiene una identidad propia y suficientes funciones. Antes de rediseñar o sumar herramientas, hay que garantizar que una serie anotada no se pierda, que cada cuenta vea solo sus datos y que la app registre lo mismo que muestra. Después, el objetivo es reducir esperas, desplazamientos y decisiones innecesarias durante el entrenamiento.

- [Etapa 1: ocho puntos y cómo comprobarlos](#etapa-1)
- [Problemas de integridad](#integridad) · [Rendimiento y PWA](#rendimiento) · [Diseño](#diseno)
- [Pantallas y edición](#pantallas) · [Sesión activa](#sesion) · [Motor](#motor) · [Historial y progreso](#progreso) · [Perfil](#perfil)
- [Mantenimiento](#arquitectura) · [Accesibilidad](#accesibilidad) · [Ideas aplazadas](#ideas) · [Plan original](#plan)

<a id="etapa-1"></a>

### Etapa 1: integridad y correcciones

Orden original de intervención. Conviene verificar cada corrección por separado antes de pasar a la siguiente. Las casillas marcadas indican implementación local, no publicación. Las secciones siguientes conservan el diagnóstico original.

**Avance local · 13/12/2026.** Puntos 1–8 implementados localmente. TypeScript, compilación PWA, 173 pruebas automatizadas y 6 recorridos en Chromium con servidor simulado pasaron. No se modificaron datos históricos ni producción.

- Se separaron las rutinas, el entrenamiento, la última rutina y los pendientes por cuenta. Los registros anteriores sin titular verificable se conservan aislados. Un borrador antiguo sin equivalente remoto no se adjudica automáticamente.
- El cierre requiere confirmación del servidor o escritura local de la sesión completa. Con doble fallo, la sesión permanece abierta. Si el almacenamiento ya fallaba al cargar una serie, no hay garantía de recuperarla tras cerrar la app: se avisa que solo está en memoria.
- Se verificó la salida de minutos y segundos, la reapertura de 45 s y el envío sin peso. Queda validar el recorrido hasta Historial y volumen con una base de prueba y revisar la PWA instalada en iPhone.
- Las rutinas que no se pudieron guardar se reintentan con los mismos identificadores, incluso tras recargar. Los borradores intencionales no inician un envío. Las pruebas incluyen una respuesta perdida y una edición durante el reintento.
- La importación usa [una única operación de base de datos](supabase/migrations/20261213223349_import_routine_atomic.sql). Se verificaron reversión, reintento, creación y reutilización de ejercicios privados y rechazo de otra cuenta en PostgreSQL embebido con esquema reducido. La misma pestaña conserva los identificadores para reintentar el mismo archivo si se pierde la respuesta.
- **Antes de publicar el frontend:** validar la migración con el esquema y las políticas reales en un entorno de prueba, ejecutar [la prueba de importación](tests/security/import-routine-atomic.sql) y aplicar la migración autorizada en destino. Sin la nueva función la importación no estará disponible. No se aplicó a producción.
- [Etapa 2: avance y prueba en iPhone](#etapa-2).

- [x] **1. Separar datos por usuario.** Probar A → cerrar sesión → B en el mismo dispositivo con fallo de red. B no debe ver ni sincronizar información de A. Conservar los pendientes de A.
- [x] **2. Proteger la sesión hasta confirmar su respaldo.** Si fallan red y almacenamiento a la vez, no descartar las series ni comunicar que quedaron en cola. Comprobar cierre, reapertura y reintento sin duplicados.
- [x] **3. Corregir minutos y segundos.** Registrar 45 s sobre un plan de 30 s y verificar captura, envío, historial y volumen. Repetir con minutos. No modificar registros históricos sin análisis y autorización.
- [x] **4. Conservar lo realizado al saltear.** Probar sin series, con series parciales y al quitar el estado de salteado.
- [x] **5. Proteger series diferentes.** Al modificar la primera carga de 20/30/40 a 22, preservar 30 y 40. Verificar también repeticiones y series al fallo.
- [x] **6. Completar la sincronización de rutinas.** Guardar con mala conexión, recargar y recuperar la red. Confirmar que la rutina llegue al servidor sin volver a guardarla.
- [x] **7. Evitar importaciones parciales.** Si falla una inserción intermedia, no dejar una rutina incompleta ni duplicarla al reintentar.
- [x] **8. Agregar pruebas de regresión.** Incluir estos escenarios a medida que se corrijan, con datos ficticios y sin afectar producción.

## 1. Evaluación general

Revisión desde las perspectivas de uso en el gimnasio, diseño de producto y mantenimiento en producción. Las puntuaciones reflejan una valoración profesional subjetiva, no una medición automática.

| Área | Valoración | Estado |
|---|---:|---|
| Identidad visual | 8,5/10 | Muy buena |
| Funcionalidades | 8,5/10 | Muy completa |
| Navegación | 8/10 | Buena |
| Experiencia durante el entrenamiento | 7/10 | Mejorable |
| Creación y edición de rutinas | 6,5/10 | Mejorable |
| Historial y progreso | 7,5/10 | Buena |
| Rendimiento | 6,5/10 | Mejorable |
| Funcionamiento sin conexión | 5/10 | Prioritario |
| Integridad de los datos | 5,5/10 | Prioritario |
| Accesibilidad | 5,5/10 | Mejorable |
| Arquitectura y mantenimiento | 6,5/10 | Mejorable |

### Alcance y límites de la revisión original

Se revisaron las pantallas principales, servicios, sincronización y migraciones relevantes sobre la base local `e71dc43` con cambios pendientes. Se utilizó la compilación local existente en Chromium, con anchos móviles de 360 y 393 px y escritorio de 1280 px. Se probaron ambos temas y se simularon latencia, errores remotos, falta de almacenamiento y cambios de cuenta. Se usaron datos ficticios, no entrenamientos reales.

TypeScript pasó sin errores y las 162 pruebas automatizadas de 25 archivos pasaron. Las pruebas adicionales detectaron problemas que esa batería no cubría. No se validó la PWA instalada en un iPhone físico. Las observaciones no son una auditoría del estado actual de producción.

<a id="integridad"></a>

## 2. Problemas críticos encontrados

### 2.1. Riesgo de pérdida al finalizar una sesión — crítico, reproducido

Si falla el envío a Supabase, la app intenta guardar el entrenamiento en la cola local. Se simularon simultáneamente un fallo del servidor y un error de cuota del almacenamiento:

| Comprobación | Resultado |
|---|---|
| Guardado remoto | Falló |
| Escritura persistente de la cola | Falló |
| Sesión activa | Eliminada |
| Mensaje | «Tu entrenamiento se guardará cuando haya conexión» |

La copia en memoria podría perderse al cerrar o recargar antes de sincronizar. La cola captura el error sin informar al llamador que no pudo persistirlo. También existe un camino de emergencia que intenta encolar días, ejercicios y series vacíos.

**Propuesta:** no eliminar la sesión sin una copia completa confirmada, retirar el guardado vacío y distinguir «Guardado en servidor», «Guardado en este dispositivo» y «No se pudo guardar». Evaluar IndexedDB para pendientes.

Referencias: [SyncQueue](src/services/syncQueue/SyncQueue.ts), [finalización](src/app/useAppState.ts) y [procesador](src/services/syncQueue/syncProcessor.ts).

### 2.2. Caché compartida entre cuentas — crítico, reproducido

En el mismo navegador, A tenía una rutina y cerró sesión. Al entrar B y fallar la consulta remota, el Panel mostró la rutina local de A. La clave de caché es compartida. Esto no indica que Supabase entregue datos de otras cuentas.

**Propuesta:** separar por identidad todas las copias locales, limpiar el estado en memoria al cambiar de cuenta y procesar solo las operaciones del usuario autenticado. Revisar cómo reconocer datos heredados antes de asignarlos a una cuenta.

Referencias: [caché de rutinas](src/features/routines/localRoutineCache.ts) y [repositorio](src/features/routines/repository.ts).

### 2.3. Saltear borra series registradas — alto, reproducido

Tras registrar 12 × 25 kg, «Saltear» eliminó el registro y quitar el estado no lo recuperó. No hubo advertencia. Un usuario puede haber realizado dos de cuatro series y decidir interrumpir el ejercicio.

**Propuesta:** si no hay registros, saltear el ejercicio completo; si los hay, conservarlos y marcar solo lo restante. Poder reanudar sin reconstruir datos.

### 2.4. El tiempo se envía como peso — crítico, reproducido en segundos

Un ejercicio planificado en 30 s y realizado en 45 s mostraba 45 s en la pantalla. Se inspeccionó lo enviado al servidor simulado:

| Campo | Enviado | Esperado |
|---|---:|---:|
| Peso realizado | 45 | Vacío |
| Segundos realizados | Vacío | 45 |
| Segundos planificados | 30 | 30 |

La pantalla recurre al peso cuando falta la duración. Minutos comparte la misma lógica. Puede alterar historial, volumen y progresión. Corregir la captura y evaluar por separado si existen registros históricos afectados, sin convertirlos de forma indiscriminada.

Referencias: [detalle de rutina](src/views/RoutineDetailKineticView.tsx) y [exportación de sesión](src/services/sessionCompletion/exportSessionData.ts).

### 2.5. Editar la primera serie sobrescribe las siguientes — alto, reproducido

| Serie | Antes | Tras editar solo la primera |
|---|---:|---:|
| 1 | 20 kg | 22 kg |
| 2 | 30 kg | 22 kg |
| 3 | 40 kg | 22 kg |

Al crear puede ser útil replicar valores. Al editar, respetar las diferencias ya planificadas. «Aplicar a todas» sería una posible solución explícita, sujeta a revisión de UX.

Referencia: [editor](src/views/ExerciseEditorView.tsx).

### 2.6. Sincronización incompleta de rutinas — alto, detectado en código

El guardado general fallido conserva la rutina local y la marca como pendiente, pero no se identificó un encolado automático equivalente al que sí existe para las notas. Puede quedar pendiente hasta que se guarde de nuevo. Distinguir este escenario de un borrador creado a propósito en el dispositivo.

Además, la cola permite eliminar operaciones de más de siete días. No aplicar esa caducidad silenciosa a entrenamientos sin respaldo remoto.

<a id="rendimiento"></a>

## 3. Rendimiento y comportamiento como PWA

### 3.1. Inicio

Dos mediciones individuales locales, no tiempos de producción ni promedios:

| Demora simulada por consulta | Tiempo hasta ocultar la pantalla de carga |
|---|---:|
| 100 ms | 0,35 s |
| 1.200 ms | 2,87 s |

Se observaron 12 solicitudes simuladas al iniciar con sesión activa. Intervienen autenticación, comprobación y lectura del perfil, preferencias, rutinas completas, recuperación de sesión, estadísticas semanales, objetivos, novedades y bandeja de revisión. Hay consultas paralelas, otras encadenadas y otras en segundo plano. El límite de 6 s no es absoluto si aún falta resolver la autenticación.

**Propuesta de prioridades:**

1. Identidad, tema, idioma y entrenamiento activo.
2. Rutina actual y datos para entrenar.
3. Estadísticas, novedades, revisión del catálogo y objetivos en segundo plano.

<a id="etapa-2"></a>

### Etapa 2 · Avance local del 13/12/2026

- Al recargar desde el entrenamiento se recupera la rutina de la cuenta, incluyendo cambios pendientes, y se busca el ejercicio en curso o el siguiente. Si existe copia local, la validación remota no bloquea la vista. Una respuesta vacía o un fallo de conexión no eliminan el registro local. Los datos antiguos sin titular siguen requiriendo verificación.
- Si se salió al Panel no se fuerza la vuelta a la rutina. Si la app sigue abierta, volver al primer plano no reinicia la serie en edición. Una recarga completa solo recupera series ya confirmadas y guardadas localmente.
- Una sola lectura inicial del perfil, sin precargar las dos imágenes anatómicas en el HTML. Estadísticas semanales diferidas y menos consultas de revisión. Panel y catálogo de búsqueda reutilizan resultados en memoria por cuenta (30 y 60 segundos), con invalidación al guardar y cambiar de cuenta.
- Prueba aislada en Chromium con 800 ms de demora simulada por consulta de perfil: antes 1967 ms y dos lecturas; última ejecución 1437 ms y una lectura hasta retirar la pantalla de carga. No incluye Historial ni mide iOS. TypeScript, compilación PWA, 176 pruebas unitarias y 9 recorridos simulados pasaron.
- **Pendiente en iPhone instalado:** con datos móviles y luego Wi-Fi, registrar una serie, dejar la app en segundo plano 1–3 minutos y volver. Comprobar el día, ejercicio, registros y tiempo transcurrido. Repetir tras cerrar y abrir la PWA, y tras salir deliberadamente al Panel. Distinguir una reanudación de una recarga. Sigue sin confirmarse por qué iOS descarga la app de memoria.

### 3.2. Regreso del segundo plano

Se reportaron vueltas al Panel al regresar tras 1–3 minutos, sobre todo con datos móviles, aunque el entrenamiento siguiera activo. En una simulación con la sesión local y una validación remota fallida, los datos seguían almacenados, pero el Panel no mostraba el indicador. Una recarga completa tampoco recupera por defecto la pantalla anterior. Esto no demuestra por qué iOS recarga la PWA.

**Propuesta:** identificar al usuario, recuperar su sesión, día, ejercicio y registros, validar contra Supabase en segundo plano y reconciliar sin descartar datos prematuramente. Guardar contexto de navegación. Medir por separado arranque, retorno, autenticación y consultas en iPhone físico, con distintas conexiones. La medición anterior que incluía visitas al Historial no representa un inicio aislado.

### 3.3. Paquetes y recursos

La separación previa de paquetes fue acertada. Tamaños locales aproximados, sin comprimir:

| Recurso | Tamaño |
|---|---:|
| Principal | 197 KB |
| Supabase | 207 KB |
| React | 189 KB |
| Animaciones | 126 KB |
| Arrastre | 115 KB |
| Compilación completa | 4 MB |

El paquete principal no parece el mayor problema. Revisar las 14 variantes tipográficas, la precarga de imágenes anatómicas al abrir el Panel, descargas repetidas del catálogo y estadísticas, y consultas periódicas de la bandeja de revisión en cuentas no revisoras. El total compilado no equivale a la descarga inicial.

<a id="diseno"></a>

## 4. UI — Diseño visual

### 4.1. Identidad

Conservar Kinetic, el fondo oscuro, el verde lima principal, el naranja secundario, los títulos deportivos, la barra flotante con lente desplazable y el uso limitado de Liquid Glass. No se propone rediseñar desde cero.

Títulos grandes, mayúsculas, cursivas, espaciado entre letras, radios distintos, sombras, resplandores, transparencias, gradientes y animaciones compiten entre sí. Reducirlos donde distraen para mantener un carácter deportivo más limpio.

### 4.2. Tipografía

No cambiar otra vez la familia de entrada. Hay textos de 8–10 px con opacidades del 20 o 40 %, difíciles de leer con luz intensa, movimiento o el teléfono alejado. Reservar Barlow Condensed para títulos y números destacados, e Inter para el resto, con menos mayúsculas y espaciado.

| Elemento | Tamaño propuesto |
|---|---:|
| Título principal | 36–42 px |
| Título de sección | 20–24 px |
| Nombre de ejercicio | 17–19 px |
| Texto normal | 15–16 px |
| Información secundaria | 13–14 px |
| Etiquetas pequeñas | 11–12 px |

### 4.3. Modo claro

Los textos secundarios se ven demasiado tenues, los resplandores reducen la separación entre componentes y algunas etiquetas superiores del mapa muscular prácticamente desaparecen sobre el fondo oscuro de la imagen. Revisar el contraste de tarjetas y diseñar el tema claro por separado, no solo intercambiar colores.

### 4.4. Barra inferior

La barra es uno de los elementos mejor logrados. Mantener su geometría e interacción. Unificar la posición y prioridad del encabezado, indicador de sesión, avisos de sincronización, botones de cancelar y finalizar, navegación inferior y aviso de actualización. Si coinciden, queda poco espacio útil y pueden ocultar contenido.

<a id="pantallas"></a>

## 5. UX — Pantallas y edición

### 5.1. Inicio de sesión

La imagen y el mensaje promocional ocupan demasiado espacio en móviles pequeños. Parte del formulario queda fuera de la primera pantalla. No hay recuperación de contraseña en la interfaz. La versión está escrita manualmente y «Sistema nominal» no refleja una comprobación real. Hay imágenes externas dependientes de terceros.

**Propuesta:** logo, bienvenida, acceso con Google, correo y contraseña, recuperación y creación de cuenta. Retirar información técnica que no aporta al usuario.

### 5.2. Panel principal

Es la pantalla que más convendría replantear. Debería responder «¿Qué voy a entrenar hoy?». Al reconstruir rutinas desde Supabase no se completa «Última sesión». «Enfoque» suele ser el primer día o CORE, no un objetivo muscular. Con una sesión en curso también aparece «Entrenar ahora».

**Boceto de discusión:**

```text
Buenas tardes, Fabián

ENTRENAMIENTO ACTIVO
Rutina 5 días · Día 3
Press plano con barra
Serie 2 de 4                 00:42:15

[ Continuar entrenamiento ]

ESTA SEMANA
3 sesiones      4 h 15 min
28.450 kg       32 ejercicios
Meta semanal    ████████████░░░░ 75 %
[ Ver progreso ]

ÚLTIMO ENTRENAMIENTO
Día 2 · Rutina 5 días
Ayer · 1 h 12 min
```

Sin sesión activa, mostrar la última rutina utilizada y sugerir el próximo día sin seleccionarlo automáticamente. Dejar editar y eliminar en Rutinas. En el estado vacío ofrecer crear la primera rutina, importar o explorar ejercicios; hoy se explica qué hacer pero no se ofrece una acción directa en esa tarjeta.

### 5.3. Mis rutinas

Crear e importar ocupan demasiado espacio para quien ya entrena. En una prueba móvil, la primera rutina arrancaba aproximadamente a mitad de pantalla. Dar prioridad a la biblioteca cuando ya hay rutinas.

```text
MIS RUTINAS                     [ + ]
[ Importar rutina ]

Rutina 5 días                     ⋯
5 días · 32 ejercicios
Última sesión: ayer
[ Entrenar ]

Rutina 4 días                     ⋯
4 días · 26 ejercicios
Última sesión: 10 dic.
[ Entrenar ]
```

Un menú contextual podría reunir editar, duplicar, exportar, archivar y eliminar. Archivar permitiría conservar una rutina en desuso. Otra posibilidad es distinguir una favorita o principal. Las acciones nuevas son solo ideas.

### 5.4. Creación y edición de rutinas

La grilla de siete días más CORE y la lista de días incorporados representan dos veces lo mismo. Además, algunos cambios se aplican de inmediato y otros requieren «Guardar rutina». Aclarar qué está guardado y qué está pendiente.

```text
EDITAR RUTINA
Rutina 5 días

Día 1 · Pecho y tríceps          >
Día 2 · Espalda y bíceps         >
Día 3 · Piernas                  >
Día 4 · Hombros                  >
Día 5 · Tren superior            >
CORE · Opcional                  >

[ + Agregar día ]
```

Conservar el arrastre de ejercicios. Como ideas para evaluar: duplicar y reordenar días, cambiar sus nombres, copiar ejercicios entre días y mover un ejercicio a otro día.

### 5.5. Editor de ejercicios

Se muestra «Sesión activa» incluso al editar sin entrenamiento iniciado. A veces queda seleccionada la lupa en flujos que pertenecen a Rutinas.

**Propuesta:** usar el nombre completo del ejercicio como título en vez de «Editor», indicar el día, mostrar si se mide por tiempo, carga externa o peso corporal y validar las entradas. Cuando se requiere una cantidad entera de repeticiones, no aceptar vacíos ni decimales. Evaluar duplicar una serie y «Aplicar a todas».

<a id="sesion"></a>

## 6. Entrenamiento activo

Es la pantalla de uso más importante. Con siete ejercicios de cuatro series hay 28 tarjetas, además de encabezados, indicadores y notas. Reducir desplazamientos y facilitar la lectura sin perder la comparación entre registro y plan.

### 6.1. Vista compacta para comparar con la actual

```text
DÍA 3                          00:42:15
3 de 7 ejercicios
██████████░░░░░░░░░░

Press plano con barra
Pectorales

       Objetivo        Realizado
  1    12 × 30 kg      12 × 35 kg ✓
  2    12 × 30 kg      11 × 35 kg ✓
  3    12 × 30 kg      [ Registrar ]
  4    12 × 30 kg      [ Registrar ]

Nota: banco en posición 3
[ Descansar 1:30 ]

Press inclinado con mancuernas
4 series · 12 reps · 20 kg
```

El objetivo es ver casi todo un ejercicio sin desplazarse. Probar un prototipo antes de sustituir la vista actual.

### 6.2. Registro rápido

Hoy se abre y confirma cada serie aunque coincida con el plan. Una posibilidad es tocar un check para confirmar lo planificado y tocar los valores para editar. En series al fallo seguiría siendo necesario ingresar lo realizado.

### 6.3. Último registro

Consultar el rendimiento anterior sin salir al Historial. Ejemplo: plan de 12 × 30 kg, última vez 12 × 35 kg. También podría mostrarse por serie:

| Serie | Anterior | Hoy |
|---|---|---|
| 1 | 12 × 35 kg | 12 × 35 kg |
| 2 | 11 × 35 kg | Registrar |
| 3 | 9 × 35 kg | Registrar |

Si se aprueba, obtenerlo con una consulta para los ejercicios del día, sin descargar todo el historial.

### 6.4. Descanso

Mantener ruedas, presets y alarma. Hoy cerrar el diálogo reinicia el descanso. Evaluar minimizarlo en el encabezado junto al tiempo de sesión para consultar un ejercicio, tomar una nota o revisar el historial. Otras ideas aplazadas: inicio automático opcional al confirmar, descanso por ejercicio y repetir el último tiempo utilizado. Mantener separado el cronómetro.

### 6.5. Finalización

Hoy hay una confirmación y un mensaje. Un resumen podría mostrar qué se realizó y qué cargas se actualizaron, especialmente si bajaron:

```text
ENTRENAMIENTO COMPLETADO
Rutina 5 días · Día 3

1 h 24 min       8.766 kg
6 ejercicios     23 series

NUEVAS CARGAS
Press plano       30 → 35 kg
Remo en polea     45 → 50 kg

MEJORES MARCAS
Curl de bíceps    15 kg

[ Ver detalle ]   [ Finalizar ]
```

<a id="motor"></a>

## 7. Motor de ejercicios

Conservar el mapa muscular como elemento distintivo y dar más protagonismo a la búsqueda. Hoy se muestran hasta ocho coincidencias globales, no hay tolerancia general a errores ortográficos y si falla la carga del catálogo se puede interpretar como una búsqueda sin resultados. El catálogo puede descargarse de nuevo al navegar entre pantallas. Revisar el contraste de las etiquetas en modo claro y las áreas táctiles.

**Ideas:** recientes, favoritos a mano, ver todas las coincidencias, nombres similares antes de crear, sinónimos y búsqueda aproximada, filtros por equipamiento, historial individual y fecha de última realización. Distinguir discretamente los ejercicios personales sin agregar una etiqueta cuando el grupo está vacío.

<a id="progreso"></a>

## 8. Historial y progreso

### 8.1. Historial

Los nombres personalizados de los días pueden estar en la instantánea histórica, aunque la interfaz presenta principalmente el número de día. Priorizar el nombre personalizado cuando exista, diferenciándolo de la rutina. Evaluar filtros por rutina, día y ejercicio, calendario mensual, comparación entre sesiones y acceso a la evolución de un ejercicio.

### 8.2. Menú de Progreso

A 360 px se observaron «RESUM…», «EJERCI…», «RUTINAS», «RÉCOR…». A 393 px también se recortó «Ejercicios». Evaluar dos filas o un selector compacto antes que reducir más la letra.

### 8.3. Consistencia de las métricas

| Métrica | Observación |
|---|---|
| Volumen | Panel e Historial pueden incluir peso corporal; Progreso calcula carga externa. |
| Tiempo | Los ejercicios de tiempo pueden enviarse como peso. |
| Variación | Si el período previo es cero, puede aparecer un aumento del 100 %. |
| Tiempo semanal | Se muestra el promedio por sesión junto a una meta semanal total. |
| Unidades | Se guarda la preferencia de libras, pero las pantallas principales siguen usando kg. |
| Gráficos | Algunos puntos se distribuyen por índice aunque el tiempo entre sesiones sea distinto. |

Ejemplo: entrenar el 1, 2 y 25 de diciembre puede dar tres puntos equidistantes. Diferenciar evolución por sesión de evolución por fecha. Definir criterios comunes de cálculo y presentación antes de incorporar reportes.

### 8.4. Posibles métricas, no aprobadas

Evolución por grupo muscular, comparación de rutinas, récords históricos y del período, series semanales por músculo, ejercicios con mayor progreso o sin cambios durante semanas, evolución del peso corporal y comparación entre lo planificado y lo realizado. Parte de la información ya existe: priorizar que sea comprensible.

<a id="perfil"></a>

## 9. Perfil y configuración

Conservar la organización por submenús. Las opciones siguientes son posibilidades, no un listado de cambios aprobados:

- **Entrenamiento:** objetivos, unidades efectivas, preferencias de descanso, actualización de cargas y registro rápido.
- **Preferencias:** tema, idioma, animaciones reducidas, tamaño de texto y pantalla inicial.
- **Datos y cuenta:** cambio y recuperación de contraseña, exportación de datos personales, sincronización, cierre de sesión local o global y eliminación de cuenta.

Hoy cerrar sesión solicita cierre global y elimina el entrenamiento local activo. Advertir si hay una sesión o información pendiente. Separar las herramientas técnicas de diagnóstico de las opciones habituales.

<a id="arquitectura"></a>

## 10. Arquitectura y calidad del código

| Archivo en la revisión | Líneas |
|---|---:|
| [RoutineDetailKineticView.tsx](src/views/RoutineDetailKineticView.tsx) | 1.818 |
| [Repositorio de rutinas](src/features/routines/repository.ts) | 1.588 |
| [useAppState.ts](src/app/useAppState.ts) | 1.278 |
| [ExerciseListView.tsx](src/views/ExerciseListView.tsx) | 1.097 |
| [SettingsView.tsx](src/views/SettingsView.tsx) | 1.089 |
| [index.css](src/index.css) | 1.040 |
| [ProgressView.tsx](src/features/progress/ProgressView.tsx) | 919 |

La dificultad no es solo el tamaño. El detalle de rutina combina ejercicios, gestión de días, temporizador, cronómetro, audio, registro de series, notas, confirmaciones, navegación y finalización. Un cambio localizado puede afectar otra tarea.

Separar presentación de lógica de negocio, aislar la sesión activa, centralizar volumen, tiempo y unidades, y unificar diálogos y mensajes de éxito, error y advertencia. Reducir usos de `any`, evaluar archivos `.bak` y código obsoleto antes de eliminarlos, incorporar recuperación de errores de interfaz y reforzar las pruebas de integración.

La [importación](src/utils/routineImport.ts) crea registros en operaciones sucesivas. Si una falla puede quedar una importación parcial. Propuesta: validar y persistir de forma transaccional, todo o nada.

<a id="accesibilidad"></a>

## 11. Accesibilidad

En un gimnasio es habitual usar el teléfono con una mano, con sudor, cansancio y poco tiempo entre series. La accesibilidad afecta directamente la posibilidad de registrar bien una sesión.

- Dar un nombre accesible a los botones que solo muestran un icono y asociar cada etiqueta a su campo.
- Revisar los textos más pequeños, el contraste en ambos temas y el tamaño real del área que responde al toque. Separar acciones de consecuencias opuestas.
- Evitar que el color sea la única forma de distinguir estados, resultados o errores. Acompañarlo con texto o un símbolo reconocible.
- Unificar el comportamiento del foco al entrar y salir de los diálogos. Comprobar teclado, lector de pantalla y ampliación del texto.
- Respetar la preferencia de movimiento reducido de manera consistente en navegación, transiciones y gráficos.

<a id="ideas"></a>

## 12. Ideas de producto aplazadas

Se conservan para que el informe original quede completo. **No están aprobadas ni se propone incorporarlas ahora.** Valor y complejidad son estimaciones iniciales, no plazos.

| Funcionalidad | Valor | Complejidad |
|---|---|---|
| Último registro por ejercicio | Muy alto | Media |
| Registro rápido de series | Muy alto | Baja |
| Resumen al finalizar | Muy alto | Media |
| Descanso minimizable | Muy alto | Media |
| Recuperación inteligente de sesión | Muy alto | Alta |
| Duplicar rutinas y días | Alto | Media |
| Archivar rutinas | Alto | Baja |
| Calendario de entrenamientos | Alto | Media |
| Sustituir un ejercicio durante la sesión | Alto | Media |
| Agregar un ejercicio puntual durante la sesión | Alto | Media |
| Evolución del peso corporal | Medio | Media |
| Registro de esfuerzo percibido (RPE/RIR) | Medio | Media |
| Personalización del Panel | Medio | Media |
| Compartir resumen de entrenamiento | Medio | Baja |
| Plantillas de rutinas | Medio | Media |

Por ejemplo, una sustitución puntual permitiría entrenar si una máquina está ocupada sin alterar la rutina de las próximas semanas. Antes de sumar algo así, conviene determinar si existe un problema frecuente que no se pueda resolver simplificando un flujo actual.

<a id="plan"></a>

## 13. Plan original y decisiones pendientes

| Etapa | Objetivo | Prioridad original | Decisión |
|---|---|---|---|
| 1 | Integridad de datos y corrección de errores funcionales | Crítica | Prioridad acordada; [ocho puntos](#etapa-1) |
| 2 | Sincronización, recuperación de sesiones y rendimiento PWA | Crítica | Aprobada; [validación local](#etapa-2) |
| 3 | Consistencia de métricas, unidades y reportes | Alta | Revisar |
| 4 | Sistema visual, tipografía, contraste y accesibilidad | Alta | Revisar |
| 5 | Rediseño del Panel, rutinas y entrenamiento activo | Alta | Revisar por pantalla |
| 6 | Nuevas funcionalidades y evolución del producto | Media | Aplazada, fuera de alcance |

Para cada corrección: reproducir el problema, acordar el resultado esperado, probar el cambio en aislamiento y revisar el resultado antes de continuar. Para los cambios de UX, comparar con la versión actual en el teléfono: ¿se entiende antes qué hacer?, ¿hay menos toques o desplazamientos?, ¿es más difícil equivocarse?, ¿queda claro qué se guardó?

### Conclusión

Kinetic ya reúne rutinas personalizadas, registro, progresión, catálogo, reportes y funcionamiento como PWA. Mantendría la tecnología y la identidad visual. No priorizaría una reescritura ni más ajustes de Liquid Glass. La mejora más importante es que la app acompañe el entrenamiento: que el usuario encuentre enseguida dónde continuar, pueda registrar sin distraerse y confíe en los datos al volver.

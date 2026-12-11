# EcoTwin · Santo Domingo

Prototipo académico de navegación 3D e inundaciones sobre el modelo TerraPrinter proporcionado para Santo Domingo, Ecuador.

## Ejecutar en localhost

Desde esta carpeta, instala la dependencia local una vez con `npm install`. Luego sirve la carpeta por HTTP, por ejemplo con `python -m http.server 4173`, y abre `http://localhost:4173`.

El modelo se carga desde `assets/santo-domingo-terraprinter.glb`; Three.js y sus complementos se sirven desde `node_modules`, así que no dependen de una CDN.

## Navegación y simulación

- Arrastra para orbitar, usa la rueda para acercarte y alejarte, y presiona W/A/S/D para desplazarte. «Vista a nivel de calle» ofrece una perspectiva cercana al sector elegido.
- Haz clic dentro del recuadro verde del mapa y elige el radio del sector (250, 500 u 800 m). Ese círculo se refleja en el mapa 2D y en el 3D; la lluvia y las zonas de agua del escenario se limitan al sector seleccionado.
- El agua azul del GLB está oculta para dejar libre la escena de ríos precargados. Se añadieron casas de relleno procedurales cerca de zonas construidas; son volúmenes de referencia para la demostración, no edificios oficiales ni un catastro.
- Al avanzar la tormenta, los charcos del sector crecen y se conectan; el nivel azul sube por las fachadas de las casas complementarias para hacer visible la inundación en la demo.
- Ajusta lluvia, duración, drenaje y obstrucciones; el preset carga una tormenta hipotética severa. Pulsa «Simular lluvia en este sector» para ver la lluvia y los charcos dentro del círculo elegido. No representa por sí sola el fenómeno de El Niño ni predice viviendas inundadas.
- Pulsa «Casas extra» para comparar el modelo TerraPrinter con las viviendas complementarias de referencia.
- «Reiniciar vista» recupera la toma aérea inicial. Los controles permiten cambiar los parámetros y volver a simular.
- Se retiraron las caras verticales del borde de la base del terreno y se filtraron componentes del modelo de edificios que parecen muros largos y bajos. Es un filtro geométrico aproximado.

## Cobertura y límites

El GLB tiene una extensión aproximada de 3 × 3 km, centrada cerca de -0.2537, -79.1763. Permite recorrer esa zona modelada; las áreas de Santo Domingo fuera de ese recuadro no están incluidas en el archivo.

El selector usa el mapa base de OpenStreetMap y requiere conexión a Internet. Se muestra su atribución en el mapa; el servicio de mosaicos está sujeto a la [política de uso de mosaicos de OpenStreetMap](https://operations.osmfoundation.org/policies/tiles/).

El escenario usa un relieve agregado de Mapzen Terrain Tiles en AWS (cuadrícula local de 129 × 129; unos 23 m entre muestras) y muestra acumulación visual en zonas bajas de referencia dentro del sector escogido. La profundidad se calcula de forma simplificada a partir de la lluvia acumulada y controles de drenaje; no resuelve caudales de ríos, saturación del suelo, alcantarillado real, flujo calle por calle ni entrada de agua a las viviendas. No es un modelo calibrado ni un pronóstico. No debe usarse para decisiones de emergencia.

Datos: TerraPrinter; el GLB atribuye geometrías a OpenStreetMap y Copernicus / Mapzen. El relieve adicional procede de [Mapzen Terrain Tiles en AWS](https://registry.opendata.aws/terrain-tiles/) y su [guía de formatos y atribución](https://github.com/tilezen/joerd/blob/master/docs/formats.md).

## Novedades de esta versión

Se amplió el prototipo para pasar de "simulador visual" a una herramienta que **analiza y propone decisiones**:

- **Corrección de carga del mapa 3D:** se corrigió un error en `app.js` (`simulate.addEventListener`) que detenía el script antes de inicializar Three.js. Ahora el modelo 3D carga correctamente.
- **Agente de riesgo (IA de decisiones):** panel que lee el escenario actual (intensidad, duración, drenaje, obstrucciones) y genera nivel de riesgo, profundidad estimada, zonas de acumulación, edificaciones y población aproximada afectada, además de **recomendaciones accionables**. Funciona offline por reglas (no requiere API ni LLM).
- **Hidrología real desde el DEM:** el agua se ubica usando **acumulación de flujo D8** sobre `assets/santo-domingo-dem.json`, siguiendo los bajos reales del terreno en lugar de puntos genéricos.
- **Ruta de evacuación:** el botón **Ruta** calcula con **A\*** un camino hacia terreno alto evitando las zonas bajas, y lo dibuja sobre el modelo 3D.
- **Mitigación / infraestructura verde:** toggles de **pavimento permeable**, **jardines de lluvia** y **mejora de drenaje** que reducen la inundación y muestran el porcentaje de mejora en tiempo real (antes/después).
- **Clima real y presets de El Niño:** carga la lluvia real prevista desde **Open-Meteo** (requiere conexión) y ofrece presets históricos (1997–98, 2015–16, 2022–23).
- **Realismo del mapa 3D:** cielo físico con `THREE.Sky`, *tone mapping* ACES, iluminación por entorno (IBL con `PMREMGenerator`), sombras suaves de mayor resolución y post-proceso (**SSAO + SMAA**) que se desactiva automáticamente si el equipo va lento. Estos módulos se sirven localmente desde `node_modules`; no requieren CDN.
- **Terreno y ciudad realistas basados en datos:** el terreno usa **color por vértice** calculado a partir de elevación, pendiente y densidad urbana (calles + edificios), diferenciando áreas naturales, suelos y zonas urbanizadas. Las **fachadas y techos** del GLB se colorean por orientación de la normal (pared vs. cubierta) y altura, con materiales PBR. La vegetación se añade con **InstancedMesh** (650 árboles) distribuida en los bordes urbanos, y el agua de inundación usa materiales con **reflejos del cielo**.

  > Limitación técnica: el GLB **no incluye coordenadas UV** ni imagen georreferenciada con licencia verificable, por lo que **no se aplican ortofotos ni texturas satelitales** (haría falta generar UVs y disponer de una imagen georreferenciada autorizada). El realismo se logra con atributos geométricos y datos disponibles, sin inventar imágenes. La malla `Water` del GLB permanece oculta porque es un plano que cubre toda la extensión; el agua mostrada es la **simulada**, no una animación decorativa.

> El alcance sigue siendo didáctico: no es un modelo hidrológico calibrado ni un pronóstico, y no debe usarse para decisiones de emergencia.

## Flujo de trabajo del equipo

El trabajo diario se integra en `develop`. `main` se conserva como versión estable y solo se actualiza al cerrar el proyecto, mediante un PR de `develop` hacia `main`.

### Empezar una tarea nueva

Crea tu rama desde la versión más reciente de `develop`:

```bash
git fetch origin
git switch develop
git pull --ff-only origin develop
git switch -c feature/nombre-de-la-tarea
```

### Mantener tu rama sincronizada

Cada vez que alguien integre cambios en `develop`, incorpora esa versión a tu rama antes de continuar con tu tarea o abrir otro PR:

```bash
git fetch origin
git switch nombre-de-tu-rama
git merge origin/develop
```

Si aparecen conflictos, resuélvelos, guarda el merge y sube la rama:

```bash
git add archivos-corregidos
git commit
git push origin nombre-de-tu-rama
```

El bot comprueba que tu rama incluya el `develop` más reciente. Si está atrasada, no integra el PR y deja un comentario con estos pasos. Después de sincronizarla, vuelve a hacer push.

### Subir el trabajo

Guarda tus cambios en un commit y sube tu rama:

```bash
git add archivos-de-tu-tarea
git commit -m "Describe el cambio"
git push -u origin nombre-de-tu-rama
```

El flujo crea o reutiliza un PR hacia `develop`, valida el candidato exacto de merge y ejecuta `npm test` junto con las comprobaciones de sintaxis y recursos. Si todo pasa, el bot lo integra en `develop`; si algo falla, comenta en el PR para que su autora o autor corrija la rama.

### Cierre del proyecto

Cuando el equipo decida que `develop` está listo, Bruce revisa la versión completa y abre el PR de `develop` a `main`. Ese PR vuelve a ejecutar las pruebas. No abras PRs de tareas individuales directamente a `main`.

En este repositorio privado, GitHub informó que la protección de ramas requiere actualizar el plan. Por eso el flujo automatizado valida y limita los PRs a `main` desde GitHub Actions, pero la configuración actual no puede impedir por sí sola que una persona con permisos de escritura haga un push directo a `main`. El equipo debe respetar el flujo anterior y evitar esos pushes.

**Privacidad:** el repositorio usa `origin` → `https://github.com/BruceRodri/ecotwin-santo-domingo.git`. No compartas tokens ni credenciales en commits o mensajes.

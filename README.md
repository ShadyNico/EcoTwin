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

## Cómo crear una rama y subirla a tu GitHub

Repositorio actual: `origin` → `https://github.com/BruceRodri/ecotwin-santo-domingo.git` (rama `main`).

1. Revisa qué archivos cambiaste:
   ```bash
   git status
   ```
2. Crea tu rama (usa un nombre descriptivo):
   ```bash
   git checkout -b feature/agente-riesgo
   ```
   Equivale a `git switch -c feature/agente-riesgo` en Git reciente.
3. Guarda los cambios en la rama con un commit:
   ```bash
   git add .
   git commit -m "Agrega agente de riesgo, hidrología DEM, mitigación y clima real"
   ```
4. Sube la rama a GitHub (crea la rama remota y la enlaza):
   ```bash
   git push -u origin feature/agente-riesgo
   ```
5. En GitHub entra al repositorio y verás el aviso **"Compare & pull request"** para abrir un **Pull Request** de tu rama hacia `main` (útil para revisar antes de fusionar).
6. Para volver a la rama principal:
   ```bash
   git checkout main
   ```
7. Para actualizar tu rama con lo último de `main`:
   ```bash
   git checkout main
   git pull origin main
   git checkout feature/agente-riesgo
   git merge main
   ```

**Autenticación:** si `git push` pide contraseña, usa un **Personal Access Token** de GitHub (Settings → Developer settings → Personal access tokens) como contraseña, o deja que el *Credential Manager* / VS Code inicien sesión. Nunca escribas el token dentro del código ni lo subas al repositorio.

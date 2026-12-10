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

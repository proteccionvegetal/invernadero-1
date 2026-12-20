# Invernadero 1

Temperatura del aire, humedad, sustrato y luz; riego y ventilación virtuales.

[Guía de funciones, uso y alcance](./documentacion.html). Este repositorio ejecuta solo su propio ambiente, con valores ficticios, sin equipos reales, datos personales, servicios externos o mensajes. El historial simulado de alertas es local al navegador mientras la app se ejecuta.

## Ejecutar

`python -m http.server 8080 --bind 127.0.0.1` y abrir http://127.0.0.1:8080/. Para publicación, usar HTTPS con GitHub Pages.

## Motor

`engine.js` calcula el estado en intervalos de un minuto simulado. `app.js` muestra lecturas, curvas, actuadores, objetivos ajustables, escenarios, comparación de histéresis contra umbral y una bandeja de alertas. Las constantes son demostrativas, no mediciones ni calibración.

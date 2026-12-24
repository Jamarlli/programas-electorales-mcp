# programas-electorales-mcp

**Pregunta a tu asistente de IA qué propone cada partido, con la cita literal y la página de su programa.**

Servidor MCP de solo lectura con los datos de [programas-electorales](https://github.com/Jamarlli/programas-electorales). Tiene las elecciones generales de 2026 (32 programas), las de 2023 (15) y las de noviembre de 2019 (21): el texto de cada programa, sus temas, las preguntas en que los partidos chocan, y los votos y escaños de cada lista.

> **No oficial.** Sin relación con ningún partido, la Junta Electoral Central ni el Ministerio del Interior.

## Instalarlo

Se ejecuta en tu ordenador, sin cuenta ni clave. Con [Node](https://nodejs.org) 22.18 o posterior y git:

```sh
claude mcp add programas-electorales -- npx -y github:Jamarlli/programas-electorales-mcp
```

En otro cliente que lance servidores por stdio:

```json
{
  "mcpServers": {
    "programas-electorales": {
      "command": "npx",
      "args": ["-y", "github:Jamarlli/programas-electorales-mcp"]
    }
  }
}
```

La primera vez tarda un poco más, porque baja los programas. Después no consulta nada en internet.

## Qué se le puede preguntar

| Pregunta | Herramienta |
|---|---|
| ¿Qué elecciones, partidos y temas hay? | `indice_elecciones` |
| ¿Dónde se presentó ERC y de dónde sale su programa? | `ver_partidos` |
| ¿Quién ganó en Teruel, y con cuántos votos? | `ver_resultados` |
| ¿Qué dice cada partido del alquiler? | `que_dice` |
| ¿Quién habla de los pisos turísticos? | `buscar_programas` |
| ¿Quién quiere subir el salario mínimo y quién no? | `ver_choque` |
| Enséñame esa propuesta entera | `ver_extracto` |
| Léeme el programa del BNG | `leer_programa` |

Los titulares, los temas y las posturas están hechos con IA y pueden fallar. Lo que vale para citar es el texto literal.

## Desarrollo

```sh
npm install
npm test                          # contra los datos reales
npm run typecheck
npm run -s pregunta que_dice '{"subtema":"alquiler"}'   # una llamada, como la de un asistente
npm run datos generales-2023-07   # vuelve a bajar los datos de una elección
```

Los datos de `data/programas/` no se editan a mano: salen de programas-electorales, en el commit que fija `scripts/programas.ts`.

## Licencia

- El código, [MIT](LICENSE). `src/comun.ts` viene de [reforma-digital](https://github.com/samuelcorsan/reforma-digital), también MIT.
- **Los programas son de sus partidos** y no están bajo ninguna licencia de este repositorio. De dónde sale cada uno, y qué hacer si un partido no quiere que el suyo esté, en [programas-electorales](https://github.com/Jamarlli/programas-electorales#licencia).
- Titulares, temas y posturas, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.es).

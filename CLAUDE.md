# programas-electorales-mcp

Servidor MCP con los programas electorales: qué propone cada partido, con su texto literal y su página, ordenado por temas, las preguntas en las que chocan y cada programa entero, junto a las candidaturas oficiales que lo llevan.

Sirve una foto de los datos que hay en `data/programas/<elección>.json`. La genera `npm run datos` a partir del repo hermano **programas-electorales** (github.com/Jamarlli/programas-electorales). Esa foto no se edita a mano: si hay que cambiar un dato, se cambia en programas-electorales y se vuelve a generar.

## De dónde sale

Empezó como una herramienta dentro de un clon de reforma-digital (samuelcorsan/reforma-digital, `packages/mcp`). Allí se quedó sin commit. Lo que hay en `docs/origen/`:
- `reforma-digital.patch`: el cambio entero, incluida la parte de la web (catálogo, escena e icono).
- `base-commit.txt`: el commit de reforma-digital sobre el que se hizo.

Sirve por si algún día se propone allí como PR. Eso solo se hace con el OK de Javier.

`src/comun.ts` es una copia del de reforma-digital.

## Comprobaciones

`npm test` (vitest, contra la foto real) y `npm run typecheck`.

## Pendiente, por orden

1. **Que arranque solo.** Hoy `createProgramasMcp()` devuelve un manejador HTTP (`createMcpHandler`) y no hay nada que lo levante. Hace falta:
   - un arranque por stdio para Claude Code;
   - un servidor HTTP mínimo;
   - un README que explique cómo añadirlo a Claude Code.
2. **Recortar `src/comun.ts`** a lo que de verdad se usa.
3. **Skill `verify`** que arranque el servidor y le haga preguntas reales con un cliente MCP.
4. `npm run datos` lee de GitHub. Hoy programas-electorales es privado, así que solo funciona pasándole una carpeta local. Javier decidirá si se hace público.

# programas-electorales-mcp

Servidor MCP con los programas electorales: qué propone cada partido, con su texto literal y su página, ordenado por temas, las preguntas en las que chocan y cada programa entero, junto a las candidaturas oficiales que lo llevan.

Sirve una foto de los datos que hay en `data/programas/<elección>.json`. La genera `npm run datos <elección>`, en el commit que fija `scripts/programas.ts`, a partir del repo hermano **programas-electorales** (github.com/Jamarlli/programas-electorales). Esa foto no se edita a mano: si hay que cambiar un dato, se cambia en programas-electorales y se vuelve a generar.

Cada usuario lo ejecuta en su ordenador (`npx`, por stdio). `npm install` compila `src/` en `dist/`, que no va a git: Node no ejecuta TypeScript dentro de `node_modules`.

## Comprobaciones

`npm test` (vitest, contra la foto real) y `npm run typecheck`. Al añadir una elección o tocar una herramienta o las instrucciones, además la skill `verify`.

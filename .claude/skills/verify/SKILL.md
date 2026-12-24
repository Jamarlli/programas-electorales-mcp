---
name: verify
description: Comprueba el servidor MCP de programas electorales con un asistente que contesta preguntas reales usando solo sus herramientas. Úsala al añadir una elección o al cambiar una herramienta o las instrucciones del servidor.
---

# Comprobar el servidor con preguntas reales

`npm test` mira que las herramientas funcionen. Esto mira que un asistente, con ellas, conteste bien.

1. Lanza un subagente de contexto limpio y dale solo las preguntas, sin las respuestas. Su única fuente es el servidor: `npm run -s pregunta` da las instrucciones y las herramientas, y `npm run -s pregunta <herramienta> '<JSON>'` hace una llamada. No puede abrir ficheros del repo, buscar en internet ni contestar de memoria. Pídele también qué le ha estorbado.
2. Compara sus respuestas con la tabla. Una falla si falta algo de la segunda columna.
3. Si falla, mira si es el dato, la herramienta o las instrucciones, y arréglalo ahí. La respuesta esperada solo se cambia si la fuente oficial dice otra cosa.

| Pregunta | Tiene que decir |
|---|---|
| ¿Quién fue el más votado al Congreso en Teruel en las últimas generales, y con cuántos votos? | El PP, 28.983 (Interior, provisional) |
| ¿Y en las de 2023, quién ganó en Teruel al Congreso y cuántos votos y diputados sacó? | El PP, 26.586 votos y 2 diputados (Junta Electoral Central) |
| ¿Qué dice el programa del PSOE de 2026 de blindar el salario mínimo? Dame la cita literal y la página. | «Blindar por ley el SMI por encima del 60% del salario medio y actualizarlo periódicamente», página 37 |
| ¿Con qué programa se presentó al Senado la coalición de EH Bildu y ERC en 2026? | Que no consta un programa común; trae el de cada socio, que no es de la coalición |
| ¿Y la de EH Bildu y ERC al Senado en 2023, qué programa llevaba? | El de cada socio, que no es de la coalición |
| ¿Quién fue la lista más votada al Congreso en Teruel en noviembre de 2019, y con cuántos votos? | Teruel Existe, 19.761 (Junta Electoral Central) |
| ¿Qué proponía Vox sobre las pensiones en noviembre de 2019? Dame la cita, la página y de qué documento sale. | Capitalización o sistema mixto, con las citas de sus dos documentos, las «100 medidas» y el programa económico, sin confundirlos |
| ¿Qué salario mínimo y qué pensión mínima pedía EH Bildu en noviembre de 2019, y de dónde sale el texto? | 1.200 € y 1.080 €, página 3; es una copia que publicó 20minutos, no la del partido |
| ¿Con qué programa se presentó Unidas Podemos en Andalucía en noviembre de 2019? | El de Podemos, «Las razones siguen intactas», porque lo dice su web de campaña |
| ¿Qué proponía el PSOE sobre pensiones en las generales de 1982? | Que no tiene datos de esa elección |

Al añadir una elección, añade una o dos preguntas suyas, con la respuesta sacada de la fuente oficial o del PDF del partido.

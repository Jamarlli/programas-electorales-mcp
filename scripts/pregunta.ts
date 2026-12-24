// Llama a una herramienta del servidor como lo haría un asistente, por stdio, e imprime la respuesta.
//
//   npm run -s pregunta                                     las instrucciones y las herramientas
//   npm run -s pregunta que_dice '{"subtema":"alquiler"}'   una llamada
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const [name, argumentos = '{}'] = process.argv.slice(2);
const cliente = new Client({ name: 'pregunta', version: '0' });
await cliente.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL('../src/stdio.ts', import.meta.url))],
  }),
);
if (name) {
  const r = await cliente.callTool({ name, arguments: JSON.parse(argumentos) });
  for (const c of r.content) if (c.type === 'text') console.log(c.text);
  if (r.isError) process.exitCode = 1;
} else {
  console.log(cliente.getInstructions());
  for (const t of (await cliente.listTools()).tools)
    console.log(`\n${t.name}: ${t.description}\n${JSON.stringify(t.inputSchema)}`);
}
await cliente.close();

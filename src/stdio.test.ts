// @vitest-environment node
// El servidor arrancado como lo arranca un asistente: otro proceso, con un cliente MCP al otro lado.
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { expect, it } from 'vitest';

it('answers a real MCP client over stdio', async () => {
  const cliente = new Client({ name: 'prueba', version: '0' });
  await cliente.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL('./stdio.ts', import.meta.url))],
    }),
  );
  try {
    const { tools } = await cliente.listTools();
    expect(tools.length).toBeGreaterThan(0);
    expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true);
    const r = await cliente.callTool({
      name: 'ver_resultados',
      arguments: { circunscripcion: 'Teruel', camara: 'congreso', eleccion: 'generales-2023-07' },
    });
    expect(r.isError).toBeFalsy();
    // Los votos del PP en Teruel, del cuadro oficial de la Junta Electoral Central (BOE-A-2023-18907).
    expect(JSON.stringify(r.content)).toContain('26586');
  } finally {
    await cliente.close();
  }
}, 240_000);

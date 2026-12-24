// Las piezas del servidor que no dependen de los datos. Vienen de reforma-digital
// (github.com/samuelcorsan/reforma-digital, packages/mcp/src/comun.ts, MIT).
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server';

/** Sirve una foto propia (data/) y no consulta nada fuera. */
export const READ_ONLY_LOCAL = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

/** Un fallo que sí se puede contar al asistente. */
export class SourceError extends Error {}

/** Ejecuta una herramienta: el resultado en JSON con la fuente al final, o el error para el asistente. */
export async function run<T>(source: string, produce: () => Promise<T>) {
  try {
    return {
      content: [
        { type: 'text' as const, text: JSON.stringify(await produce(), null, 2) },
        { type: 'text' as const, text: source },
      ],
    };
  } catch (error) {
    // Solo los SourceError llevan su mensaje: otro podría llevar rutas o datos internos.
    const message =
      error instanceof SourceError ? error.message : 'Error interno al consultar la fuente.';
    return { content: [{ type: 'text' as const, text: message }], isError: true };
  }
}

/** Crea un servidor nuevo cada vez: lo piden tanto el manejador HTTP como el arranque por stdio. */
export function fabrica(
  info: { name: string; title: string },
  instructions: string,
  register: (server: McpServer) => void,
) {
  return () => {
    const s = new McpServer({ ...info, version: '0.1.0' }, { instructions });
    register(s);
    return s;
  };
}

export const servidorHttp = (crear: () => McpServer) =>
  createMcpHandler(crear, { responseMode: 'json' });

/** Sin tildes ni mayúsculas, para buscar «Malaga» o «cadiz». */
export const fold = (text: string) =>
  text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

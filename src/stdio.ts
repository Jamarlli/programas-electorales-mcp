#!/usr/bin/env node
// Arranque por stdio, para Claude Code y otros clientes que lanzan el servidor como proceso.
// Por stdout solo va el protocolo: cualquier aviso, por stderr.
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { crearServidor } from './programas.ts';

serveStdio(crearServidor, { onerror: (error) => console.error(error.message) });

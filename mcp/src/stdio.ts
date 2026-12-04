#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { crearClienteBackend } from './backend.js';
import { cargarConfigMcp } from './config.js';
import { crearServidorMcp } from './tools.js';

// En stdio, stdout es el canal del protocolo: los logs van a stderr.
const config = cargarConfigMcp();
const server = crearServidorMcp(crearClienteBackend(config.backendUrl, config.token));
await server.connect(new StdioServerTransport());
console.error(`[mostrador-mcp] stdio listo; backend ${config.backendUrl}`);

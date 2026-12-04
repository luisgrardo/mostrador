import { existsSync } from 'node:fs';

export interface ConfigMcp {
  backendUrl: string;
  token: string;
  /** Token que deben mandar los clientes del transporte HTTP (por omisión, el mismo MOSTRADOR_TOKEN). */
  tokenHttp: string;
  puertoHttp: number;
}

export function cargarConfigMcp(env: NodeJS.ProcessEnv = process.env): ConfigMcp {
  if (env === process.env && existsSync('.env')) process.loadEnvFile('.env');
  const token = env.MOSTRADOR_TOKEN ?? '';
  if (token.length < 16) {
    throw new Error('Falta MOSTRADOR_TOKEN (mínimo 16 caracteres): el MCP lo usa para hablar con el backend.');
  }
  return {
    backendUrl: env.MOSTRADOR_URL ?? 'http://localhost:8080',
    token,
    tokenHttp: env.MCP_HTTP_TOKEN || token,
    puertoHttp: Number(env.MCP_PORT ?? 8787),
  };
}

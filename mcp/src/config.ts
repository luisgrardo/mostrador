import { existsSync } from 'node:fs';

export interface ConfigMcp {
  backendUrl: string;
  token: string;
  /** Token que deben mandar los clientes del transporte HTTP (por omisión, el mismo MOSTRADOR_TOKEN). */
  tokenHttp: string;
  /** Puerto HTTP: MCP_PORT, luego PORT (lo usan plataformas como Fly) y por omisión 8787. */
  puertoHttp: number;
  /** Interfaz donde escucha el transporte HTTP. */
  hostHttp: string;
  /** Peticiones por minuto que acepta el transporte HTTP por token. */
  limitePorMinuto: number;
}

export function cargarConfigMcp(env: NodeJS.ProcessEnv = process.env): ConfigMcp {
  if (env === process.env && existsSync('.env')) process.loadEnvFile('.env');
  const token = env.MOSTRADOR_TOKEN ?? '';
  if (token.length < 16) {
    throw new Error('Falta MOSTRADOR_TOKEN (mínimo 16 caracteres): el MCP lo usa para hablar con el backend.');
  }
  const puerto = Number(env.MCP_PORT || env.PORT || 8787);
  if (!Number.isInteger(puerto) || puerto < 0 || puerto > 65535) throw new Error('MCP_PORT/PORT no es un puerto válido.');
  const limite = Number(env.MCP_LIMITE_POR_MINUTO || 60);
  if (!Number.isInteger(limite) || limite < 1) throw new Error('MCP_LIMITE_POR_MINUTO debe ser un entero mayor que 0.');
  return {
    backendUrl: env.MOSTRADOR_URL ?? 'http://localhost:8080',
    token,
    tokenHttp: env.MCP_HTTP_TOKEN || token,
    puertoHttp: puerto,
    hostHttp: env.MCP_HOST || '0.0.0.0',
    limitePorMinuto: limite,
  };
}

/**
 * Reglas extra para publicar el transporte HTTP. En producción (NODE_ENV=production) el token que
 * mandan los clientes MCP tiene que ser propio: si se filtra, no debe servir para llamar al backend.
 */
export function validarConfigHttp(config: ConfigMcp, env: NodeJS.ProcessEnv = process.env): void {
  if (env.NODE_ENV !== 'production') return;
  const propio = env.MCP_HTTP_TOKEN ?? '';
  if (!propio) {
    throw new Error('En producción falta MCP_HTTP_TOKEN: define un token propio para los clientes MCP (fly secrets set).');
  }
  if (propio.length < 32) throw new Error('MCP_HTTP_TOKEN es demasiado corto: usa al menos 32 caracteres.');
  if (propio === config.token) {
    throw new Error('MCP_HTTP_TOKEN no puede ser igual a MOSTRADOR_TOKEN: genera uno distinto.');
  }
}

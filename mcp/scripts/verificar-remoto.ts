/**
 * Verifica el MCP publicado (por ejemplo en Fly) con un cliente MCP real por Streamable HTTP.
 *
 *   MCP_URL=https://mostrador-mcp.fly.dev/mcp  (por omisión)
 *   MCP_HTTP_TOKEN=...  o  MCP_HTTP_TOKEN_FILE=ruta/al/archivo
 *   NEGOCIO_ESPERADO=Prueba  (por omisión)
 *
 * Comprueba /health, 401 y 405, initialize + tools/list (6 herramientas), que listar_negocios solo
 * muestre el negocio esperado y que cotizar 1 artículo dé su precio. NUNCA llama a confirmar_cobro:
 * eso generaría un QR real. El token no se imprime.
 */
import { readFileSync } from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

const url = new URL(process.env.MCP_URL ?? 'https://mostrador-mcp.fly.dev/mcp');
const archivo = process.env.MCP_HTTP_TOKEN_FILE;
const token = (process.env.MCP_HTTP_TOKEN || (archivo ? readFileSync(archivo, 'utf8') : '')).trim();
const negocioEsperado = process.env.NEGOCIO_ESPERADO ?? 'Prueba';
if (!token) {
  console.error('Falta MCP_HTTP_TOKEN o MCP_HTTP_TOKEN_FILE.');
  process.exit(2);
}

let fallas = 0;
function revisar(ok: boolean, texto: string) {
  console.log(`${ok ? '✔' : '✗'} ${texto}`);
  if (!ok) fallas++;
}

const ESPERADAS = ['listar_negocios', 'cotizar', 'confirmar_cobro', 'consultar_cobro', 'listar_cobros', 'cancelar_cobro', 'resumen_dia'];

console.log(`MCP: ${url.href} (token …${token.slice(-4)})`);

const salud = await fetch(new URL('/health', url));
revisar(salud.ok, `/health → ${salud.status} ${await salud.text()}`);

const ping = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping', params: {} });
const cab = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
const sin = await fetch(url, { method: 'POST', headers: cab, body: ping });
revisar(sin.status === 401, `POST sin token → ${sin.status} (esperado 401)`);
const malo = await fetch(url, { method: 'POST', headers: { ...cab, authorization: 'Bearer token-incorrecto-0000' }, body: ping });
revisar(malo.status === 401, `POST con token incorrecto → ${malo.status} (esperado 401)`);
const get = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
revisar(get.status === 405, `GET /mcp con token → ${get.status} (esperado 405)`);

const cliente = new Client({ name: 'verificar-remoto', version: '1.0.0' });
await cliente.connect(
  new StreamableHTTPClientTransport(url, { requestInit: { headers: { authorization: `Bearer ${token}` } } }),
);
const info = cliente.getServerVersion();
revisar(!!info, `initialize → ${info?.name} ${info?.version}`);

const { tools } = await cliente.listTools();
const nombres = tools.map((t) => t.name).sort();
revisar(
  ESPERADAS.every((n) => nombres.includes(n)) && nombres.length === ESPERADAS.length,
  `tools/list → ${nombres.join(', ')}`,
);

const neg: any = await cliente.callTool({ name: 'listar_negocios', arguments: {} });
const negocios: any[] = neg.structuredContent?.negocios ?? [];
revisar(
  negocios.length === 1 && negocios[0].nombre === negocioEsperado,
  `listar_negocios → ${negocios.map((n) => `${n.nombre} (${n.cobro})`).join(', ') || 'ninguno'} (esperado solo "${negocioEsperado}")`,
);

const negocio = negocios.find((n) => n.nombre === negocioEsperado);
const producto = negocio?.productos?.find((p: any) => p.activo !== false);
if (negocio && producto) {
  const cot: any = await cliente.callTool({
    name: 'cotizar',
    arguments: { negocioId: negocio.id, articulos: [{ productoId: producto.id, cantidad: 1 }] },
  });
  const c = cot.structuredContent;
  revisar(
    !cot.isError && c?.total === producto.precio,
    `cotizar 1 × ${producto.nombre} → $${c?.total} ${c?.moneda ?? ''} (precio en catálogo $${producto.precio}; cotización ${c?.id ?? '—'}, sin confirmar)`,
  );
} else {
  revisar(false, 'cotizar: no hay producto activo en el negocio esperado');
}

if (negocio) {
  // Monto libre (dictado por el operador) y tope del servidor. Solo cotiza: no genera QR.
  const libre: any = await cliente.callTool({
    name: 'cotizar',
    arguments: { negocioId: negocio.id, monto: '0.01', referencia: 'Verificación', detalle: 'Monto libre' },
  });
  revisar(
    !libre.isError && libre.structuredContent?.tipo === 'monto' && libre.structuredContent?.total === '0.01',
    `cotizar monto libre $0.01 → ${libre.isError ? 'error' : `$${libre.structuredContent?.total} (${libre.structuredContent?.tipo})`}`,
  );
  const tope: any = await cliente.callTool({ name: 'cotizar', arguments: { negocioId: negocio.id, monto: '999999.00' } });
  const textoTope = tope.content?.find((x: any) => x.type === 'text')?.text ?? '';
  revisar(tope.isError && textoTope.includes('MONTO_SOBRE_TOPE'), `cotizar sobre el tope → ${textoTope.slice(0, 110)}`);
  const sin: any = await cliente.callTool({ name: 'cotizar', arguments: { negocioId: negocio.id } });
  revisar(sin.isError && JSON.stringify(sin.content).includes('FALTA_MONTO'), 'cotizar sin monto → pide preguntar al operador (FALTA_MONTO)');
}

await cliente.close();
console.log(fallas ? `\n${fallas} verificación(es) fallaron ✗` : '\nTodo bien ✔ (no se llamó a confirmar_cobro)');
process.exit(fallas ? 1 : 0);

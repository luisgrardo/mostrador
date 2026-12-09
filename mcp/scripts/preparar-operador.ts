/**
 * Prepara en el backend (producción) lo que usa el jurado del hackatón por MCP:
 *   - negocio "Prueba" con un solo producto "Boleto de prueba" a $0.01, cobrando a la cuenta principal;
 *   - operador "Operador de prueba" con acceso SOLO a ese negocio.
 *
 * Usa el token de DUEÑO del backend, que debe estar en $env:MOSTRADOR_TOKEN (nunca en el repo).
 * Guarda el token op_ del operador en .secrets/operador-op.txt y genera, si no existe,
 * .secrets/mcp-http-token.txt (token propio de los clientes MCP). Solo imprime los últimos 4 caracteres.
 *
 *   MOSTRADOR_URL=https://mostrador.fly.dev (por omisión)
 *   npx tsx scripts/preparar-operador.ts
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const base = process.env.MOSTRADOR_URL ?? 'https://mostrador.fly.dev';
const dueno = (process.env.MOSTRADOR_TOKEN ?? '').trim();
if (!dueno || dueno.startsWith('op_')) {
  console.error('Exporta el token de DUEÑO del backend en $env:MOSTRADOR_TOKEN (no uno op_ de operador).');
  process.exit(2);
}
const dirSecretos = process.env.SECRETS_DIR
  ? process.env.SECRETS_DIR.replace(/[\\/]?$/, '/')
  : fileURLToPath(new URL('../../.secrets/', import.meta.url));
mkdirSync(dirSecretos, { recursive: true });
const archivoOp = `${dirSecretos}operador-op.txt`;
const archivoHttp = `${dirSecretos}mcp-http-token.txt`;
const NOMBRE_OPERADOR = 'Operador de prueba';
const cola = (t: string) => `…${t.slice(-4)}`;

async function api<T = any>(metodo: string, ruta: string, cuerpo?: unknown): Promise<T> {
  const r = await fetch(new URL(ruta, base), {
    method: metodo,
    headers: { authorization: `Bearer ${dueno}`, ...(cuerpo ? { 'content-type': 'application/json' } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const json: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${metodo} ${ruta} → ${r.status} ${json?.error?.codigo ?? ''} ${json?.error?.mensaje ?? ''}`);
  return json;
}

const yo = await api('GET', '/yo');
if (yo.rol !== 'admin' && yo.principal?.rol !== 'admin') {
  console.error('El token no es de dueño (admin).');
  process.exit(2);
}

// 1. Negocio "Prueba" con un solo boleto de $0.01.
const PRODUCTO = { nombre: 'Boleto de prueba', precio: '0.01' };
const { negocios } = await api<{ negocios: any[] }>('GET', '/negocios');
let prueba = negocios.find((n) => n.nombre === 'Prueba');
if (!prueba) {
  prueba = await api('POST', '/negocios', { nombre: 'Prueba', destino: { modo: 'principal' }, productos: [PRODUCTO] });
  console.log(`✔ negocio creado: Prueba (${prueba.id}), cobro ${prueba.cobro}`);
} else {
  const activos = prueba.productos.filter((p: any) => p.activo);
  const ok = activos.length === 1 && activos[0].nombre === PRODUCTO.nombre && activos[0].precio === PRODUCTO.precio;
  if (!ok) {
    const existente = prueba.productos.find((p: any) => p.nombre === PRODUCTO.nombre);
    // reemplazarProductos desactiva los que no vienen en la lista.
    await api('PUT', `/negocios/${prueba.id}/productos`, { productos: [{ ...(existente ? { id: existente.id } : {}), ...PRODUCTO, activo: true }] });
  }
  if (!prueba.activo) await api('PUT', `/negocios/${prueba.id}`, { activo: true });
  prueba = await api('GET', `/negocios/${prueba.id}`);
  console.log(`✔ negocio existente: Prueba (${prueba.id}), cobro ${prueba.cobro}`);
}
console.log(`  productos activos: ${prueba.productos.filter((p: any) => p.activo).map((p: any) => `${p.nombre} $${p.precio}`).join(', ')}`);

// 2. Operador "Operador de prueba" solo con "Prueba". Si ya hay uno pero no tenemos su token, se reemplaza.
const { operadores } = await api<{ operadores: any[] }>('GET', '/operadores');
const previos = operadores.filter((o) => o.nombre === NOMBRE_OPERADOR && o.activo);
const reutilizable =
  previos.length === 1 &&
  existsSync(archivoOp) &&
  JSON.stringify(previos[0].negocios) === JSON.stringify([prueba.id]);
if (reutilizable) {
  console.log(`✔ operador existente: ${NOMBRE_OPERADOR} (${previos[0].id}), token ${cola(readFileSync(archivoOp, 'utf8').trim())}`);
} else {
  for (const o of previos) {
    await api('DELETE', `/operadores/${o.id}`);
    console.log(`  operador anterior desactivado: ${o.id}`);
  }
  const { operador, token } = await api('POST', '/operadores', { nombre: NOMBRE_OPERADOR, negocios: [prueba.id] });
  writeFileSync(archivoOp, token + '\n', { mode: 0o600 });
  console.log(`✔ operador creado: ${NOMBRE_OPERADOR} (${operador.id}) → negocios [${operador.negocios.join(', ')}], token ${cola(token)}`);
}

// 3. Token propio de los clientes MCP (distinto de cualquier otro).
if (!existsSync(archivoHttp)) {
  writeFileSync(archivoHttp, randomBytes(32).toString('hex') + '\n', { mode: 0o600 });
}
const tHttp = readFileSync(archivoHttp, 'utf8').trim();
const tOp = readFileSync(archivoOp, 'utf8').trim();
if (tHttp === tOp || tHttp === dueno) throw new Error('MCP_HTTP_TOKEN coincide con otro token: borra .secrets/mcp-http-token.txt.');
console.log(`✔ MCP_HTTP_TOKEN listo en .secrets/mcp-http-token.txt (${cola(tHttp)})`);

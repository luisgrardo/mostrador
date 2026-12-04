/**
 * Prueba de punta a punta: levanta el backend en modo mock, conecta un cliente MCP por stdio
 * (como lo haría un agente de IA) y recorre crear -> consultar -> pagado, cancelar, monto inválido y listar.
 *
 *   npm run probar
 *
 * Usa una base temporal y un token aleatorio; no toca tu .env ni tu base.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const raiz = resolve(import.meta.dirname, '..');
const dirBackend = resolve(raiz, '../backend');
const temporal = mkdtempSync(join(tmpdir(), 'mostrador-probar-'));
const token = randomBytes(24).toString('hex');
const puerto = 18000 + Math.floor(Math.random() * 1000);
const backendUrl = `http://127.0.0.1:${puerto}`;

let fallas = 0;
const ok = (m: string) => console.log(`  ✔ ${m}`);
const mal = (m: string) => {
  fallas++;
  console.log(`  ✘ ${m}`);
};
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
const textoDe = (r: any): string => r.content?.find((c: any) => c.type === 'text')?.text ?? '';

async function arrancarBackend(): Promise<ChildProcess> {
  const hijo = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    cwd: dirBackend,
    env: {
      ...process.env,
      PROVIDER: 'mock',
      MOSTRADOR_TOKEN: token,
      PORT: String(puerto),
      HOST: '127.0.0.1',
      DATABASE_PATH: join(temporal, 'mostrador.db'),
      MOCK_PAY_AFTER_SECONDS: '4',
      RECONCILE_INTERVAL_SECONDS: '0',
      LOG_LEVEL: 'warn',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  for (let i = 0; i < 50; i++) {
    try {
      if ((await fetch(`${backendUrl}/health`)).ok) return hijo;
    } catch {
      /* aún no arranca */
    }
    await espera(200);
  }
  hijo.kill();
  throw new Error('El backend no arrancó');
}

async function main() {
  console.log('1) Backend en modo mock');
  const backend = await arrancarBackend();
  ok(`backend listo en ${backendUrl}`);

  console.log('2) Cliente MCP por stdio (como un agente)');
  const transporte = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', 'src/stdio.ts'],
    cwd: raiz,
    env: { ...(process.env as Record<string, string>), MOSTRADOR_URL: backendUrl, MOSTRADOR_TOKEN: token },
    stderr: 'ignore',
  });
  const cliente = new Client({ name: 'probar-mostrador', version: '1.0.0' });
  await cliente.connect(transporte);
  const { tools } = await cliente.listTools();
  const nombres = tools.map((t) => t.name).sort().join(', ');
  nombres === 'cancelar_cobro, consultar_cobro, crear_cobro, listar_cobros' ? ok(`herramientas: ${nombres}`) : mal(`herramientas: ${nombres}`);

  try {
    console.log('3) crear_cobro -> consultar_cobro hasta PAGADO');
    const creado: any = await cliente.callTool({
      name: 'crear_cobro',
      arguments: { monto: '245.50', concepto: 'Mesa 7 - La Fonda', referencia: '7' },
    });
    const cobro = creado.structuredContent;
    cobro?.estado === 'pendiente' && cobro?.monto === '245.50' ? ok(`creado ${cobro.id} por $${cobro.monto}`) : mal(textoDe(creado));
    const img = creado.content?.find((c: any) => c.type === 'image');
    if (img) {
      const ruta = join(temporal, `${cobro.id}.png`);
      writeFileSync(ruta, Buffer.from(img.data, 'base64'));
      ok(`QR como imagen PNG (${ruta})`);
    } else mal('sin imagen del QR');

    let estado = '';
    for (let i = 0; i < 20 && estado !== 'pagado'; i++) {
      await espera(500);
      const r: any = await cliente.callTool({ name: 'consultar_cobro', arguments: { id: cobro.id } });
      estado = r.structuredContent?.estado;
    }
    estado === 'pagado' ? ok('el webhook simulado llegó: PAGADO') : mal(`estado final ${estado}`);

    console.log('4) cancelar_cobro');
    const otro: any = await cliente.callTool({ name: 'crear_cobro', arguments: { monto: 80, concepto: 'Café para llevar' } });
    const can: any = await cliente.callTool({ name: 'cancelar_cobro', arguments: { id: otro.structuredContent.id } });
    can.structuredContent?.estado === 'cancelado' ? ok('cobro cancelado') : mal(textoDe(can));
    const canPagado: any = await cliente.callTool({ name: 'cancelar_cobro', arguments: { id: cobro.id } });
    canPagado.isError ? ok(`no deja cancelar uno pagado: ${textoDe(canPagado)}`) : mal('canceló un cobro pagado');

    console.log('5) Montos inválidos');
    for (const monto of [0, '-10', '12.345']) {
      const r: any = await cliente.callTool({ name: 'crear_cobro', arguments: { monto, concepto: 'X' } });
      r.isError ? ok(`rechaza ${JSON.stringify(monto)}`) : mal(`aceptó ${JSON.stringify(monto)}`);
    }

    console.log('6) listar_cobros');
    const lista: any = await cliente.callTool({ name: 'listar_cobros', arguments: {} });
    console.log(
      textoDe(lista)
        .split('\n\n')[0]!
        .split('\n')
        .map((l) => `     ${l}`)
        .join('\n'),
    );
    lista.structuredContent?.totalPagado === '245.50' ? ok('total pagado $245.50') : mal(`total ${lista.structuredContent?.totalPagado}`);
  } finally {
    await cliente.close();
    backend.kill();
  }

  console.log(fallas ? `\n${fallas} falla(s)` : '\nTodo bien ✔');
  process.exit(fallas ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

/**
 * Prueba de punta a punta: levanta el backend en modo mock, configura una taquilla por REST (como lo
 * hace la app) y recorre con un cliente MCP por stdio (como un agente de IA, con token de operador):
 *
 *   listar_negocios -> cotizar "dos boletos" -> confirmar_cobro -> consultar_cobro hasta PAGADO,
 *   cambio de precio en una sesión nueva, negocio sin cuenta (solo cotiza) y restaurante intacto.
 *
 *   npm run probar
 *
 * Usa una base temporal y tokens aleatorios; no toca tu .env ni tu base.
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
const tokenDueno = randomBytes(24).toString('hex');
const puerto = 18000 + Math.floor(Math.random() * 1000);
const backendUrl = `http://127.0.0.1:${puerto}`;

let fallas = 0;
const ok = (m: string) => console.log(`  ✔ ${m}`);
const mal = (m: string) => {
  fallas++;
  console.log(`  ✘ ${m}`);
};
const revisar = (cond: boolean, bien: string, malMsg = bien) => (cond ? ok(bien) : mal(malMsg));
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
const textoDe = (r: any): string => r.content?.find((c: any) => c.type === 'text')?.text ?? '';

/** Llamada REST como dueño (lo que hace la app de Mostrador). */
async function rest(metodo: string, ruta: string, cuerpo?: unknown) {
  const r = await fetch(`${backendUrl}${ruta}`, {
    method: metodo,
    headers: { Authorization: `Bearer ${tokenDueno}`, ...(cuerpo ? { 'Content-Type': 'application/json' } : {}) },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  return { status: r.status, body: (await r.json()) as any };
}

async function arrancarBackend(): Promise<ChildProcess> {
  const hijo = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
    cwd: dirBackend,
    env: {
      ...process.env,
      PROVIDER: 'mock',
      MOSTRADOR_TOKEN: tokenDueno,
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

/** Cada llamada es una "sesión nueva" de agente: no comparte memoria con la anterior. */
async function sesionAgente(token: string): Promise<Client> {
  const transporte = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', 'src/stdio.ts'],
    cwd: raiz,
    env: { ...(process.env as Record<string, string>), MOSTRADOR_URL: backendUrl, MOSTRADOR_TOKEN: token },
    stderr: 'ignore',
  });
  const cliente = new Client({ name: 'probar-mostrador', version: '1.0.0' });
  await cliente.connect(transporte);
  return cliente;
}

/** Lo que haría el agente con "cobra dos boletos": buscar el negocio y el producto, y cotizar. */
async function cotizarBoletos(agente: Client, cantidad: number) {
  const lista: any = await agente.callTool({ name: 'listar_negocios', arguments: {} });
  const taquilla = lista.structuredContent.negocios.find((n: any) => n.nombre === 'Taquilla Teatro');
  const boleto = taquilla.productos.find((p: any) => /boleto/i.test(p.nombre));
  const cot: any = await agente.callTool({
    name: 'cotizar',
    arguments: { negocioId: taquilla.id, articulos: [{ productoId: boleto.id, cantidad }] },
  });
  return { cot, taquilla, boleto, lista };
}

async function esperarPagado(agente: Client, id: string) {
  let estado = '';
  for (let i = 0; i < 20 && estado !== 'pagado'; i++) {
    await espera(500);
    const r: any = await agente.callTool({ name: 'consultar_cobro', arguments: { id } });
    estado = r.structuredContent?.estado;
  }
  return estado;
}

async function main() {
  console.log('1) Backend en modo mock');
  const backend = await arrancarBackend();
  ok(`backend listo en ${backendUrl}`);
  const sesiones: Client[] = [];

  try {
    console.log('2) El dueño da de alta la taquilla y un operador (REST, como la app)');
    const taq = await rest('POST', '/negocios', {
      nombre: 'Taquilla Teatro',
      destino: { modo: 'principal' },
      productos: [{ nombre: 'Boleto general', precio: '80.00' }],
    });
    revisar(taq.status === 201, `taquilla creada (${taq.body.cobro})`, JSON.stringify(taq.body));
    const gal = await rest('POST', '/negocios', {
      nombre: 'Galería',
      destino: { modo: 'ninguno' },
      productos: [{ nombre: 'Entrada', precio: '50.00' }],
    });
    revisar(gal.body.cobro === 'solo_cotizacion', 'galería sin cuenta de cobro: solo cotiza');
    const op = await rest('POST', '/operadores', { nombre: 'Ana', negocios: [taq.body.id, gal.body.id] });
    revisar(op.status === 201 && op.body.token.startsWith('op_'), 'operador con token propio');
    const tokenOp: string = op.body.token;

    console.log('3) Sesión de agente: "cobra dos boletos"');
    const a1 = await sesionAgente(tokenOp);
    sesiones.push(a1);
    const { tools } = await a1.listTools();
    const nombres = tools.map((t) => t.name).sort().join(', ');
    revisar(
      nombres === 'cancelar_cobro, confirmar_cobro, consultar_cobro, cotizar, listar_cobros, listar_negocios',
      `herramientas: ${nombres}`,
    );
    const { cot } = await cotizarBoletos(a1, 2);
    revisar(cot.structuredContent?.total === '160.00', 'cotización: 2 × $80 = $160', textoDe(cot));

    const conf: any = await a1.callTool({ name: 'confirmar_cobro', arguments: { cotizacionId: cot.structuredContent.id } });
    const cobro160 = conf.structuredContent;
    revisar(cobro160?.estado === 'pendiente' && cobro160?.monto === '160.00', `QR generado: ${cobro160?.id} por $160`, textoDe(conf));
    const img = conf.content?.find((c: any) => c.type === 'image');
    if (img) {
      const ruta = join(temporal, `${cobro160.id}.png`);
      writeFileSync(ruta, Buffer.from(img.data, 'base64'));
      ok(`QR como imagen PNG (${ruta})`);
    } else mal('sin imagen del QR');

    const otraVez: any = await a1.callTool({ name: 'confirmar_cobro', arguments: { cotizacionId: cot.structuredContent.id } });
    revisar(
      otraVez.structuredContent?.id === cobro160.id && otraVez.structuredContent?.repetido === true,
      'confirmar otra vez devuelve el mismo cobro (no hay segundo QR)',
    );
    revisar((await esperarPagado(a1, cobro160.id)) === 'pagado', 'el webhook simulado llegó: PAGADO');

    console.log('4) El dueño sube el boleto a $100; sesión nueva del agente');
    const prod = await rest('PUT', `/negocios/${taq.body.id}/productos`, {
      productos: [{ id: taq.body.productos[0].id, nombre: 'Boleto general', precio: '100.00' }],
    });
    revisar(prod.body.productos?.[0]?.precio === '100.00', 'precio actualizado a $100');
    const a2 = await sesionAgente(tokenOp);
    sesiones.push(a2);
    const { cot: cot2 } = await cotizarBoletos(a2, 2);
    revisar(cot2.structuredContent?.total === '200.00', 'cotización nueva: 2 × $100 = $200', textoDe(cot2));
    const conf2: any = await a2.callTool({ name: 'confirmar_cobro', arguments: { cotizacionId: cot2.structuredContent.id } });
    revisar(conf2.structuredContent?.monto === '200.00', `cobro nuevo por $200 (${conf2.structuredContent?.id})`);
    const viejo: any = await a2.callTool({ name: 'consultar_cobro', arguments: { id: cobro160.id } });
    revisar(viejo.structuredContent?.monto === '160.00', 'el QR anterior sigue siendo de $160');
    const can: any = await a2.callTool({ name: 'cancelar_cobro', arguments: { id: conf2.structuredContent.id } });
    revisar(can.structuredContent?.estado === 'cancelado', 'el cobro de $200 se cancela');

    console.log('5) Negocio sin cuenta de cobro');
    const lista: any = await a2.callTool({ name: 'listar_negocios', arguments: {} });
    const galeria = lista.structuredContent.negocios.find((n: any) => n.nombre === 'Galería');
    const cotG: any = await a2.callTool({
      name: 'cotizar',
      arguments: { negocioId: galeria.id, articulos: [{ productoId: galeria.productos[0].id, cantidad: 3 }] },
    });
    revisar(cotG.structuredContent?.total === '150.00' && textoDe(cotG).includes('SOLO COTIZACIÓN'), 'galería: cotiza $150 como solo cotización');
    const confG: any = await a2.callTool({ name: 'confirmar_cobro', arguments: { cotizacionId: cotG.structuredContent.id } });
    revisar(!!confG.isError && textoDe(confG).includes('NEGOCIO_SOLO_COTIZACION'), 'galería: no genera QR');

    console.log('6) El restaurante sigue igual y el operador no lo ve');
    const mesa = await rest('POST', '/charges', { monto: '102.00', concepto: 'Mesa 6 - La Fonda', referencia: '6' });
    revisar(mesa.status === 201 && mesa.body.estado === 'pendiente', 'mesa 6: cobro directo de $102 como antes');
    const ajeno: any = await a2.callTool({ name: 'consultar_cobro', arguments: { id: mesa.body.id } });
    revisar(!!ajeno.isError, 'el operador de la taquilla no ve el cobro de la mesa 6');
    const cobros: any = await a2.callTool({ name: 'listar_cobros', arguments: {} });
    revisar(
      cobros.structuredContent?.cobros.every((c: any) => c.id !== mesa.body.id) && cobros.structuredContent?.totalPagado === '160.00',
      'listar_cobros del operador: solo taquilla, pagado $160',
    );
  } finally {
    for (const s of sesiones) await s.close().catch(() => {});
    backend.kill();
  }

  console.log(fallas ? `\n${fallas} falla(s)` : '\nTodo bien ✔');
  process.exit(fallas ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

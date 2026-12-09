import { describe, expect, it } from 'vitest';
import { ErrorMostrador } from '../src/errors.js';
import type { CrearQrEntrada } from '../src/pey/types.js';
import { auth, crearEntorno } from './helpers.js';

/** Entorno con espía sobre crearQr del mock: cuántas veces se llamó a "pey" y con qué. */
function entorno() {
  const e = crearEntorno();
  const llamadas: CrearQrEntrada[] = [];
  const original = e.mock.crearQr.bind(e.mock);
  e.mock.crearQr = async (x) => {
    llamadas.push(x);
    return original(x);
  };
  const pedir = async (method: string, url: string, payload?: unknown, headers: Record<string, string> = auth) => {
    const r = await e.app.inject({ method: method as any, url, headers, ...(payload !== undefined ? { payload: payload as any } : {}) });
    return { status: r.statusCode, body: r.json() };
  };
  return { ...e, llamadas, pedir };
}

async function crearTaquilla(t: ReturnType<typeof entorno>, destino: unknown = { modo: 'principal' }) {
  const r = await t.pedir('POST', '/negocios', {
    nombre: 'Taquilla Teatro',
    destino,
    productos: [{ nombre: 'Boleto general', precio: '80.00' }],
  });
  expect(r.status).toBe(201);
  return { negocio: r.body, boleto: r.body.productos[0].id as string };
}

describe('negocios configurables: taquilla', () => {
  it('cotiza 2 boletos a $80 = $160 sin llamar a pey', async () => {
    const t = entorno();
    const { negocio, boleto } = await crearTaquilla(t);
    expect(negocio.cobro).toBe('simulado'); // backend en mock
    const c = await t.pedir('POST', '/cotizaciones', { negocioId: negocio.id, articulos: [{ productoId: boleto, cantidad: 2 }] });
    expect(c.status).toBe(201);
    expect(c.body.total).toBe('160.00');
    expect(c.body.lineas).toEqual([
      { productoId: boleto, nombre: 'Boleto general', cantidad: 2, precioUnitario: '80.00', subtotal: '160.00' },
    ]);
    expect(c.body.concepto).toBe('Taquilla Teatro: 2 Boleto general');
    expect(t.llamadas).toHaveLength(0);
  });

  it('confirmar genera el QR una sola vez; repetir devuelve el mismo cobro', async () => {
    const t = entorno();
    const { negocio, boleto } = await crearTaquilla(t);
    const c = await t.pedir('POST', '/cotizaciones', { negocioId: negocio.id, articulos: [{ productoId: boleto, cantidad: 2 }] });
    const r1 = await t.pedir('POST', `/cotizaciones/${c.body.id}/confirmar`);
    expect(r1.status).toBe(201);
    expect(r1.body.repetido).toBe(false);
    expect(r1.body.cobro).toMatchObject({ monto: '160.00', estado: 'pendiente', negocioId: negocio.id, cotizacionId: c.body.id });
    const r2 = await t.pedir('POST', `/cotizaciones/${c.body.id}/confirmar`);
    expect(r2.status).toBe(200);
    expect(r2.body.repetido).toBe(true);
    expect(r2.body.cobro.id).toBe(r1.body.cobro.id);
    expect(t.llamadas).toHaveLength(1);
    expect(t.llamadas[0]!.bankAccountId).toBeUndefined(); // cuenta principal
  });

  it('cambiar el precio afecta cobros nuevos, no el QR ni la cotización previos', async () => {
    const t = entorno();
    const { negocio, boleto } = await crearTaquilla(t);
    const art = { negocioId: negocio.id, articulos: [{ productoId: boleto, cantidad: 2 }] };
    const c1 = await t.pedir('POST', '/cotizaciones', art);
    const viejo = (await t.pedir('POST', `/cotizaciones/${c1.body.id}/confirmar`)).body.cobro;
    const cPendiente = await t.pedir('POST', '/cotizaciones', art); // cotizada a $80, sin confirmar

    const r = await t.pedir('PUT', `/negocios/${negocio.id}/productos`, {
      productos: [{ id: boleto, nombre: 'Boleto general', precio: '100.00' }],
    });
    expect(r.body.productos[0].precio).toBe('100.00');

    const c2 = await t.pedir('POST', '/cotizaciones', art);
    expect(c2.body.total).toBe('200.00');
    const nuevo = (await t.pedir('POST', `/cotizaciones/${c2.body.id}/confirmar`)).body.cobro;
    expect(nuevo.monto).toBe('200.00');
    expect((await t.obtener(viejo.id)).monto).toBe('160.00');
    // Lo que el operador confirmó fue $160: se respeta aunque el precio haya cambiado después.
    expect((await t.pedir('POST', `/cotizaciones/${cPendiente.body.id}/confirmar`)).body.cobro.monto).toBe('160.00');
  });

  it('el pago llega por el mismo webhook que el restaurante', async () => {
    const t = entorno();
    const { negocio, boleto } = await crearTaquilla(t);
    const c = await t.pedir('POST', '/cotizaciones', { negocioId: negocio.id, articulos: [{ productoId: boleto, cantidad: 2 }] });
    const cobro = (await t.pedir('POST', `/cotizaciones/${c.body.id}/confirmar`)).body.cobro;
    await t.mock.simularPago(cobro.idPey);
    expect((await t.obtener(cobro.id)).estado).toBe('pagado');
  });

  it('sin destino: cotiza pero no genera QR', async () => {
    const t = entorno();
    const { negocio, boleto } = await crearTaquilla(t, { modo: 'ninguno' });
    expect(negocio.cobro).toBe('solo_cotizacion');
    const c = await t.pedir('POST', '/cotizaciones', { negocioId: negocio.id, articulos: [{ productoId: boleto, cantidad: 1 }] });
    expect(c.body.cobro).toBe('solo_cotizacion');
    const r = await t.pedir('POST', `/cotizaciones/${c.body.id}/confirmar`);
    expect(r.status).toBe(409);
    expect(r.body.error.codigo).toBe('NEGOCIO_SOLO_COTIZACION');
    expect(t.llamadas).toHaveLength(0);
  });

  it('destino "cuenta": se verifica en pey y se usa ese bankAccountId', async () => {
    const t = entorno();
    const malo = await t.pedir('POST', '/negocios', { nombre: 'X', destino: { modo: 'cuenta', bankAccountId: 'NOEXISTE1' } });
    expect(malo.status).toBe(422);
    expect(malo.body.error.codigo).toBe('CUENTA_BANCARIA_NO_ENCONTRADA');

    const { negocio, boleto } = await crearTaquilla(t, { modo: 'cuenta', bankAccountId: '01CUENTATAQUILLA' });
    expect(negocio.destino).toMatchObject({ modo: 'cuenta', bankAccountId: '01CUENTATAQUILLA' });
    const c = await t.pedir('POST', '/cotizaciones', { negocioId: negocio.id, articulos: [{ productoId: boleto, cantidad: 1 }] });
    await t.pedir('POST', `/cotizaciones/${c.body.id}/confirmar`);
    expect(t.llamadas[0]!.bankAccountId).toBe('01CUENTATAQUILLA');
  });

  it('valida productos, cantidades y vigencia de la cotización', async () => {
    const t = entorno();
    const { negocio, boleto } = await crearTaquilla(t);
    const otro = await t.pedir('POST', '/cotizaciones', { negocioId: negocio.id, articulos: [{ productoId: 'prd_x', cantidad: 1 }] });
    expect(otro.status).toBe(404);
    expect(otro.body.error.mensaje).toMatch(/Boleto general/);
    const cero = await t.pedir('POST', '/cotizaciones', { negocioId: negocio.id, articulos: [{ productoId: boleto, cantidad: 0 }] });
    expect(cero.body.error.codigo).toBe('CANTIDAD_INVALIDA');

    const c = await t.pedir('POST', '/cotizaciones', { negocioId: negocio.id, articulos: [{ productoId: boleto, cantidad: 1 }] });
    t.reloj.t += 601_000;
    const r = await t.pedir('POST', `/cotizaciones/${c.body.id}/confirmar`);
    expect(r.body.error.codigo).toBe('COTIZACION_VENCIDA');
  });

  it('error definitivo de pey: la cotización se puede confirmar de nuevo', async () => {
    const t = entorno();
    const { negocio, boleto } = await crearTaquilla(t);
    const original = t.mock.crearQr;
    t.mock.crearQr = async () => {
      throw new ErrorMostrador(422, 'CODI_NO_HABILITADO', 'sin CoDi');
    };
    const c = await t.pedir('POST', '/cotizaciones', { negocioId: negocio.id, articulos: [{ productoId: boleto, cantidad: 1 }] });
    const r1 = await t.pedir('POST', `/cotizaciones/${c.body.id}/confirmar`);
    expect(r1.status).toBe(422);
    t.mock.crearQr = original;
    const r2 = await t.pedir('POST', `/cotizaciones/${c.body.id}/confirmar`);
    expect(r2.status).toBe(201);
    expect(r2.body.cobro.estado).toBe('pendiente');
  });

  it('timeout: el cobro queda incierto y repetir la confirmación no genera otro QR', async () => {
    const t = entorno();
    const { negocio, boleto } = await crearTaquilla(t);
    let intentos = 0;
    t.mock.crearQr = async () => {
      intentos++;
      throw new ErrorMostrador(502, 'PEY_INALCANZABLE', 'sin respuesta', undefined, true);
    };
    const c = await t.pedir('POST', '/cotizaciones', { negocioId: negocio.id, articulos: [{ productoId: boleto, cantidad: 1 }] });
    const r1 = await t.pedir('POST', `/cotizaciones/${c.body.id}/confirmar`);
    expect(r1.status).toBe(202);
    expect(r1.body.cobro.estado).toBe('incierto');
    const r2 = await t.pedir('POST', `/cotizaciones/${c.body.id}/confirmar`);
    expect(r2.body).toMatchObject({ repetido: true, cobro: { id: r1.body.cobro.id, estado: 'incierto' } });
    expect(intentos).toBe(1);
  });
});

describe('operadores: quién puede cobrar', () => {
  async function preparar() {
    const t = entorno();
    const { negocio, boleto } = await crearTaquilla(t);
    const otro = (await t.pedir('POST', '/negocios', { nombre: 'Estacionamiento', destino: { modo: 'principal' } })).body;
    const restaurante = await t.crearCobro(); // cobro directo del dueño, sin negocio
    const op = await t.pedir('POST', '/operadores', { nombre: 'Ana (taquilla)', negocios: [negocio.id] });
    expect(op.status).toBe(201);
    expect(op.body.token).toMatch(/^op_/);
    const h = { authorization: `Bearer ${op.body.token}` };
    return { t, negocio, boleto, otro, restaurante: restaurante.body, op: op.body, h };
  }

  it('el operador ve y cobra solo en sus negocios', async () => {
    const { t, negocio, boleto, otro, h } = await preparar();
    expect((await t.pedir('GET', '/yo', undefined, h)).body).toMatchObject({ rol: 'operador', negocios: [negocio.id] });
    const lista = await t.pedir('GET', '/negocios', undefined, h);
    expect(lista.body.negocios.map((n: any) => n.id)).toEqual([negocio.id]);
    expect(lista.body.negocios[0].destino.bankAccountId).toBeUndefined();

    const c = await t.pedir('POST', '/cotizaciones', { negocioId: negocio.id, articulos: [{ productoId: boleto, cantidad: 2 }] }, h);
    const r = await t.pedir('POST', `/cotizaciones/${c.body.id}/confirmar`, undefined, h);
    expect(r.status).toBe(201);
    expect((await t.pedir('GET', `/charges/${r.body.cobro.id}`, undefined, h)).status).toBe(200);

    const ajeno = await t.pedir('POST', '/cotizaciones', { negocioId: otro.id, articulos: [{ productoId: boleto, cantidad: 1 }] }, h);
    expect(ajeno.status).toBe(404);
  });

  it('el operador no usa POST /charges, no cambia precios ni ve cobros ajenos', async () => {
    const { t, negocio, restaurante, h } = await preparar();
    expect((await t.pedir('POST', '/charges', { monto: '10.00', concepto: 'x' }, h)).status).toBe(403);
    expect((await t.pedir('PUT', `/negocios/${negocio.id}/productos`, { productos: [] }, h)).status).toBe(403);
    expect((await t.pedir('GET', '/operadores', undefined, h)).status).toBe(403);
    expect((await t.pedir('GET', `/charges/${restaurante.id}`, undefined, h)).status).toBe(404);
    expect((await t.pedir('POST', `/charges/${restaurante.id}/cancel`, undefined, h)).status).toBe(404);
    const lista = await t.pedir('GET', '/charges', undefined, h);
    expect(lista.body.cobros).toEqual([]);
  });

  it('un operador desactivado ya no entra', async () => {
    const { t, op, h } = await preparar();
    await t.pedir('DELETE', `/operadores/${op.operador.id}`);
    expect((await t.pedir('GET', '/negocios', undefined, h)).status).toBe(401);
  });
});

describe('giro del negocio', () => {
  it('por omisión es general; se elige al crear y al editar; valores fuera de la lista se rechazan', async () => {
    const t = entorno();
    const general = await t.pedir('POST', '/negocios', { nombre: 'Sin giro' });
    expect(general.body.giro).toBe('general');
    const r = await t.pedir('POST', '/negocios', { nombre: 'Dulce Temporada', giro: 'reposteria', destino: { modo: 'principal' } });
    expect(r.status).toBe(201);
    expect(r.body.giro).toBe('reposteria');
    const editado = await t.pedir('PUT', `/negocios/${r.body.id}`, { giro: 'tienda' });
    expect(editado.body.giro).toBe('tienda');
    expect((await t.pedir('PUT', `/negocios/${r.body.id}`, { giro: 'casino' })).status).toBe(400);
    // El operador también lo ve (la app usa el giro para sus palabras).
    const op = (await t.pedir('POST', '/operadores', { nombre: 'Caja', negocios: [r.body.id] })).body;
    const lista = await t.pedir('GET', '/negocios', undefined, { authorization: `Bearer ${op.token}` });
    expect(lista.body.negocios[0].giro).toBe('tienda');
  });
});

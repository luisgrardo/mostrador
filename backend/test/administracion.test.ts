import { describe, expect, it } from 'vitest';
import { auth, crearEntorno } from './helpers.js';

function entorno() {
  const e = crearEntorno({ config: { PROTEGIDOS: 'neg_demo, opr_demo' } });
  const pedir = async (method: string, url: string, payload?: unknown, headers: Record<string, string> = auth) => {
    const r = await e.app.inject({ method: method as any, url, headers, ...(payload !== undefined ? { payload: payload as any } : {}) });
    return { status: r.statusCode, body: r.json() };
  };
  const negocio = async (nombre: string) =>
    (await pedir('POST', '/negocios', { nombre, destino: { modo: 'principal' }, productos: [{ nombre: 'Boleto', precio: '0.01' }] }))
      .body;
  return { ...e, pedir, negocio };
}

describe('editar operadores', () => {
  it('cambia negocios y nombre sin cambiar el token; el operador ve lo nuevo al momento', async () => {
    const t = entorno();
    const a = await t.negocio('Taquilla');
    const b = await t.negocio('Pizza');
    const op = (await t.pedir('POST', '/operadores', { nombre: 'Agente Claude', negocios: [b.id] })).body;
    const h = { authorization: `Bearer ${op.token}` };
    expect((await t.pedir('GET', '/negocios', undefined, h)).body.negocios.map((n: any) => n.nombre)).toEqual(['Pizza']);

    const r = await t.pedir('PATCH', `/operadores/${op.operador.id}`, { nombre: 'Agente', negocios: [a.id, b.id] });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ nombre: 'Agente', negocios: [a.id, b.id], activo: true });
    expect((await t.pedir('GET', '/negocios', undefined, h)).body.negocios.map((n: any) => n.nombre)).toEqual(['Taquilla', 'Pizza']);
    expect((await t.pedir('GET', '/yo', undefined, h)).body.nombre).toBe('Agente');
  });

  it('solo el dueño edita; negocio inexistente o cuerpo vacío se rechazan', async () => {
    const t = entorno();
    const a = await t.negocio('Taquilla');
    const op = (await t.pedir('POST', '/operadores', { nombre: 'Caja', negocios: [a.id] })).body;
    const h = { authorization: `Bearer ${op.token}` };
    expect((await t.pedir('PATCH', `/operadores/${op.operador.id}`, { negocios: [] }, h)).status).toBe(403);
    expect((await t.pedir('PATCH', `/operadores/${op.operador.id}`, { negocios: ['neg_no'] })).status).toBe(404);
    expect((await t.pedir('PATCH', `/operadores/${op.operador.id}`, {})).status).toBe(400);
    expect((await t.pedir('PATCH', '/operadores/opr_no', { nombre: 'X' })).status).toBe(404);
  });
});

describe('eliminar operadores', () => {
  it('revoca el token, lo quita de la lista y conserva su historial', async () => {
    const t = entorno();
    const a = await t.negocio('Taquilla');
    const op = (await t.pedir('POST', '/operadores', { nombre: 'Caja', negocios: [a.id] })).body;
    const h = { authorization: `Bearer ${op.token}` };
    const cot = await t.pedir('POST', '/cotizaciones', { negocioId: a.id, articulos: [{ productoId: a.productos[0].id, cantidad: 1 }] }, h);
    const cobro = (await t.pedir('POST', `/cotizaciones/${cot.body.id}/confirmar`, {}, h)).body.cobro;

    expect((await t.pedir('DELETE', `/operadores/${op.operador.id}`)).body).toEqual({ eliminado: true, id: op.operador.id });
    expect((await t.pedir('GET', '/negocios', undefined, h)).status).toBe(401);
    expect((await t.pedir('GET', '/operadores')).body.operadores).toEqual([]);
    expect((await t.pedir('GET', `/charges/${cobro.id}`)).status).toBe(200);
    expect((await t.pedir('DELETE', `/operadores/${op.operador.id}`)).status).toBe(404);
  });

  it('un operador protegido se edita pero no se elimina', async () => {
    const t = entorno();
    const op = (await t.pedir('POST', '/operadores', { nombre: 'Agente Claude', negocios: [] })).body;
    t.db.prepare("UPDATE operadores SET id = 'opr_demo' WHERE id = ?").run(op.operador.id);
    const r = await t.pedir('DELETE', '/operadores/opr_demo');
    expect(r.status).toBe(409);
    expect(r.body.error.codigo ?? r.body.codigo ?? JSON.stringify(r.body)).toContain('PROTEGIDO');
    expect((await t.pedir('PATCH', '/operadores/opr_demo', { nombre: 'Agente' })).status).toBe(200);
    expect((await t.pedir('GET', '/operadores')).body.operadores[0]).toMatchObject({ id: 'opr_demo', protegido: true });
  });
});

describe('eliminar negocios', () => {
  it('desaparece de la app, del operador y de cotizar; los cobros pasados se conservan', async () => {
    const t = entorno();
    const a = await t.negocio('Tortas');
    const b = await t.negocio('Pizza');
    const op = (await t.pedir('POST', '/operadores', { nombre: 'Caja', negocios: [a.id, b.id] })).body;
    const h = { authorization: `Bearer ${op.token}` };
    const cot = await t.pedir('POST', '/cotizaciones', { negocioId: a.id, articulos: [{ productoId: a.productos[0].id, cantidad: 1 }] }, h);
    const cobro = (await t.pedir('POST', `/cotizaciones/${cot.body.id}/confirmar`, {}, h)).body.cobro;
    const cot2 = await t.pedir('POST', '/cotizaciones', { negocioId: a.id, articulos: [{ productoId: a.productos[0].id, cantidad: 2 }] }, h);

    expect((await t.pedir('DELETE', `/negocios/${a.id}`)).body).toEqual({ eliminado: true, id: a.id });
    expect((await t.pedir('GET', '/negocios')).body.negocios.map((n: any) => n.nombre)).toEqual(['Pizza']);
    expect((await t.pedir('GET', '/negocios', undefined, h)).body.negocios.map((n: any) => n.nombre)).toEqual(['Pizza']);
    expect((await t.pedir('GET', '/operadores')).body.operadores[0].negocios).toEqual([b.id]);
    expect((await t.pedir('GET', `/negocios/${a.id}`)).status).toBe(404);
    expect((await t.pedir('POST', '/cotizaciones', { negocioId: a.id, monto: '0.01' }, h)).status).toBe(404);
    expect((await t.pedir('POST', `/cotizaciones/${cot2.body.id}/confirmar`, {}, h)).status).toBe(404);
    expect((await t.pedir('PUT', `/negocios/${a.id}`, { nombre: 'X' })).status).toBe(404);
    expect((await t.pedir('POST', '/operadores', { nombre: 'Otro', negocios: [a.id] })).status).toBe(404);
    expect((await t.pedir('GET', `/charges/${cobro.id}`)).status).toBe(200);
    expect((await t.pedir('DELETE', `/negocios/${a.id}`)).status).toBe(404);
  });

  it('solo el dueño elimina; un negocio protegido no se elimina ni se desactiva', async () => {
    const t = entorno();
    const a = await t.negocio('Taquilla');
    const op = (await t.pedir('POST', '/operadores', { nombre: 'Caja', negocios: [a.id] })).body;
    expect((await t.pedir('DELETE', `/negocios/${a.id}`, undefined, { authorization: `Bearer ${op.token}` })).status).toBe(403);

    const p = (await t.pedir('POST', '/negocios', { nombre: 'Prueba', destino: { modo: 'principal' } })).body;
    t.db.prepare("UPDATE negocios SET id = 'neg_demo' WHERE id = ?").run(p.id);
    expect((await t.pedir('DELETE', '/negocios/neg_demo')).status).toBe(409);
    expect((await t.pedir('PUT', '/negocios/neg_demo', { activo: false })).status).toBe(409);
    const r = await t.pedir('PUT', '/negocios/neg_demo', { nombre: 'Prueba demo' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ nombre: 'Prueba demo', protegido: true, activo: true });
  });
});

describe('regenerar token', () => {
  it('da un token nuevo al mismo operador; el anterior deja de servir y conserva negocios y protección', async () => {
    const t = entorno();
    const a = await t.negocio('Taquilla');
    const op = (await t.pedir('POST', '/operadores', { nombre: 'Agente Claude', negocios: [] })).body;
    t.db.prepare("UPDATE operadores SET id = 'opr_demo' WHERE id = ?").run(op.operador.id);
    await t.pedir('PATCH', '/operadores/opr_demo', { negocios: [a.id] });

    const r = await t.pedir('POST', '/operadores/opr_demo/token');
    expect(r.status).toBe(200);
    expect(r.body.token).toMatch(/^op_[0-9a-f]{48}$/);
    expect(r.body.token).not.toBe(op.token);
    expect(r.body.operador).toMatchObject({ id: 'opr_demo', negocios: [a.id], protegido: true });
    expect((await t.pedir('GET', '/negocios', undefined, { authorization: `Bearer ${op.token}` })).status).toBe(401);
    const nuevo = await t.pedir('GET', '/negocios', undefined, { authorization: `Bearer ${r.body.token}` });
    expect(nuevo.body.negocios.map((n: any) => n.nombre)).toEqual(['Taquilla']);
  });

  it('solo el dueño; operador inexistente da 404', async () => {
    const t = entorno();
    const op = (await t.pedir('POST', '/operadores', { nombre: 'Caja', negocios: [] })).body;
    expect((await t.pedir('POST', `/operadores/${op.operador.id}/token`, undefined, { authorization: `Bearer ${op.token}` })).status).toBe(403);
    expect((await t.pedir('POST', '/operadores/opr_no/token')).status).toBe(404);
  });
});

import { describe, expect, it } from 'vitest';
import { LectorPrueba, aBorrador, paginasPdf, type LectorMenu } from '../src/menu-ia.js';
import { auth, crearEntorno } from './helpers.js';

const FOTO = { imagen: 'A'.repeat(200), tipo: 'image/jpeg' };

/** PDF mínimo con n páginas (suficiente para contar /Type /Page). */
function pdf(n: number) {
  const paginas = Array.from({ length: n }, (_, i) => `${i + 3} 0 obj << /Type /Page /Parent 2 0 R >> endobj`).join('\n');
  const texto = `%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Count ${n} >> endobj\n${paginas}\n%%EOF`;
  return Buffer.from(texto.padEnd(200, ' '), 'latin1').toString('base64');
}

function entorno(lectorMenu: LectorMenu | null = new LectorPrueba()) {
  const e = crearEntorno({ lectorMenu });
  const pedir = async (method: string, url: string, payload?: unknown, headers: Record<string, string> = auth) => {
    const r = await e.app.inject({ method: method as any, url, headers, ...(payload !== undefined ? { payload: payload as any } : {}) });
    return { status: r.statusCode, body: r.json() };
  };
  return { ...e, pedir };
}

async function operadorDe(t: ReturnType<typeof entorno>, negocioId: string) {
  const op = await t.pedir('POST', '/operadores', { nombre: 'Caja', negocios: [negocioId] });
  return { authorization: `Bearer ${op.body.token}` };
}

describe('catálogo con categorías', () => {
  it('guarda categorías; los productos sin categoría siguen disponibles', async () => {
    const t = entorno();
    const n = (await t.pedir('POST', '/negocios', { nombre: 'Fonda', productos: [{ nombre: 'Refresco', precio: '0.50' }] })).body;
    expect(n.productos[0]).toMatchObject({ nombre: 'Refresco', categoria: null });

    const r = await t.pedir('PUT', `/negocios/${n.id}/productos`, {
      productos: [
        { id: n.productos[0].id, nombre: 'Refresco', precio: '0.50' },
        { nombre: 'Taco de pastor', precio: '0.01', categoria: 'Tacos' },
        { nombre: 'Agua de horchata', precio: '0.02', categoria: ' Bebidas ' },
      ],
    });
    expect(r.status).toBe(200);
    expect(r.body.productos.map((p: any) => [p.nombre, p.categoria])).toEqual([
      ['Refresco', null],
      ['Taco de pastor', 'Tacos'],
      ['Agua de horchata', 'Bebidas'],
    ]);
  });

  it('un operador autorizado ve y cotiza un producto recién guardado', async () => {
    const t = entorno();
    const n = (await t.pedir('POST', '/negocios', { nombre: 'Repostería', destino: { modo: 'principal' } })).body;
    const h = await operadorDe(t, n.id);
    await t.pedir('PUT', `/negocios/${n.id}/productos`, { productos: [{ nombre: 'Pay de queso', precio: '0.01', categoria: 'Pays' }] });

    const lista = await t.pedir('GET', '/negocios', undefined, h);
    const prod = lista.body.negocios[0].productos[0];
    expect(prod).toMatchObject({ nombre: 'Pay de queso', precio: '0.01', categoria: 'Pays' });
    const c = await t.pedir('POST', '/cotizaciones', { negocioId: n.id, articulos: [{ productoId: prod.id, cantidad: 3 }] }, h);
    expect(c.status).toBe(201);
    expect(c.body.total).toBe('0.03');
  });

  it('solo el dueño configura el catálogo', async () => {
    const t = entorno();
    const n = (await t.pedir('POST', '/negocios', { nombre: 'Fonda' })).body;
    const h = await operadorDe(t, n.id);
    const r = await t.pedir('PUT', `/negocios/${n.id}/productos`, { productos: [{ nombre: 'Taco', precio: '0.01' }] }, h);
    expect(r.status).toBe(403);
  });
});

describe('POST /catalogo/leer-foto', () => {
  it('devuelve un borrador y no modifica ningún catálogo', async () => {
    const t = entorno();
    const n = (await t.pedir('POST', '/negocios', { nombre: 'Fonda', productos: [{ nombre: 'Refresco', precio: '0.50' }] })).body;
    const r = await t.pedir('POST', '/catalogo/leer-foto', FOTO);
    expect(r.status).toBe(200);
    expect(r.body.lector).toBe('prueba');
    expect(r.body.borrador.categorias).toEqual([
      { nombre: 'Tacos', sugerida: false },
      { nombre: 'Bebidas', sugerida: true },
    ]);
    expect(r.body.borrador.productos).toContainEqual({ nombre: 'Gringa', precio: null, revisarPrecio: true, categoria: 'Tacos' });
    const despues = (await t.pedir('GET', `/negocios/${n.id}`)).body;
    expect(despues.productos.map((p: any) => p.nombre)).toEqual(['Refresco']);
  });

  it('un operador no puede leer fotos', async () => {
    const t = entorno();
    const n = (await t.pedir('POST', '/negocios', { nombre: 'Fonda' })).body;
    const r = await t.pedir('POST', '/catalogo/leer-foto', FOTO, await operadorDe(t, n.id));
    expect(r.status).toBe(403);
  });

  it('sin token: 401', async () => {
    const t = entorno();
    const r = await t.pedir('POST', '/catalogo/leer-foto', FOTO, {});
    expect(r.status).toBe(401);
  });

  it('sin lector configurado: 503 IA_NO_DISPONIBLE', async () => {
    const t = entorno(null);
    const r = await t.pedir('POST', '/catalogo/leer-foto', FOTO);
    expect(r.status).toBe(503);
    expect(r.body.error.codigo).toBe('IA_NO_DISPONIBLE');
  });

  it('si la IA falla: 502 LECTURA_FALLIDA con mensaje para seguir a mano', async () => {
    const t = entorno({
      nombre: 'roto',
      leer: async () => {
        throw new Error('timeout');
      },
    });
    const r = await t.pedir('POST', '/catalogo/leer-foto', FOTO);
    expect(r.status).toBe(502);
    expect(r.body.error.codigo).toBe('LECTURA_FALLIDA');
    expect(r.body.error.mensaje).toBe('No se pudo leer la imagen en este momento. Intenta de nuevo o captura el catálogo a mano.');
  });

  it('si la IA falla con un PDF, el mensaje habla del PDF', async () => {
    const t = entorno({
      nombre: 'roto',
      leer: async () => {
        throw new Error('401');
      },
    });
    const r = await t.pedir('POST', '/catalogo/leer-foto', { imagen: pdf(2), tipo: 'application/pdf' });
    expect(r.status).toBe(502);
    expect(r.body.error.mensaje).toBe('No se pudo leer el PDF en este momento. Intenta de nuevo o captura el catálogo a mano.');
  });

  it('valida tipo e imagen', async () => {
    const t = entorno();
    expect((await t.pedir('POST', '/catalogo/leer-foto', { imagen: 'A'.repeat(200), tipo: 'image/gif' })).status).toBe(400);
    expect((await t.pedir('POST', '/catalogo/leer-foto', { imagen: '¿'.repeat(200), tipo: 'image/png' })).status).toBe(400);
  });
});

describe('leer-foto con PDF', () => {
  it('acepta un PDF de hasta 10 páginas y se lo pasa al lector como PDF', async () => {
    const tipos: string[] = [];
    const t = entorno({ nombre: 'espía', leer: async (a) => (tipos.push(a.tipo), new LectorPrueba().leer()) });
    const r = await t.pedir('POST', '/catalogo/leer-foto', { imagen: pdf(10), tipo: 'application/pdf' });
    expect(r.status).toBe(200);
    expect(r.body.borrador.productos.length).toBeGreaterThan(0);
    expect(tipos).toEqual(['application/pdf']);
  });

  it('rechaza un PDF de más de 10 páginas sin llamar a la IA', async () => {
    let llamadas = 0;
    const t = entorno({ nombre: 'espía', leer: async () => (llamadas++, new LectorPrueba().leer()) });
    const r = await t.pedir('POST', '/catalogo/leer-foto', { imagen: pdf(11), tipo: 'application/pdf' });
    expect(r.status).toBe(422);
    expect(r.body.error.codigo).toBe('PDF_DEMASIADAS_PAGINAS');
    expect(r.body.error.mensaje).toContain('11 páginas');
    expect(llamadas).toBe(0);
  });

  it('rechaza un archivo que dice ser PDF y no lo es', async () => {
    const t = entorno();
    const r = await t.pedir('POST', '/catalogo/leer-foto', { imagen: 'A'.repeat(200), tipo: 'application/pdf' });
    expect(r.status).toBe(400);
  });

  it('cuenta páginas; con objetos comprimidos usa /Count o no sabe', () => {
    expect(paginasPdf(Buffer.from(pdf(3), 'base64'))).toBe(3);
    expect(paginasPdf(Buffer.from('%PDF-1.7 << /Type /Pages /Count 14 >>', 'latin1'))).toBe(14);
    expect(paginasPdf(Buffer.from('%PDF-1.7 stream comprimido', 'latin1'))).toBeNull();
  });
});

describe('aBorrador', () => {
  it('carta sin secciones y con precios faltantes o dudosos', () => {
    const b = aBorrador({
      categorias: [
        {
          nombre: 'Pasteles',
          deLaCarta: false,
          productos: [
            { nombre: 'Pastel de chocolate', precio: '$450', precioDudoso: false },
            { nombre: 'Pastel tres leches', precio: '1,250.50', precioDudoso: false },
            { nombre: 'Cheesecake', precio: '38?', precioDudoso: true },
            { nombre: 'Galletas', precio: null, precioDudoso: false },
            { nombre: 'Gelatina', precio: 'consultar', precioDudoso: false },
            { nombre: '   ', precio: '10', precioDudoso: false },
          ],
        },
      ],
      avisos: [' ', 'Foto algo borrosa'],
    });
    expect(b.categorias).toEqual([{ nombre: 'Pasteles', sugerida: true }]);
    expect(b.productos).toEqual([
      { nombre: 'Pastel de chocolate', precio: '450.00', revisarPrecio: false, categoria: 'Pasteles' },
      { nombre: 'Pastel tres leches', precio: '1250.50', revisarPrecio: false, categoria: 'Pasteles' },
      { nombre: 'Cheesecake', precio: null, revisarPrecio: true, categoria: 'Pasteles' },
      { nombre: 'Galletas', precio: null, revisarPrecio: true, categoria: 'Pasteles' },
      { nombre: 'Gelatina', precio: null, revisarPrecio: true, categoria: 'Pasteles' },
    ]);
    expect(b.avisos).toEqual(['Foto algo borrosa']);
  });

  it('una imagen que no es menú da borrador vacío con aviso', () => {
    const b = aBorrador({ categorias: [], avisos: ['La imagen no parece un menú.'] });
    expect(b).toEqual({ categorias: [], productos: [], avisos: ['La imagen no parece un menú.'] });
  });
});

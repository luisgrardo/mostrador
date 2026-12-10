/**
 * Lectura de la foto de un menú con IA → borrador de catálogo (categorías, productos y precios).
 *
 * - El borrador NUNCA se guarda aquí: la app lo muestra en el editor y el dueño decide qué guardar
 *   con PUT /negocios/:id/productos (que aplica sus validaciones y el tope de siempre).
 * - Un precio que falta o que la IA no lee con claridad llega como `precio: null` + `revisarPrecio: true`.
 * - La llave del proveedor de IA vive solo en el backend (ANTHROPIC_API_KEY); nunca se loguea.
 */
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import * as z from 'zod/v4';
import { aCentavos, aTexto } from './money.js';

export const TIPOS_IMAGEN = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type TipoImagen = (typeof TIPOS_IMAGEN)[number];
/** Lo que acepta la lectura: foto del menú o PDF (hasta MAX_PAGINAS_PDF páginas). */
export const TIPOS_ARCHIVO = [...TIPOS_IMAGEN, 'application/pdf'] as const;
export type TipoArchivo = (typeof TIPOS_ARCHIVO)[number];
export const MAX_PAGINAS_PDF = 10;

/**
 * Páginas de un PDF contando sus objetos /Type /Page. null si no se puede saber
 * (p. ej. objetos comprimidos); en ese caso la IA lee el documento y el límite de tamaño sigue aplicando.
 */
export function paginasPdf(pdf: Buffer): number | null {
  const texto = pdf.toString('latin1');
  const n = texto.match(/\/Type\s*\/Page(?![a-zA-Z])/g)?.length ?? 0;
  if (n > 0) return n;
  // Respaldo: el /Count del árbol de páginas, si quedó sin comprimir.
  const cuentas = [...texto.matchAll(/\/Count\s+(\d+)/g)].map((m) => Number(m[1]));
  return cuentas.length ? Math.max(...cuentas) : null;
}

export interface ProductoLeido {
  nombre: string;
  /** "25.00"; null si falta o es dudoso. */
  precio: string | null;
  revisarPrecio: boolean;
  categoria: string;
}

export interface BorradorCatalogo {
  /** En el orden de la carta. */
  categorias: { nombre: string; sugerida: boolean }[];
  productos: ProductoLeido[];
  avisos: string[];
}

export interface LectorMenu {
  readonly nombre: string;
  leer(archivo: { datos: string; tipo: TipoArchivo }): Promise<BorradorCatalogo>;
}

/** Lo que pedimos a la IA. Los precios como texto tal como se ven; el servidor los valida. */
export const esquemaLectura = z.object({
  categorias: z.array(
    z.object({
      nombre: z.string(),
      deLaCarta: z.boolean(),
      productos: z.array(
        z.object({
          nombre: z.string(),
          precio: z.string().nullable(),
          precioDudoso: z.boolean(),
        }),
      ),
    }),
  ),
  avisos: z.array(z.string()),
});
export type LecturaIA = z.infer<typeof esquemaLectura>;

const MAX_PRODUCTOS = 100;

/** Normaliza la salida de la IA: valida precios en centavos, recorta y marca lo que hay que revisar. */
export function aBorrador(l: LecturaIA): BorradorCatalogo {
  const avisos = l.avisos.map((a) => a.trim()).filter(Boolean).slice(0, 5);
  const categorias: BorradorCatalogo['categorias'] = [];
  const productos: ProductoLeido[] = [];
  for (const c of l.categorias) {
    const nombreCat = c.nombre.trim().slice(0, 40) || 'Otros';
    for (const p of c.productos) {
      const nombre = p.nombre.trim().slice(0, 60);
      if (!nombre) continue;
      if (productos.length >= MAX_PRODUCTOS) {
        if (!avisos.includes('La carta tiene más de 100 productos; solo se importaron los primeros 100.'))
          avisos.push('La carta tiene más de 100 productos; solo se importaron los primeros 100.');
        break;
      }
      let precio: string | null = null;
      if (p.precio && !p.precioDudoso) {
        try {
          const cents = aCentavos(p.precio.replace(/[$\s]/g, '').replace(/,(?=\d{3}\b)/g, ''));
          if (cents > 0) precio = aTexto(cents);
        } catch {
          precio = null;
        }
      }
      productos.push({ nombre, precio, revisarPrecio: precio === null, categoria: nombreCat });
      if (!categorias.some((x) => x.nombre === nombreCat)) categorias.push({ nombre: nombreCat, sugerida: !c.deLaCarta });
    }
  }
  return { categorias, productos, avisos };
}

const INSTRUCCIONES = `Lees la foto o el PDF de la carta o menú de un negocio mexicano y devuelves su catálogo. Si es un PDF de varias páginas, junta todas en un solo catálogo sin repetir productos.
- Conserva las secciones que trae la carta (por ejemplo "Tacos", "Bebidas", "Pasteles") como categorías, en el mismo orden, con deLaCarta=true.
- Si la carta no tiene secciones, o un producto no cae en ninguna, sugiere categorías cortas y genéricas con deLaCarta=false.
- Un producto por cada platillo o artículo con su nombre tal como aparece (sin descripciones largas). Si hay tamaños con precio distinto, haz un producto por tamaño ("Agua chica", "Agua grande").
- precio: solo el número en pesos tal como se lee ("25", "32.50"). Si no aparece, pon null. Si está borroso, tapado, es un rango o dudas del número, pon tu mejor lectura y precioDudoso=true. Nunca inventes un precio.
- Ignora teléfonos, horarios, promociones sin precio y textos decorativos.
- avisos: frases breves en español sobre problemas de la foto (borrosa, cortada, ilegible). Vacío si no hay.
- Si la imagen o el documento no es un menú, devuelve categorias vacío y un aviso que lo diga.`;

export class LectorClaude implements LectorMenu {
  readonly nombre = 'claude';
  private readonly cliente: Anthropic;

  constructor(
    apiKey: string,
    private readonly modelo = 'claude-opus-5-5',
  ) {
    this.cliente = new Anthropic({ apiKey, timeout: 90_000, maxRetries: 1 });
  }

  async leer(archivo: { datos: string; tipo: TipoArchivo }): Promise<BorradorCatalogo> {
    const fuente: Anthropic.ContentBlockParam =
      archivo.tipo === 'application/pdf'
        ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: archivo.datos } }
        : { type: 'image', source: { type: 'base64', media_type: archivo.tipo, data: archivo.datos } };
    const r = await this.cliente.messages.parse({
      model: this.modelo,
      max_tokens: 16000,
      system: INSTRUCCIONES,
      messages: [
        {
          role: 'user',
          content: [
            fuente,
            { type: 'text', text: 'Convierte esta carta en el catálogo.' },
          ],
        },
      ],
      output_config: { effort: 'medium', format: zodOutputFormat(esquemaLectura) },
    });
    if (r.stop_reason === 'refusal' || r.stop_reason === 'max_tokens' || !r.parsed_output) {
      throw new LecturaFallida(
        archivo.tipo === 'application/pdf'
          ? 'No se pudo leer el menú del PDF. Intenta con otro PDF o captura el catálogo a mano.'
          : 'No se pudo leer el menú de la imagen. Intenta con otra imagen o captura el catálogo a mano.',
      );
    }
    return aBorrador(r.parsed_output);
  }
}

/**
 * Lector de prueba: para desarrollo (PROVIDER=mock) y pruebas. Devuelve siempre la misma carta,
 * con una sección de la carta, una sugerida y un precio faltante, para ejercitar el editor.
 */
export class LectorPrueba implements LectorMenu {
  readonly nombre = 'prueba';
  constructor(private readonly lectura: LecturaIA = LECTURA_DE_PRUEBA) {}
  async leer(): Promise<BorradorCatalogo> {
    return aBorrador(this.lectura);
  }
}

export const LECTURA_DE_PRUEBA: LecturaIA = {
  categorias: [
    {
      nombre: 'Tacos',
      deLaCarta: true,
      productos: [
        { nombre: 'Taco de pastor', precio: '0.01', precioDudoso: false },
        { nombre: 'Taco de suadero', precio: '0.01', precioDudoso: false },
        { nombre: 'Gringa', precio: null, precioDudoso: false },
      ],
    },
    {
      nombre: 'Bebidas',
      deLaCarta: false,
      productos: [{ nombre: 'Agua de horchata', precio: '0.01', precioDudoso: false }],
    },
  ],
  avisos: ['Lectura de prueba: el backend no tiene configurado el proveedor de IA.'],
};

export class LecturaFallida extends Error {}

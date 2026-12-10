import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:file_picker/file_picker.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';

import '../api.dart';
import '../dinero.dart';
import '../main.dart';
import '../mascota.dart';
import '../modelos.dart';
import '../tema.dart';

// ---------------------------------------------------------------------------------------------
// Plantillas incluidas en la app. Su JSON se carga solo cuando el dueño elige una.
// ---------------------------------------------------------------------------------------------

class Plantilla {
  final String titulo;
  final String descripcion;
  final String archivo;
  const Plantilla(this.titulo, this.descripcion, this.archivo);
}

const plantillas = [
  Plantilla('Fonda / Taquería', 'Tacos, comida corrida y bebidas', 'assets/plantillas/fonda_taqueria.json'),
  Plantilla('Repostería por pedido', 'Pasteles, pays y piezas sueltas', 'assets/plantillas/reposteria_pedido.json'),
];

Future<({BorradorCatalogo borrador, Giro giro})> cargarPlantilla(Plantilla p, {AssetBundle? bundle}) async {
  final j = jsonDecode(await (bundle ?? rootBundle).loadString(p.archivo)) as Map<String, dynamic>;
  return (borrador: BorradorCatalogo.dePlantilla(j), giro: giroDe(j['giro'] as String?));
}

// ---------------------------------------------------------------------------------------------
// Foto o PDF del menú
// ---------------------------------------------------------------------------------------------

class FotoMenu {
  final Uint8List bytes;
  final String tipo;
  const FotoMenu(this.bytes, this.tipo);
}

/// Límite del archivo que se manda al backend (el servidor rechaza PDF de más de 10 páginas).
const maxBytesArchivo = 8 * 1024 * 1024;
const maxPaginasPdf = 10;

/// Archivo elegido que no se puede mandar (muy grande o ilegible). Su mensaje va directo al dueño.
class ArchivoInvalido implements Exception {
  final String mensaje;
  const ArchivoInvalido(this.mensaje);
}

/// Tipo por sus primeros bytes (la galería no siempre trae extensión confiable).
String tipoDeImagen(Uint8List b) {
  if (b.length > 5 && ascii.decode(b.sublist(0, 5), allowInvalid: true) == '%PDF-') return 'application/pdf';
  if (b.length > 4 && b[0] == 0x89 && b[1] == 0x50 && b[2] == 0x4E && b[3] == 0x47) return 'image/png';
  if (b.length > 12 &&
      ascii.decode(b.sublist(0, 4), allowInvalid: true) == 'RIFF' &&
      ascii.decode(b.sublist(8, 12), allowInvalid: true) == 'WEBP') {
    return 'image/webp';
  }
  return 'image/jpeg';
}

/// Toma una foto de la galería, reducida para que viaje rápido al backend.
Future<FotoMenu?> elegirFotoDeGaleria() async {
  final x = await ImagePicker().pickImage(
    source: ImageSource.gallery,
    maxWidth: 1600,
    maxHeight: 1600,
    imageQuality: 85,
  );
  if (x == null) return null;
  final bytes = await x.readAsBytes();
  if (bytes.length > maxBytesArchivo) throw const ArchivoInvalido('La foto pesa más de 8 MB.');
  return FotoMenu(bytes, tipoDeImagen(bytes));
}

/// Elige un PDF del teléfono (descargas, Drive, WhatsApp…).
Future<FotoMenu?> elegirPdfDeArchivos() async {
  final r = await FilePicker.pickFiles(type: FileType.custom, allowedExtensions: const ['pdf'], withData: true);
  final f = r?.files.single;
  if (f == null) return null;
  final bytes = f.bytes;
  if (bytes == null) throw const ArchivoInvalido('No se pudo leer el PDF.');
  if (bytes.length > maxBytesArchivo) throw const ArchivoInvalido('El PDF pesa más de 8 MB. Sube solo las páginas del menú.');
  if (tipoDeImagen(bytes) != 'application/pdf') throw const ArchivoInvalido('El archivo no es un PDF.');
  return FotoMenu(bytes, 'application/pdf');
}

// ---------------------------------------------------------------------------------------------
// Estado del editor: categorías, productos y precios. Nada se guarda hasta "Guardar".
// ---------------------------------------------------------------------------------------------

class FilaCatalogo {
  final String? id;
  final TextEditingController nombre;
  final TextEditingController precio;
  String? categoria;
  bool revisarPrecio;
  bool incluir = true;

  FilaCatalogo({this.id, String nombre = '', String precio = '', this.categoria, this.revisarPrecio = false})
    : nombre = TextEditingController(text: nombre),
      precio = TextEditingController(text: precio);

  bool get enBlanco => nombre.text.trim().isEmpty && precio.text.trim().isEmpty;

  /// Centavos, o null si está vacío o no es un monto.
  int? get centavos {
    final t = precio.text.trim().replaceAll(',', '').replaceAll(r'$', '');
    if (t.isEmpty) return null;
    try {
      return centavosDe(t);
    } on FormatException {
      return null;
    }
  }

  void dispose() {
    nombre.dispose();
    precio.dispose();
  }
}

class ControladorCatalogo extends ChangeNotifier {
  final List<String> categorias = [];
  final List<FilaCatalogo> filas = [];
  final List<FilaCatalogo> _quitadas = [];

  ControladorCatalogo([List<ProductoNegocio> productos = const []]) {
    for (final p in productos) {
      final c = p.categoria;
      if (c != null && !categorias.contains(c)) categorias.add(c);
      filas.add(FilaCatalogo(id: p.id, nombre: p.nombre, precio: textoDe(p.precio), categoria: c));
    }
  }

  List<FilaCatalogo> de(String? categoria) => filas.where((f) => f.categoria == categoria).toList();
  bool get vacio => filas.every((f) => f.enBlanco);
  int get porRevisar => filas.where((f) => f.incluir && f.revisarPrecio && f.centavos == null).length;

  /// Agrega lo que trae una plantilla o una foto. No borra lo que ya había.
  int agregarBorrador(BorradorCatalogo b) {
    for (final f in filas.where((f) => f.enBlanco && f.id == null).toList()) {
      filas.remove(f);
      _quitadas.add(f);
    }
    for (final c in b.categorias) {
      if (!categorias.contains(c)) categorias.add(c);
    }
    for (final p in b.productos) {
      final c = p.categoria;
      if (c != null && !categorias.contains(c)) categorias.add(c);
      filas.add(
        FilaCatalogo(
          nombre: p.nombre,
          precio: p.precio == null ? '' : textoDe(p.precio!),
          categoria: c,
          revisarPrecio: p.revisarPrecio || p.precio == null,
        ),
      );
    }
    notifyListeners();
    return b.productos.length;
  }

  void agregarFila([String? categoria]) {
    filas.add(FilaCatalogo(categoria: categoria));
    notifyListeners();
  }

  void quitar(FilaCatalogo f) {
    filas.remove(f);
    _quitadas.add(f); // los controladores se liberan al cerrar la pantalla
    notifyListeners();
  }

  void mover(FilaCatalogo f, String? categoria) {
    f.categoria = categoria;
    notifyListeners();
  }

  void alternarIncluir(FilaCatalogo f) {
    f.incluir = !f.incluir;
    notifyListeners();
  }

  void precioEditado(FilaCatalogo f) {
    if (f.revisarPrecio && f.centavos != null) {
      f.revisarPrecio = false;
      notifyListeners();
    }
  }

  bool agregarCategoria(String nombre) {
    final n = nombre.trim();
    if (n.isEmpty || categorias.contains(n)) return false;
    categorias.add(n);
    notifyListeners();
    return true;
  }

  bool renombrarCategoria(String vieja, String nueva) {
    final n = nueva.trim();
    if (n.isEmpty || (n != vieja && categorias.contains(n))) return false;
    categorias[categorias.indexOf(vieja)] = n;
    for (final f in filas.where((f) => f.categoria == vieja)) {
      f.categoria = n;
    }
    notifyListeners();
    return true;
  }

  /// Quita la categoría; sus productos quedan sin categoría (no se pierden).
  void quitarCategoria(String c) {
    categorias.remove(c);
    for (final f in filas.where((f) => f.categoria == c)) {
      f.categoria = null;
    }
    notifyListeners();
  }

  /// Lo que se manda al servidor, en el orden en que se ve. Excluidos y filas vacías no van.
  ({List<ProductoNegocio>? productos, String? error}) leer(int maxCobro) {
    final lista = <ProductoNegocio>[];
    for (final f in [for (final c in categorias) ...de(c), ...de(null)]) {
      if (!f.incluir || f.enBlanco) continue;
      final nombre = f.nombre.text.trim();
      if (nombre.isEmpty) return (productos: null, error: 'Hay un producto sin nombre: escríbelo o quítalo.');
      final precio = f.centavos;
      if (precio == null || precio <= 0) {
        return (
          productos: null,
          error:
              f.precio.text.trim().isEmpty
                  ? 'Falta el precio de "$nombre": complétalo o exclúyelo.'
                  : 'Precio inválido en "$nombre". Usa por ejemplo 80 o 80.50.',
        );
      }
      if (precio > maxCobro) {
        return (
          productos: null,
          error: 'El precio de "$nombre" (${pesos(precio)}) supera el tope por cobro de ${pesos(maxCobro)}.',
        );
      }
      lista.add(ProductoNegocio(id: f.id, nombre: nombre, precio: precio, categoria: f.categoria));
    }
    return (productos: lista, error: null);
  }

  @override
  void dispose() {
    for (final f in [...filas, ..._quitadas]) {
      f.dispose();
    }
    super.dispose();
  }
}

// ---------------------------------------------------------------------------------------------
// Editor: los tres caminos (plantilla, foto, manual) llegan aquí.
// ---------------------------------------------------------------------------------------------

class EditorCatalogo extends StatefulWidget {
  final ControladorCatalogo controlador;
  final int maxCobro;

  /// Al elegir plantilla, sugiere el giro (el dueño puede cambiarlo).
  final ValueChanged<Giro>? onGiroSugerido;

  /// Inyectables en pruebas; en la app abren la galería y el selector de archivos.
  final Future<FotoMenu?> Function() elegirFoto;
  final Future<FotoMenu?> Function() elegirPdf;

  const EditorCatalogo({
    super.key,
    required this.controlador,
    required this.maxCobro,
    this.onGiroSugerido,
    this.elegirFoto = elegirFotoDeGaleria,
    this.elegirPdf = elegirPdfDeArchivos,
  });

  @override
  State<EditorCatalogo> createState() => _EditorCatalogoState();
}

class _EditorCatalogoState extends State<EditorCatalogo> {
  ControladorCatalogo get _c => widget.controlador;
  bool _leyendo = false;
  List<String> _avisos = const [];

  void _snack(String m) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(m)));
  }

  Future<void> _usarPlantilla() async {
    final p = await showModalBottomSheet<Plantilla>(
      context: context,
      showDragHandle: true,
      builder:
          (ctx) => SafeArea(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                const Padding(
                  padding: EdgeInsets.fromLTRB(24, 0, 24, 8),
                  child: Text('Elige una plantilla', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800)),
                ),
                for (final p in plantillas)
                  ListTile(
                    key: ValueKey('plantilla-${p.archivo}'),
                    contentPadding: const EdgeInsets.symmetric(horizontal: 24),
                    leading: const Icon(Icons.storefront_rounded, color: Colores.marca),
                    title: Text(p.titulo, style: const TextStyle(fontWeight: FontWeight.w800)),
                    subtitle: Text(p.descripcion),
                    onTap: () => Navigator.pop(ctx, p),
                  ),
                const Padding(
                  padding: EdgeInsets.fromLTRB(24, 4, 24, 12),
                  child: Text(
                    'Los productos y precios son ejemplos: edítalos antes de guardar.',
                    style: TextStyle(color: Colores.apagado),
                  ),
                ),
              ],
            ),
          ),
    );
    if (p == null || !mounted) return;
    final r = await cargarPlantilla(p, bundle: DefaultAssetBundle.of(context));
    final n = _c.agregarBorrador(r.borrador);
    widget.onGiroSugerido?.call(r.giro);
    setState(() => _avisos = const []);
    _snack('Plantilla "${p.titulo}": $n productos de ejemplo. Edítalos antes de guardar.');
  }

  Future<void> _importarFoto() async {
    final api = TiendaScope.leer(context).api;
    final esPdf = await showModalBottomSheet<bool>(
      context: context,
      showDragHandle: true,
      builder: (ctx) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          ListTile(
            key: const ValueKey('origenFoto'),
            leading: const Icon(Icons.photo_library_rounded, color: Colores.marca),
            title: const Text('Foto de la galería', style: TextStyle(fontWeight: FontWeight.w800)),
            onTap: () => Navigator.pop(ctx, false),
          ),
          ListTile(
            key: const ValueKey('origenPdf'),
            leading: const Icon(Icons.picture_as_pdf_rounded, color: Colores.marca),
            title: const Text('Archivo PDF', style: TextStyle(fontWeight: FontWeight.w800)),
            subtitle: const Text('Hasta $maxPaginasPdf páginas y 8 MB'),
            onTap: () => Navigator.pop(ctx, true),
          ),
          const SizedBox(height: 8),
        ]),
      ),
    );
    if (esPdf == null || !mounted) return;
    final FotoMenu? foto;
    try {
      foto = await (esPdf ? widget.elegirPdf() : widget.elegirFoto());
    } on ArchivoInvalido catch (e) {
      _snack(e.mensaje);
      return;
    } catch (_) {
      _snack(esPdf ? 'No se pudo abrir el selector de archivos.' : 'No se pudo abrir la galería.');
      return;
    }
    if (foto == null || !mounted) return;
    setState(() {
      _leyendo = true;
      _avisos = const [];
    });
    try {
      final b = await api.leerFotoMenu(foto.bytes, foto.tipo);
      if (!mounted) return;
      final n = _c.agregarBorrador(b);
      final revisar = b.productos.where((p) => p.revisarPrecio).length;
      setState(() => _avisos = b.avisos);
      _snack(
        n == 0
            ? (foto.tipo == 'application/pdf'
                ? 'No encontré productos en el PDF. Prueba con otro o captúralos a mano.'
                : 'No encontré productos en la imagen. Prueba con otra o captúralos a mano.')
            : 'Se agregaron $n productos${revisar > 0 ? ', $revisar con precio por revisar' : ''}. Revisa antes de guardar.',
      );
    } on ApiException catch (e) {
      if (mounted) setState(() => _avisos = ['${e.mensaje} Puedes seguir capturando a mano.']);
    } finally {
      if (mounted) setState(() => _leyendo = false);
    }
  }

  Future<String?> _pedirNombre(String titulo, [String inicial = '']) => showDialog<String>(
    context: context,
    builder: (ctx) {
      final t = TextEditingController(text: inicial);
      return AlertDialog(
        title: Text(titulo),
        content: TextField(
          controller: t,
          autofocus: true,
          maxLength: 40,
          textCapitalization: TextCapitalization.sentences,
          decoration: const InputDecoration(hintText: 'Ej. Bebidas'),
          onSubmitted: (v) => Navigator.pop(ctx, v),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx), child: const Text('Cancelar')),
          TextButton(onPressed: () => Navigator.pop(ctx, t.text), child: const Text('Aceptar')),
        ],
      );
    },
  );

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: _c,
      builder: (context, _) {
        final sinCategoria = _c.de(null);
        return Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            const Padding(
              padding: EdgeInsets.only(top: 8, bottom: 4),
              child: Text('Catálogo', style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
            ),
            const Text(
              'Prepáralo con una plantilla, con una foto de tu menú o a mano. Nada se guarda hasta que tocas Guardar. '
              'El servidor calcula los cobros con estos precios.',
              style: TextStyle(fontSize: 14, color: Colores.apagado),
            ),
            const SizedBox(height: 10),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                OutlinedButton.icon(
                  key: const ValueKey('usarPlantilla'),
                  onPressed: _leyendo ? null : _usarPlantilla,
                  icon: const Icon(Icons.view_list_rounded),
                  label: const Text('Usar plantilla'),
                ),
                OutlinedButton.icon(
                  key: const ValueKey('importarFoto'),
                  onPressed: _leyendo ? null : _importarFoto,
                  icon: const Icon(Icons.photo_library_rounded),
                  label: const Text('Importar foto o PDF'),
                ),
                OutlinedButton.icon(
                  key: const ValueKey('capturarManual'),
                  onPressed: _leyendo ? null : () => _c.agregarFila(),
                  icon: const Icon(Icons.edit_note_rounded),
                  label: const Text('Capturar manualmente'),
                ),
              ],
            ),
            if (_leyendo) ...[
              const SizedBox(height: 14),
              const Row(children: [
                Mascota(pose: Pose.lee, alto: 56),
                SizedBox(width: 12),
                Expanded(
                  child: Text('Leyendo el menú… puede tardar unos segundos.', style: TextStyle(color: Colores.apagado)),
                ),
              ]),
              const SizedBox(height: 8),
              const LinearProgressIndicator(),
            ],
            if (_avisos.isNotEmpty) ...[
              const SizedBox(height: 12),
              Container(
                key: const ValueKey('avisosLectura'),
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(color: const Color(0xFFFFF1D6), borderRadius: BorderRadius.circular(12)),
                child: Text(_avisos.join('\n'), style: const TextStyle(color: Color(0xFF8A5A00))),
              ),
            ],
            if (_c.porRevisar > 0) ...[
              const SizedBox(height: 12),
              Text(
                '${_c.porRevisar} producto${_c.porRevisar == 1 ? '' : 's'} con «Revisar precio»: complétalo o exclúyelo.',
                style: const TextStyle(color: Color(0xFF8A5A00), fontWeight: FontWeight.w700),
              ),
            ],
            const SizedBox(height: 8),
            for (final cat in _c.categorias) ...[
              _encabezado(cat),
              for (final f in _c.de(cat)) _fila(f),
              Align(
                alignment: Alignment.centerLeft,
                child: TextButton.icon(
                  onPressed: () => _c.agregarFila(cat),
                  icon: const Icon(Icons.add_rounded),
                  label: Text('Producto en $cat'),
                ),
              ),
            ],
            if (sinCategoria.isNotEmpty) ...[
              if (_c.categorias.isNotEmpty) _encabezado(null),
              for (final f in sinCategoria) _fila(f),
            ],
            Wrap(
              spacing: 8,
              children: [
                if (_c.categorias.isEmpty || sinCategoria.isNotEmpty)
                  TextButton.icon(
                    onPressed: () => _c.agregarFila(),
                    icon: const Icon(Icons.add_rounded),
                    label: const Text('Agregar producto'),
                  ),
                TextButton.icon(
                  key: const ValueKey('agregarCategoria'),
                  onPressed: () async {
                    final n = await _pedirNombre('Nueva categoría');
                    if (n != null && !_c.agregarCategoria(n)) _snack('Esa categoría ya existe o está vacía.');
                  },
                  icon: const Icon(Icons.create_new_folder_outlined),
                  label: const Text('Agregar categoría'),
                ),
              ],
            ),
          ],
        );
      },
    );
  }

  Widget _encabezado(String? cat) => Padding(
    padding: const EdgeInsets.only(top: 14, bottom: 4),
    child: Row(
      children: [
        Expanded(
          child: Text(
            cat ?? 'Sin categoría',
            style: TextStyle(
              fontSize: 17,
              fontWeight: FontWeight.w800,
              color: cat == null ? Colores.apagado : Colores.marcaOscuro,
            ),
          ),
        ),
        if (cat != null)
          PopupMenuButton<String>(
            tooltip: 'Opciones de $cat',
            onSelected: (o) async {
              if (o == 'renombrar') {
                final n = await _pedirNombre('Renombrar categoría', cat);
                if (n != null && !_c.renombrarCategoria(cat, n)) _snack('Ese nombre ya existe o está vacío.');
              } else {
                _c.quitarCategoria(cat);
              }
            },
            itemBuilder:
                (_) => const [
                  PopupMenuItem(value: 'renombrar', child: Text('Renombrar')),
                  PopupMenuItem(value: 'quitar', child: Text('Quitar categoría (los productos se conservan)')),
                ],
          ),
      ],
    ),
  );

  Widget _fila(FilaCatalogo f) {
    final revisar = f.revisarPrecio && f.centavos == null;
    final cents = f.centavos;
    final sobreTope = cents != null && cents > widget.maxCobro;
    const ambar = Color(0xFFB26A00);
    return Opacity(
      key: ObjectKey(f),
      opacity: f.incluir ? 1 : 0.45,
      child: Padding(
        padding: const EdgeInsets.only(bottom: 10),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Expanded(
              flex: 3,
              child: TextField(
                controller: f.nombre,
                enabled: f.incluir,
                textCapitalization: TextCapitalization.sentences,
                decoration: InputDecoration(
                  labelText: 'Producto',
                  hintText: 'Taco de pastor',
                  helperText: f.incluir ? null : 'Excluido: no se guardará',
                ),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              flex: 2,
              child: TextField(
                controller: f.precio,
                enabled: f.incluir,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
                onChanged: (_) {
                  _c.precioEditado(f);
                  setState(() {}); // refresca el aviso de tope
                },
                decoration: InputDecoration(
                  labelText: 'Precio',
                  prefixText: r'$ ',
                  helperText: revisar && f.incluir ? 'Revisar precio' : null,
                  helperStyle: const TextStyle(color: ambar, fontWeight: FontWeight.w800),
                  enabledBorder:
                      revisar && f.incluir
                          ? const OutlineInputBorder(borderSide: BorderSide(color: ambar, width: 2))
                          : null,
                  errorText: sobreTope && f.incluir ? 'Supera el tope de ${pesos(widget.maxCobro)}' : null,
                ),
              ),
            ),
            PopupMenuButton<String>(
              key: ValueKey('menuProducto-${f.nombre.text}'),
              tooltip: 'Mover, excluir o quitar',
              onSelected: (o) {
                if (o == 'incluir') return _c.alternarIncluir(f);
                if (o == 'quitar') return _c.quitar(f);
                if (o == '__sin__') return _c.mover(f, null);
                _c.mover(f, o.substring(6));
              },
              itemBuilder:
                  (_) => [
                    for (final c in _c.categorias)
                      if (c != f.categoria) PopupMenuItem(value: 'mover:$c', child: Text('Mover a $c')),
                    if (f.categoria != null)
                      const PopupMenuItem(value: '__sin__', child: Text('Mover a Sin categoría')),
                    const PopupMenuDivider(),
                    PopupMenuItem(
                      value: 'incluir',
                      child: Text(f.incluir ? 'Excluir (no guardar)' : 'Incluir otra vez'),
                    ),
                    const PopupMenuItem(value: 'quitar', child: Text('Quitar')),
                  ],
            ),
          ],
        ),
      ),
    );
  }
}

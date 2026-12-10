import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mostrador/estado.dart';
import 'package:mostrador/main.dart';
import 'package:mostrador/modelos.dart';
import 'package:mostrador/pantallas/catalogo.dart';
import 'package:mostrador/pantallas/negocios.dart';
import 'package:mostrador/pantallas/venta.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Lectura de foto como la devuelve el backend: una sección de la carta, una sugerida y un precio faltante.
const lecturaFoto = {
  'lector': 'prueba',
  'borrador': {
    'categorias': [
      {'nombre': 'Tacos', 'sugerida': false},
      {'nombre': 'Bebidas', 'sugerida': true},
    ],
    'productos': [
      {'nombre': 'Taco de pastor', 'precio': '0.01', 'revisarPrecio': false, 'categoria': 'Tacos'},
      {'nombre': 'Gringa', 'precio': null, 'revisarPrecio': true, 'categoria': 'Tacos'},
      {'nombre': 'Agua de horchata', 'precio': '0.01', 'revisarPrecio': false, 'categoria': 'Bebidas'},
    ],
    'avisos': ['Foto algo borrosa'],
  },
};

Map<String, dynamic> negocioJson(List<Map<String, dynamic>> productos) => {
      'id': 'neg_nuevo',
      'nombre': 'La Esquina',
      'tipo': 'por_cantidad',
      'giro': 'restaurante',
      'cobro': 'real',
      'destino': {'modo': 'principal', 'descripcion': 'Cuenta principal del comercio', 'verificadoEn': null},
      'activo': true,
      'productos': [
        for (final (i, p) in productos.indexed) {'id': 'prd_$i', 'activo': true, ...p},
      ],
    };

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('plantillas', () {
    test('las dos plantillas cargan con categorías y precios dentro del tope de prueba', () async {
      for (final p in plantillas) {
        final r = await cargarPlantilla(p);
        expect(r.borrador.categorias.length, inInclusiveRange(2, 4), reason: p.titulo);
        expect(r.borrador.productos.length, inInclusiveRange(4, 10), reason: p.titulo);
        for (final prod in r.borrador.productos) {
          expect(prod.categoria, isNotNull);
          expect(prod.precio, inInclusiveRange(1, 100), reason: '${p.titulo}: ${prod.nombre}');
          expect(prod.revisarPrecio, isFalse);
        }
      }
      expect((await cargarPlantilla(plantillas[0])).giro, Giro.restaurante);
      expect((await cargarPlantilla(plantillas[1])).giro, Giro.reposteria);
    });
  });

  group('ControladorCatalogo', () {
    test('conserva productos sin categoría y guarda en el orden en que se ven', () {
      final c = ControladorCatalogo([
        const ProductoNegocio(id: 'prd_viejo', nombre: 'Refresco', precio: 50),
      ]);
      c.agregarBorrador(BorradorCatalogo.deLectura(lecturaFoto));
      expect(c.categorias, ['Tacos', 'Bebidas']);
      expect(c.de(null).single.nombre.text, 'Refresco');

      // "Revisar precio" bloquea el guardado hasta completar o excluir.
      final gringa = c.filas.firstWhere((f) => f.nombre.text == 'Gringa');
      expect(gringa.revisarPrecio, isTrue);
      expect(c.porRevisar, 1);
      expect(c.leer(100).error, contains('Falta el precio de "Gringa"'));

      c.alternarIncluir(gringa);
      expect(c.porRevisar, 0);
      final agua = c.filas.firstWhere((f) => f.nombre.text == 'Agua de horchata');
      c.mover(agua, 'Tacos');
      final r = c.leer(100);
      expect(r.error, isNull);
      expect([for (final p in r.productos!) '${p.categoria}/${p.nombre}/${p.precio}'], [
        'Tacos/Taco de pastor/1',
        'Tacos/Agua de horchata/1',
        'null/Refresco/50',
      ]);
      expect(r.productos!.last.id, 'prd_viejo');
      c.dispose();
    });

    test('completar el precio quita la marca; el tope se avisa antes de guardar', () {
      final c = ControladorCatalogo();
      c.agregarBorrador(BorradorCatalogo.deLectura(lecturaFoto));
      final gringa = c.filas.firstWhere((f) => f.nombre.text == 'Gringa');
      gringa.precio.text = '45';
      c.precioEditado(gringa);
      expect(gringa.revisarPrecio, isFalse);
      expect(c.leer(100).error, contains('supera el tope por cobro de \$1.00'));
      gringa.precio.text = '0.02';
      expect(c.leer(100).productos!.map((p) => p.nombre), ['Taco de pastor', 'Gringa', 'Agua de horchata']);
      c.dispose();
    });

    test('quitar una categoría conserva sus productos sin categoría; renombrar los sigue', () {
      final c = ControladorCatalogo();
      c.agregarBorrador(BorradorCatalogo.deLectura(lecturaFoto));
      expect(c.renombrarCategoria('Bebidas', 'Aguas'), isTrue);
      expect(c.de('Aguas').single.nombre.text, 'Agua de horchata');
      c.quitarCategoria('Tacos');
      expect(c.categorias, ['Aguas']);
      expect(c.de(null).map((f) => f.nombre.text), ['Taco de pastor', 'Gringa']);
      c.dispose();
    });
  });

  test('tipo de imagen por sus primeros bytes', () {
    expect(tipoDeImagen(Uint8List.fromList([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A])), 'image/png');
    expect(tipoDeImagen(Uint8List.fromList([...ascii.encode('RIFF'), 0, 0, 0, 0, ...ascii.encode('WEBP'), 0])), 'image/webp');
    expect(tipoDeImagen(Uint8List.fromList([0xFF, 0xD8, 0xFF, 0xE0, 0, 0])), 'image/jpeg');
    expect(tipoDeImagen(Uint8List.fromList(ascii.encode('%PDF-1.7 x'))), 'application/pdf');
  });

  test('la venta agrupa por categoría y deja al final los productos sin categoría', () {
    final g = gruposPorCategoria(const [
      ProductoNegocio(id: '1', nombre: 'Refresco', precio: 1),
      ProductoNegocio(id: '2', nombre: 'Taco', precio: 1, categoria: 'Tacos'),
      ProductoNegocio(id: '3', nombre: 'Agua', precio: 1, categoria: 'Bebidas'),
    ]);
    expect(g.map((x) => x.categoria), ['Tacos', 'Bebidas', null]);
  });

  group('Nuevo negocio: plantilla, foto o manual', () {
    late List<(String, String, Map<String, dynamic>?)> llamadas;

    Future<void> montar(WidgetTester tester, {int fotoStatus = 200, bool conFoto = true}) async {
      llamadas = [];
      SharedPreferences.setMockInitialValues({'token': 'tok', 'url': 'http://x'});
      final tienda = await Tienda.cargar(
        cliente: MockClient((req) async {
          final cuerpo = req.body.isEmpty ? null : jsonDecode(req.body) as Map<String, dynamic>;
          llamadas.add((req.method, req.url.path, cuerpo));
          final (status, json) = switch (req.url.path) {
            '/catalogo/leer-foto' => fotoStatus == 200
                ? (200, lecturaFoto)
                : (
                    fotoStatus,
                    {
                      'error': {'codigo': 'IA_NO_DISPONIBLE', 'mensaje': 'La lectura de fotos no está configurada en el servidor.'}
                    }
                  ),
            '/negocios' => (201, negocioJson([for (final p in (cuerpo!['productos'] as List)) p as Map<String, dynamic>])),
            _ => (200, <String, dynamic>{}),
          };
          return http.Response(jsonEncode(json), status, headers: {'content-type': 'application/json; charset=utf-8'});
        }),
      );
      await tester.binding.setSurfaceSize(const Size(420, 2400));
      await tester.pumpWidget(TiendaScope(
        tienda: tienda,
        child: MaterialApp(
          home: DefaultAssetBundle(
            bundle: _BundleDeDisco(),
            child: PantallaEditarNegocio(
            maxCobro: 100,
            elegirFoto: () async => conFoto ? FotoMenu(Uint8List.fromList([0xFF, 0xD8, 0xFF, 0xE0, 1, 2]), 'image/jpeg') : null,
            elegirPdf: () async => FotoMenu(Uint8List.fromList(ascii.encode('%PDF-1.4 menu')), 'application/pdf'),
            ),
          ),
        ),
      ));
      await tester.pumpAndSettle();
      await tester.enterText(find.widgetWithText(TextField, 'Nombre'), 'La Esquina');
    }

    List<dynamic> productosGuardados() => llamadas.firstWhere((l) => l.$1 == 'POST' && l.$2 == '/negocios').$3!['productos'] as List;

    testWidgets('ofrece los tres caminos', (tester) async {
      await montar(tester);
      expect(find.text('Usar plantilla'), findsOneWidget);
      expect(find.text('Importar foto o PDF'), findsOneWidget);
      expect(find.text('Capturar manualmente'), findsOneWidget);
      expect(find.text('Giro'), findsOneWidget);
      expect(find.text('Cuenta principal del comercio'), findsOneWidget);
    });

    testWidgets('plantilla → editor → guardar manda categorías y sugiere el giro', (tester) async {
      await montar(tester);
      await tester.tap(find.byKey(const ValueKey('usarPlantilla')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Fonda / Taquería'));
      await tester.pumpAndSettle();
      expect(find.text('Tacos'), findsOneWidget);
      expect(find.text('Comida corrida'), findsOneWidget);
      expect(find.text('Restaurante'), findsOneWidget); // giro sugerido
      await tester.tap(find.text('Guardar'));
      await tester.pumpAndSettle();
      final guardados = productosGuardados();
      expect(guardados.first, {'nombre': 'Taco de pastor', 'precio': '0.01', 'activo': true, 'categoria': 'Tacos'});
      expect(guardados.length, 7);
    });

    testWidgets('foto → borrador con «Revisar precio»; no guarda hasta completar o excluir', (tester) async {
      await montar(tester);
      await tester.tap(find.byKey(const ValueKey('importarFoto')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('origenFoto')));
      await tester.pumpAndSettle();
      expect(llamadas.where((l) => l.$2 == '/catalogo/leer-foto').single.$3, {'imagen': base64Encode([0xFF, 0xD8, 0xFF, 0xE0, 1, 2]), 'tipo': 'image/jpeg'});
      expect(llamadas.where((l) => l.$2 == '/negocios'), isEmpty); // la importación no guarda nada
      expect(find.text('Revisar precio'), findsOneWidget);
      expect(find.text('Foto algo borrosa'), findsOneWidget);

      await tester.tap(find.text('Guardar'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Falta el precio de "Gringa"'), findsOneWidget);
      expect(llamadas.where((l) => l.$2 == '/negocios'), isEmpty);

      // Excluir la gringa y mover el agua a Tacos desde el mismo editor.
      await tester.tap(find.byKey(const ValueKey('menuProducto-Gringa')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Excluir (no guardar)'));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('menuProducto-Agua de horchata')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Mover a Tacos'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Guardar'));
      await tester.pumpAndSettle();
      expect([for (final p in productosGuardados()) '${p['categoria']}/${p['nombre']}'], ['Tacos/Taco de pastor', 'Tacos/Agua de horchata']);
    });

    testWidgets('PDF → mismo borrador; se manda como application/pdf', (tester) async {
      await montar(tester);
      await tester.tap(find.byKey(const ValueKey('importarFoto')));
      await tester.pumpAndSettle();
      expect(find.text('Hasta 10 páginas y 8 MB'), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('origenPdf')));
      await tester.pumpAndSettle();
      final envio = llamadas.where((l) => l.$2 == '/catalogo/leer-foto').single.$3!;
      expect(envio['tipo'], 'application/pdf');
      expect(utf8.decode(base64Decode(envio['imagen'] as String)), '%PDF-1.4 menu');
      expect(find.text('Revisar precio'), findsOneWidget);
      expect(llamadas.where((l) => l.$2 == '/negocios'), isEmpty);
    });

    testWidgets('si la lectura falla, el editor sigue y se captura a mano', (tester) async {
      await montar(tester, fotoStatus: 503);
      await tester.tap(find.byKey(const ValueKey('importarFoto')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const ValueKey('origenFoto')));
      await tester.pumpAndSettle();
      expect(find.textContaining('Puedes seguir capturando a mano'), findsOneWidget);
      await tester.tap(find.byKey(const ValueKey('capturarManual')));
      await tester.pumpAndSettle();
      await tester.enterText(find.widgetWithText(TextField, 'Producto'), 'Quesadilla');
      await tester.enterText(find.widgetWithText(TextField, 'Precio'), '0.01');
      await tester.tap(find.text('Guardar'));
      await tester.pumpAndSettle();
      expect(productosGuardados(), [
        {'nombre': 'Quesadilla', 'precio': '0.01', 'activo': true, 'categoria': null}
      ]);
    });
  });
}

/// Lee los assets del disco de forma síncrona: en testWidgets la E/S real no avanza con el reloj simulado.
class _BundleDeDisco extends CachingAssetBundle {
  @override
  Future<ByteData> load(String key) async => ByteData.sublistView(File(key).readAsBytesSync());
}

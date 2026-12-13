import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mostrador/estado.dart';
import 'package:mostrador/main.dart';
import 'package:mostrador/modelos.dart';
import 'package:mostrador/pantallas/negocios.dart';
import 'package:shared_preferences/shared_preferences.dart';

Map<String, dynamic> negocio(String id, String nombre, {bool protegido = false}) => {
  'id': id,
  'nombre': nombre,
  'tipo': 'por_cantidad',
  'giro': 'general',
  'cobro': 'real',
  'destino': {'modo': 'principal', 'descripcion': 'Cuenta principal del comercio'},
  'activo': true,
  'protegido': protegido,
  'productos': [
    {'id': 'prd_$id', 'nombre': 'Boleto', 'precio': '0.01', 'activo': true},
  ],
};

void main() {
  final llamadas = <(String, String, Map<String, dynamic>?)>[];

  Future<Tienda> tienda() async {
    llamadas.clear();
    SharedPreferences.setMockInitialValues({'token': 'tok', 'url': 'http://x'});
    return Tienda.cargar(
      cliente: MockClient((req) async {
        final cuerpo = req.body.isEmpty ? null : jsonDecode(req.body) as Map<String, dynamic>;
        llamadas.add((req.method, req.url.path, cuerpo));
        final json = switch ((req.method, req.url.path)) {
          ('GET', '/operadores') => {
            'operadores': [
              {'id': 'opr_agente', 'nombre': 'Agente Claude', 'activo': true, 'negocios': ['neg_pizza'], 'protegido': true},
              {'id': 'opr_luis', 'nombre': 'Luis', 'activo': true, 'negocios': ['neg_pizza'], 'protegido': false},
            ],
          },
          ('GET', '/negocios') => {
            'negocios': [negocio('neg_taquilla', 'Taquilla', protegido: true), negocio('neg_pizza', 'Pizza')],
          },
          ('PATCH', '/operadores/opr_agente') => {
            'id': 'opr_agente',
            'nombre': 'Agente Claude',
            'activo': true,
            'negocios': cuerpo!['negocios'],
            'protegido': true,
          },
          ('DELETE', _) => {'eliminado': true},
          ('POST', '/operadores/opr_agente/token') => {
            'operador': {'id': 'opr_agente', 'nombre': 'Agente Claude', 'activo': true, 'negocios': ['neg_pizza'], 'protegido': true},
            'token': 'op_nuevo123',
          },
          _ => <String, dynamic>{},
        };
        return http.Response(jsonEncode(json), 200, headers: {'content-type': 'application/json; charset=utf-8'});
      }),
    );
  }

  Future<void> montar(WidgetTester tester, Widget pantalla) async {
    final t = await tienda();
    await tester.binding.setSurfaceSize(const Size(420, 2400));
    await tester.pumpWidget(TiendaScope(tienda: t, child: MaterialApp(home: pantalla)));
    await tester.pumpAndSettle();
  }

  group('operadores', () {
    testWidgets('editar le agrega negocios al agente sin cambiar su token', (tester) async {
      await montar(tester, const PantallaOperadores());
      await tester.tap(find.text('Agente Claude'));
      await tester.pumpAndSettle();
      expect(find.text('Editar operador'), findsOneWidget);
      await tester.tap(find.widgetWithText(CheckboxListTile, 'Taquilla'));
      await tester.tap(find.text('Guardar'));
      await tester.pumpAndSettle();
      final patch = llamadas.firstWhere((l) => l.$1 == 'PATCH');
      expect(patch.$2, '/operadores/opr_agente');
      expect((patch.$3!['negocios'] as List).toSet(), {'neg_pizza', 'neg_taquilla'});
      expect(find.textContaining('Su token sigue siendo el mismo'), findsOneWidget);
    });

    testWidgets('el protegido no tiene eliminar; el otro sí y pide confirmación', (tester) async {
      await montar(tester, const PantallaOperadores());
      await tester.tap(find.byTooltip('Opciones de Agente Claude'));
      await tester.pumpAndSettle();
      expect(find.text('Regenerar token'), findsOneWidget);
      expect(find.text('Eliminar operador'), findsNothing);
      await tester.tapAt(const Offset(5, 5));
      await tester.pumpAndSettle();
      await tester.tap(find.byTooltip('Opciones de Luis'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Eliminar operador'));
      await tester.pumpAndSettle();
      expect(find.text('¿Eliminar a Luis?'), findsOneWidget);
      await tester.tap(find.text('Eliminar'));
      await tester.pumpAndSettle();
      expect(llamadas.where((l) => l.$1 == 'DELETE').single.$2, '/operadores/opr_luis');
    });

    testWidgets('regenerar token muestra el token nuevo una sola vez', (tester) async {
      await montar(tester, const PantallaOperadores());
      await tester.tap(find.byTooltip('Opciones de Agente Claude'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Regenerar token'));
      await tester.pumpAndSettle();
      expect(find.text('¿Nuevo token para Agente Claude?'), findsOneWidget);
      await tester.tap(find.text('Regenerar'));
      await tester.pumpAndSettle();
      expect(llamadas.any((l) => l.$1 == 'POST' && l.$2 == '/operadores/opr_agente/token'), isTrue);
      expect(find.textContaining('op_nuevo123'), findsWidgets);
    });
  });

  group('eliminar negocio', () {
    testWidgets('pide confirmación y manda DELETE', (tester) async {
      await montar(tester, PantallaEditarNegocio(negocio: Negocio.fromJson(negocio('neg_pizza', 'Pizza'))));
      await tester.ensureVisible(find.byKey(const ValueKey('eliminarNegocio')));
      await tester.tap(find.byKey(const ValueKey('eliminarNegocio')));
      await tester.pumpAndSettle();
      expect(find.text('¿Eliminar Pizza?'), findsOneWidget);
      await tester.tap(find.text('Eliminar'));
      await tester.pumpAndSettle();
      expect(llamadas.where((l) => l.$1 == 'DELETE').single.$2, '/negocios/neg_pizza');
    });

    testWidgets('un negocio protegido no se puede eliminar ni desactivar', (tester) async {
      await montar(
        tester,
        PantallaEditarNegocio(negocio: Negocio.fromJson(negocio('neg_taquilla', 'Taquilla', protegido: true))),
      );
      expect(find.byKey(const ValueKey('eliminarNegocio')), findsNothing);
      expect(find.text('Es parte de la demo: siempre queda activo.'), findsOneWidget);
    });
  });
}

import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mostrador/api.dart';
import 'package:mostrador/dinero.dart';
import 'package:mostrador/estado.dart';
import 'package:mostrador/main.dart';
import 'package:mostrador/modelos.dart';
import 'package:shared_preferences/shared_preferences.dart';

Map<String, dynamic> cobroJson({String estado = 'pendiente', String monto = '245.50'}) => {
      'id': 'cob_1',
      'monto': monto,
      'moneda': 'MXN',
      'concepto': 'Mesa 7 - La Fonda',
      'referencia': 'Mesa 7',
      'estado': estado,
      'alerta': null,
      'proveedor': 'mock',
      'qr': '{"IDC":"abc"}',
      'idPey': 'abc',
      'error': null,
      'creadoEn': '2026-12-04T18:00:00.000Z',
      'actualizadoEn': '2026-12-04T18:00:00.000Z',
      'expiraEn': '2026-12-04T18:10:00.000Z',
      'pagadoEn': estado == 'pagado' ? '2026-12-04T18:01:00.000Z' : null,
      'canceladoEn': null,
      'pagos': [],
    };

void main() {
  group('negocios configurables', () {
    test('lee negocio, cotización y cobro incierto del backend', () {
      final n = Negocio.fromJson({
        'id': 'neg_1',
        'nombre': 'Taquilla Teatro',
        'tipo': 'por_cantidad',
        'cobro': 'solo_cotizacion',
        'destino': {'modo': 'ninguno', 'descripcion': 'Sin cuenta de cobro: solo cotiza', 'verificadoEn': null},
        'activo': true,
        'productos': [
          {'id': 'prd_1', 'nombre': 'Boleto general', 'precio': '80.00', 'activo': true},
          {'id': 'prd_2', 'nombre': 'Viejo', 'precio': '10.00', 'activo': false},
        ],
      });
      expect(n.cobro, ModoCobro.soloCotizacion);
      expect(n.productosActivos.map((p) => p.precio), [8000]);

      final c = Cotizacion.fromJson({
        'id': 'cot_1',
        'negocioId': 'neg_1',
        'negocio': 'Taquilla Teatro',
        'lineas': [
          {'productoId': 'prd_1', 'nombre': 'Boleto general', 'cantidad': 2, 'precioUnitario': '80.00', 'subtotal': '160.00'},
        ],
        'total': '160.00',
        'moneda': 'MXN',
        'concepto': 'Taquilla Teatro: 2 Boleto general',
        'cobro': 'real',
        'creadaEn': '2026-12-05T18:00:00.000Z',
        'venceEn': '2026-12-05T18:10:00.000Z',
        'cobroId': null,
      });
      expect(c.total, 16000);
      expect(c.cobro, ModoCobro.real);
      expect(c.lineas.single.comoLineaCuenta().subtotal, 16000);

      final incierto = Cobro.fromJson({...cobroJson(estado: 'incierto'), 'qr': null});
      expect(incierto.estado, EstadoCobro.incierto);
      expect(incierto.esFinal, isFalse); // se sigue escuchando por si llega el pago
    });

    test('cotizar envía solo productos con cantidad y el servidor decide el total', () async {
      late Map<String, dynamic> enviado;
      final api = MostradorApi(
        url: 'http://x',
        token: 't',
        cliente: MockClient((req) async {
          enviado = jsonDecode(req.body) as Map<String, dynamic>;
          return http.Response(
            jsonEncode({
              'id': 'cot_1',
              'negocioId': 'neg_1',
              'negocio': 'Taquilla',
              'lineas': [],
              'total': '160.00',
              'cobro': 'simulado',
              'venceEn': '2026-12-05T18:10:00.000Z',
            }),
            201,
          );
        }),
      );
      final c = await api.cotizar('neg_1', {'prd_1': 2, 'prd_2': 0});
      expect(enviado, {
        'negocioId': 'neg_1',
        'articulos': [
          {'productoId': 'prd_1', 'cantidad': 2},
        ],
      });
      expect(enviado.containsKey('monto'), isFalse);
      expect(c.total, 16000);
    });
  });

  group('dinero', () {
    test('convierte sin floats', () {
      expect(centavosDe('150'), 15000);
      expect(centavosDe('150.5'), 15050);
      expect(centavosDe('0.01'), 1);
      expect(textoDe(15050), '150.50');
      expect(pesos(124550), '\$1,245.50');
      expect(pesos(100000000), '\$1,000,000.00');
      expect(() => centavosDe('1.234'), throwsFormatException);
      expect(() => centavosDe('-1'), throwsFormatException);
    });
  });

  group('modelos', () {
    test('Cobro.fromJson y suma de la cuenta', () {
      final c = Cobro.fromJson(cobroJson(estado: 'pagado'));
      expect(c.monto, 24550);
      expect(c.estado, EstadoCobro.pagado);
      expect(c.esSimulado, isTrue);
      final mesa = Mesa(id: 'm', nombre: 'Mesa 1')
        ..lineas.add(LineaCuenta(const Producto(id: 'a', nombre: 'Taco', precio: 2200), 3))
        ..lineas.add(LineaCuenta(const Producto(id: 'b', nombre: 'Agua', precio: 3550), 1));
      expect(mesa.total, 10150);
      expect(mesa.concepto('Un negocio con nombre larguísimo de verdad').length, lessThanOrEqualTo(40));
    });
  });

  group('MostradorApi', () {
    test('crea un cobro con token y monto string', () async {
      late http.Request recibida;
      final api = MostradorApi(
        url: 'http://x/',
        token: 'tok',
        cliente: MockClient((req) async {
          recibida = req;
          return http.Response(jsonEncode(cobroJson()), 201, headers: {'content-type': 'application/json'});
        }),
      );
      final c = await api.crearCobro(monto: '245.50', concepto: 'Mesa 7 - La Fonda', referencia: 'Mesa 7');
      expect(c.id, 'cob_1');
      expect(recibida.url.toString(), 'http://x/charges');
      expect(recibida.headers['Authorization'], 'Bearer tok');
      expect(jsonDecode(recibida.body), {'monto': '245.50', 'concepto': 'Mesa 7 - La Fonda', 'referencia': 'Mesa 7'});
    });

    test('traduce errores del backend con el cobro en error', () async {
      final api = MostradorApi(
        url: 'http://x',
        token: 'tok',
        cliente: MockClient((_) async => http.Response(
              jsonEncode({
                'error': {'codigo': 'CODI_NO_HABILITADO', 'mensaje': 'Tu API key de pey no tiene CoDi habilitado.'},
                'cobro': cobroJson(estado: 'error'),
              }),
              422,
            )),
      );
      await expectLater(
        api.crearCobro(monto: '1.00', concepto: 'x'),
        throwsA(isA<ApiException>()
            .having((e) => e.codigo, 'codigo', 'CODI_NO_HABILITADO')
            .having((e) => e.cobro?.estado, 'estado', EstadoCobro.error)),
      );
    });

    test('sin conexión da un mensaje claro', () async {
      final api = MostradorApi(url: 'http://x', token: 't', cliente: MockClient((_) async => throw Exception('red')));
      await expectLater(api.obtener('cob_1'), throwsA(isA<ApiException>().having((e) => e.codigo, 'c', 'SIN_CONEXION')));
    });
  });

  group('pantallas', () {
    testWidgets('mesas -> cuenta: agregar consumos suma el total', (tester) async {
      SharedPreferences.setMockInitialValues({'token': 'tok', 'url': 'http://x'});
      final tienda = await Tienda.cargar();
      await tester.binding.setSurfaceSize(const Size(420, 900));
      await tester.pumpWidget(MostradorApp(tienda: tienda));
      await tester.pumpAndSettle();

      expect(find.text('Mesa 1'), findsOneWidget);
      expect(find.text('Para llevar'), findsOneWidget);

      await tester.tap(find.text('Mesa 1'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Taco al pastor').first);
      await tester.tap(find.text('Taco al pastor').first);
      await tester.pump();
      expect(find.text('Cobrar \$44.00'), findsOneWidget);

      DefaultTabController.of(tester.element(find.text('Taco al pastor').first)).animateTo(2); // Bebidas
      await tester.pumpAndSettle();
      await tester.tap(find.text('Agua de horchata'));
      await tester.pump();
      expect(find.text('Cobrar \$79.00'), findsOneWidget);
      expect(tienda.mesa('mesa-1').total, 7900);
    });
  });
}

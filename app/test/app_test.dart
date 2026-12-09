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
import 'package:mostrador/pantallas/inicio.dart';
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
    test('Cobro.fromJson, giro y límites de /yo', () {
      final c = Cobro.fromJson(cobroJson(estado: 'pagado'));
      expect(c.monto, 24550);
      expect(c.estado, EstadoCobro.pagado);
      expect(c.esSimulado, isTrue);
      expect(giroDe('reposteria').referencia, 'Pedido');
      expect(giroDe('inventado'), Giro.general);
      expect(Giro.taquilla.articulos(2), '2 boletos');
      final yo = Yo.fromJson({
        'rol': 'operador',
        'nombre': 'Operador de prueba',
        'limites': {'maxCobro': '1.00', 'cobrosActivos': false},
      });
      expect(yo.esAdmin, isFalse);
      expect(yo.maxCobro, 100);
      expect(yo.cobrosActivos, isFalse);
    });

    test('entrada de monto tolera comas y signo', () {
      expect(centavosDeEntrada('1,350.5'), 135050);
      expect(centavosDeEntrada(r'$ 0.01'), 1);
      expect(centavosDeEntrada('0'), isNull);
      expect(centavosDeEntrada('1.234'), isNull);
      expect(centavosDeEntrada(''), isNull);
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

  group('pantalla Cobrar', () {
    Map<String, dynamic> negocioJson({String giro = 'reposteria', String cobro = 'real'}) => {
          'id': 'neg_1',
          'nombre': 'Dulce Temporada',
          'tipo': 'por_cantidad',
          'giro': giro,
          'cobro': cobro,
          'destino': {'modo': 'principal', 'descripcion': 'Cuenta principal del comercio', 'verificadoEn': null},
          'activo': true,
          'productos': [],
        };

    /// Backend simulado para un operador: tope $1.00. Registra las peticiones.
    Future<(Tienda, List<http.Request>)> montar(WidgetTester tester, {bool cobrosActivos = true}) async {
      final pedidas = <http.Request>[];
      SharedPreferences.setMockInitialValues({'token': 'op_x', 'url': 'http://x'});
      final tienda = await Tienda.cargar(
        cliente: MockClient((req) async {
          pedidas.add(req);
          final cuerpo = switch (req.url.path) {
            '/yo' => {
                'rol': 'operador',
                'nombre': 'Operador de prueba',
                'negocios': 1,
                'limites': {'maxCobro': '1.00', 'cobrosActivos': cobrosActivos},
              },
            '/negocios' => {
                'negocios': [negocioJson()]
              },
            _ => {'error': {'codigo': 'X', 'mensaje': 'no simulado'}},
          };
          return http.Response(jsonEncode(cuerpo), cuerpo.containsKey('error') ? 500 : 200,
              headers: {'content-type': 'application/json; charset=utf-8'});
        }),
      );
      await tester.binding.setSurfaceSize(const Size(420, 900));
      await tester.pumpWidget(MostradorApp(tienda: tienda));
      await tester.pumpAndSettle();
      return (tienda, pedidas);
    }

    testWidgets('operador: palabras del giro, sin administración y botón con el monto', (tester) async {
      await montar(tester);
      expect(find.text('Dulce Temporada'), findsOneWidget);
      expect(find.text('Pedido (opcional)'), findsOneWidget);
      expect(find.byTooltip('Negocios'), findsNothing); // solo el dueño administra
      expect(find.text('Escribe el monto'), findsOneWidget);

      await tester.enterText(find.byKey(const Key('monto')), '0.01');
      await tester.pump();
      expect(find.text('Confirmar y cobrar \$0.01'), findsOneWidget);
      expect(tester.widget<FilledButton>(find.byKey(const Key('cobrar'))).onPressed, isNotNull);

      await tester.enterText(find.byKey(const Key('monto')), '5');
      await tester.pump();
      expect(find.text('Supera el tope por cobro de \$1.00'), findsOneWidget);
      expect(tester.widget<FilledButton>(find.byKey(const Key('cobrar'))).onPressed, isNull);
    });

    testWidgets('con cobros pausados avisa y no deja cobrar', (tester) async {
      await montar(tester, cobrosActivos: false);
      expect(find.textContaining('pausados'), findsOneWidget);
      await tester.enterText(find.byKey(const Key('monto')), '0.01');
      await tester.pump();
      expect(tester.widget<FilledButton>(find.byKey(const Key('cobrar'))).onPressed, isNull);
    });
  });
}

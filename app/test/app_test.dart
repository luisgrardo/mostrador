import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mostrador/api.dart';
import 'package:mostrador/dinero.dart';
import 'package:mostrador/estado.dart';
import 'package:mostrador/main.dart';
import 'package:mostrador/mascota.dart';
import 'package:mostrador/modelos.dart';
import 'package:mostrador/pantallas/cobro.dart';
import 'package:mostrador/pantallas/historial.dart';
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

  group('inicio: lista de negocios', () {
    Future<void> montar(WidgetTester tester, {required String rol}) async {
      SharedPreferences.setMockInitialValues({'token': 'tok', 'url': 'http://x'});
      final tienda = await Tienda.cargar(
        cliente: MockClient((req) async {
          final cuerpo = switch (req.url.path) {
            '/yo' => {
                'rol': rol,
                'nombre': rol == 'admin' ? 'Administrador' : 'Operador de prueba',
                'limites': {'maxCobro': '1.00', 'cobrosActivos': true},
              },
            '/negocios' => {
                'negocios': [
                  {
                    'id': 'neg_1',
                    'nombre': 'Dulce Temporada',
                    'tipo': 'por_cantidad',
                    'giro': 'reposteria',
                    'cobro': 'real',
                    'destino': {'modo': 'principal', 'descripcion': 'Cuenta principal del comercio', 'verificadoEn': null},
                    'activo': true,
                    'productos': [
                      {'id': 'prd_1', 'nombre': 'Concha', 'precio': '0.01', 'activo': true},
                    ],
                  }
                ]
              },
            _ => <String, dynamic>{},
          };
          return http.Response(jsonEncode(cuerpo), 200, headers: {'content-type': 'application/json; charset=utf-8'});
        }),
      );
      await tester.binding.setSurfaceSize(const Size(420, 900));
      await tester.pumpWidget(MostradorApp(tienda: tienda));
      await tester.pumpAndSettle();
    }

    testWidgets('el dueño ve sus negocios y puede crear y configurar', (tester) async {
      await montar(tester, rol: 'admin');
      expect(find.text('Dulce Temporada'), findsOneWidget);
      expect(find.text('Nuevo negocio'), findsOneWidget);
      expect(find.byTooltip('Configurar'), findsOneWidget);
      expect(find.byTooltip('Quién puede cobrar'), findsOneWidget);
    });

    testWidgets('el operador solo ve y cobra; sin alta ni edición', (tester) async {
      await montar(tester, rol: 'operador');
      expect(find.text('Dulce Temporada'), findsOneWidget);
      expect(find.text('Nuevo negocio'), findsNothing);
      expect(find.byTooltip('Configurar'), findsNothing);
      expect(find.byTooltip('Quién puede cobrar'), findsNothing);
      expect(find.byTooltip('Ajustes'), findsOneWidget);
    });

    testWidgets('la barra inferior lleva a Cobros y Ajustes; el inicio muestra la mascota', (tester) async {
      await montar(tester, rol: 'admin');
      expect(find.byType(Mascota), findsOneWidget);
      expect(find.text('QR en mostrador'), findsOneWidget);
      await tester.tap(find.text('Cobros'));
      await tester.pumpAndSettle();
      expect(find.widgetWithText(AppBar, 'Cobros'), findsOneWidget);
      await tester.tap(find.text('Ajustes'));
      await tester.pumpAndSettle();
      expect(find.widgetWithText(AppBar, 'Ajustes'), findsOneWidget);
      expect(find.text('Guardar'), findsOneWidget);
      await tester.tap(find.text('Negocios'));
      await tester.pumpAndSettle();
      expect(find.text('Dulce Temporada'), findsOneWidget);
    });

    testWidgets('la mascota se dibuja en todas sus poses', (tester) async {
      await tester.pumpWidget(MaterialApp(
        home: Scaffold(body: Wrap(children: [for (final p in Pose.values) Mascota(pose: p, alto: 80)])),
      ));
      expect(find.byType(Mascota), findsNWidgets(Pose.values.length));
      expect(tester.takeException(), isNull);
    });
  });

  group('liga de pago', () {
    test('lee canal y liga; el texto para compartir lleva monto, negocio y referencia', () {
      final c = Cobro.fromJson({
        ...cobroJson(monto: '0.01'),
        'canal': 'liga',
        'qr': null,
        'liga': 'https://app.pey.mx/payment-link/01LIGA',
        'referencia': 'Pedido 12',
      });
      expect(c.esLiga, isTrue);
      expect(textoLiga(c, 'Dulce Temporada'),
          'Hola, te comparto la liga para pagar \$0.01 en Dulce Temporada (Pedido 12): https://app.pey.mx/payment-link/01LIGA');
      // Cobros viejos sin canal son QR.
      expect(Cobro.fromJson(cobroJson()).esLiga, isFalse);
    });

    test('confirmar por liga manda el canal; por QR no manda cuerpo', () async {
      final cuerpos = <String>[];
      final api = MostradorApi(
        url: 'http://x',
        token: 't',
        cliente: MockClient((req) async {
          cuerpos.add(req.body);
          return http.Response(jsonEncode({'cobro': cobroJson(), 'repetido': false}), 201);
        }),
      );
      await api.confirmar('cot_1', canal: 'liga');
      await api.confirmar('cot_2');
      expect(cuerpos, ['{"canal":"liga"}', '']);
    });
  });

  group('resumen del día', () {
    final json = {
      'fecha': '2026-12-09',
      'zona': 'America/Mexico_City',
      'pagado': {'total': '0.06', 'cobros': 2},
      'pendiente': {'total': '0.02', 'cobros': 1},
      'porPersona': [
        {'id': 'admin', 'nombre': 'Dueño', 'pagado': {'total': '0.05', 'cobros': 1}, 'pendiente': {'total': '0.00', 'cobros': 0}},
        {'id': 'opr_1', 'nombre': 'Operador de prueba', 'pagado': {'total': '0.01', 'cobros': 1}, 'pendiente': {'total': '0.02', 'cobros': 1}},
      ],
      'porNegocio': [],
    };

    test('lee los totales del servidor en centavos', () {
      final r = ResumenDia.fromJson(json);
      expect(r.total.pagado, 6);
      expect(r.total.pendientes, 1);
      expect(r.porPersona.map((p) => p.nombre), ['Dueño', 'Operador de prueba']);
      expect(fechaCorta('2026-12-09'), '9 dic');
    });

    testWidgets('la tarjeta muestra hoy y abre el detalle por persona', (tester) async {
      await tester.pumpWidget(MaterialApp(home: Scaffold(body: TarjetaHoy(resumen: ResumenDia.fromJson(json)))));
      expect(find.text('Hoy · 9 dic'), findsOneWidget);
      expect(find.text('\$0.06 cobrado'), findsOneWidget);
      expect(find.text('2 pagos · 1 pendiente (\$0.02)'), findsOneWidget);
      await tester.tap(find.text('Ver detalle ›'));
      await tester.pumpAndSettle();
      expect(find.text('Operador de prueba'), findsOneWidget);
      expect(find.text('QUIÉN COBRÓ'), findsOneWidget);
    });
  });
}

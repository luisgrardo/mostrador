import 'dart:async';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mostrador/impresora.dart';

int buscar(List<int> b, List<int> patron) {
  for (var i = 0; i + patron.length <= b.length; i++) {
    var ok = true;
    for (var j = 0; j < patron.length && ok; j++) {
      ok = b[i + j] == patron[j];
    }
    if (ok) return i;
  }
  return -1;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('ticket ESC/POS', () {
    final bytes = TicketQr.construir(
      qr: '0001CODI-PRUEBA-0123456789',
      monto: r'$0.01',
      negocio: 'Taquería Ñandú',
      referencia: '12',
      etiquetaReferencia: 'Pedido',
      fecha: DateTime(2026, 12, 13, 18, 30),
    );

    test('inicializa, centra y corta el papel', () {
      expect(bytes.sublist(0, 2), [0x1B, 0x40]);
      expect(buscar(bytes, [0x1B, 0x61, 1]), greaterThan(0));
      expect(bytes.sublist(bytes.length - 4), [0x1D, 0x56, 0x42, 0]);
    });

    test('el QR va como imagen ráster cuadrada que cabe en 80 mm y tiene puntos negros', () {
      final i = buscar(bytes, [0x1D, 0x76, 0x30, 0]);
      expect(i, greaterThan(0));
      final bytesFila = bytes[i + 4] | bytes[i + 5] << 8;
      final alto = bytes[i + 6] | bytes[i + 7] << 8;
      expect(bytesFila * 8, lessThanOrEqualTo(576));
      expect((alto + 7) ~/ 8, bytesFila);
      final imagen = bytes.sublist(i + 8, i + 8 + bytesFila * alto);
      expect(imagen.where((b) => b != 0), isNotEmpty);
      expect(imagen.sublist(0, bytesFila).every((b) => b == 0), isTrue, reason: 'la primera fila es margen blanco');
    });

    test('quita acentos y signos que la térmica no sabe imprimir', () {
      final texto = String.fromCharCodes(bytes.where((b) => b >= 0x20 && b < 0x7F));
      expect(texto, contains('Taqueria Nandu'));
      expect(texto, contains(r'$0.01'));
      expect(texto, contains('Pedido: 12'));
      expect(texto, contains('13/12/2026 18:30'));
      expect(bytes.every((b) => b < 0x100), isTrue);
    });
  });

  group('impresora', () {
    const canal = MethodChannel('mx.mostrador/impresora');
    final mensajero = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    tearDown(() => mensajero.setMockMethodCallHandler(canal, null));

    test('manda los bytes por el canal nativo', () async {
      Uint8List? recibidos;
      mensajero.setMockMethodCallHandler(canal, (llamada) async {
        expect(llamada.method, 'imprimir');
        recibidos = (llamada.arguments as Map)['bytes'] as Uint8List;
        return null;
      });
      await Impresora.imprimir(Uint8List.fromList([1, 2, 3]));
      expect(recibidos, [1, 2, 3]);
    });

    test('por red manda los bytes tal cual a IP:puerto sin tocar el canal USB', () async {
      mensajero.setMockMethodCallHandler(canal, (_) async => fail('no debe usar USB'));
      final servidor = await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
      final recibido = Completer<List<int>>();
      servidor.listen((c) async {
        final todo = <int>[];
        await c.forEach(todo.addAll);
        recibido.complete(todo);
      });
      await Impresora.imprimir(Uint8List.fromList([0x1B, 0x40, 65]), red: '127.0.0.1:${servidor.port}');
      expect(await recibido.future.timeout(const Duration(seconds: 5)), [0x1B, 0x40, 65]);
      await servidor.close();
    });

    test('por red: formato inválido o nadie escuchando dan mensajes claros', () async {
      await expectLater(Impresora.imprimir(Uint8List(1), red: '192.168.1.74:abc'),
          throwsA(isA<ErrorImpresora>().having((e) => e.mensaje, 'mensaje', contains('IP:puerto'))));
      final libre = await ServerSocket.bind(InternetAddress.loopbackIPv4, 0);
      final puerto = libre.port;
      await libre.close();
      await expectLater(Impresora.imprimir(Uint8List(1), red: '127.0.0.1:$puerto'),
          throwsA(isA<ErrorImpresora>().having((e) => e.mensaje, 'mensaje', contains('mismo Wi-Fi'))));
    });

    test('sin impresora conectada da un mensaje claro', () async {
      mensajero.setMockMethodCallHandler(canal, (_) async => throw PlatformException(code: 'SIN_IMPRESORA'));
      expect(
        () => Impresora.imprimir(Uint8List(1)),
        throwsA(isA<ErrorImpresora>().having((e) => e.mensaje, 'mensaje', contains('Ajustes'))),
      );
    });
  });
}

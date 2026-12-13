import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/services.dart';
import 'package:intl/intl.dart';
import 'package:qr/qr.dart';

/// Ticket ESC/POS para impresoras térmicas de 80 mm (576 puntos de ancho).
/// El QR va como imagen ráster (GS v 0), que aceptan todas las ESC/POS,
/// en lugar del comando de QR nativo, que no todas soportan.
class TicketQr {
  static const _anchoPuntos = 576;

  /// Bytes listos para mandar a la impresora.
  static Uint8List construir({
    required String qr,
    required String monto,
    String? negocio,
    String? referencia,
    String etiquetaReferencia = 'Referencia',
    DateTime? fecha,
  }) {
    final b = BytesBuilder();
    void cmd(List<int> c) => b.add(c);
    void texto(String s) => b.add(_ascii('$s\n'));

    cmd([0x1B, 0x40]); // inicializa
    cmd([0x1B, 0x61, 1]); // centrado
    if (negocio != null && negocio.isNotEmpty) {
      cmd([0x1B, 0x45, 1]);
      texto(negocio);
      cmd([0x1B, 0x45, 0]);
    }
    cmd([0x1D, 0x21, 0x11]); // doble alto y ancho
    texto(monto);
    cmd([0x1D, 0x21, 0]);
    texto('');
    b.add(_rasterQr(qr));
    texto('');
    texto('Escanea con la app de tu banco (CoDi)');
    if (referencia != null && referencia.isNotEmpty) texto('$etiquetaReferencia: $referencia');
    texto(DateFormat('dd/MM/yyyy HH:mm').format(fecha ?? DateTime.now()));
    texto('Mostrador');
    cmd([0x1B, 0x64, 4]); // avanza 4 líneas
    cmd([0x1D, 0x56, 0x42, 0]); // corte parcial
    return b.toBytes();
  }

  /// QR como imagen de 1 bit: cada módulo se dibuja como un cuadro de [escala] puntos.
  static Uint8List _rasterQr(String datos) {
    final img = QrImage(QrCode.fromData(data: datos, errorCorrectLevel: QrErrorCorrectLevel.M));
    const margen = 4; // zona blanca en módulos
    final modulos = img.moduleCount + margen * 2;
    final escala = (_anchoPuntos * 0.7 ~/ modulos).clamp(2, 12);
    final lado = modulos * escala;
    final bytesFila = (lado + 7) ~/ 8;
    final datosImg = Uint8List(bytesFila * lado);
    for (var y = 0; y < lado; y++) {
      final fila = y ~/ escala - margen;
      for (var x = 0; x < lado; x++) {
        final col = x ~/ escala - margen;
        final negro = fila >= 0 && col >= 0 && fila < img.moduleCount && col < img.moduleCount && img.isDark(fila, col);
        if (negro) datosImg[y * bytesFila + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
    return Uint8List.fromList([
      0x1D, 0x76, 0x30, 0, //
      bytesFila & 0xFF, bytesFila >> 8, lado & 0xFF, lado >> 8,
      ...datosImg,
    ]);
  }

  /// Las térmicas genéricas no comparten página de códigos: se quitan acentos y signos.
  static List<int> _ascii(String s) {
    const mapa = {'á': 'a', 'é': 'e', 'í': 'i', 'ó': 'o', 'ú': 'u', 'ü': 'u', 'ñ': 'n', 'Á': 'A', 'É': 'E', 'Í': 'I', 'Ó': 'O', 'Ú': 'U', 'Ü': 'U', 'Ñ': 'N', '¡': '', '¿': '', '·': '-', '—': '-', '–': '-'};
    final sb = StringBuffer();
    for (final r in s.runes) {
      final c = String.fromCharCode(r);
      sb.write(mapa[c] ?? (r < 128 ? c : '?'));
    }
    return sb.toString().codeUnits;
  }
}

/// Error de impresión con un mensaje para el operador.
class ErrorImpresora implements Exception {
  final String mensaje;
  ErrorImpresora(this.mensaje);
  @override
  String toString() => mensaje;
}

/// Manda bytes a la impresora térmica: por red (TCP, RAW) o por USB (OTG) al celular.
class Impresora {
  static const canal = MethodChannel('mx.mostrador/impresora');

  /// [red]: "IP:puerto" de una impresora de red (o el puente de la laptop); vacío usa USB.
  static Future<void> imprimir(Uint8List bytes, {String red = ''}) async {
    if (red.trim().isNotEmpty) return _porRed(bytes, red.trim());
    try {
      await canal.invokeMethod<void>('imprimir', {'bytes': bytes});
    } on PlatformException catch (e) {
      throw ErrorImpresora(switch (e.code) {
        'SIN_IMPRESORA' => 'No hay impresora configurada. En Ajustes → Impresora de tickets escribe la IP de la impresora de red, o conéctala por USB con un cable OTG.',
        'SIN_PERMISO' => 'Android no dio permiso para usar la impresora. Vuelve a intentarlo y acepta el aviso.',
        _ => 'No se pudo imprimir: ${e.message ?? e.code}',
      });
    } on MissingPluginException {
      throw ErrorImpresora('Imprimir solo funciona en Android.');
    }
  }

  static Future<void> _porRed(Uint8List bytes, String red) async {
    final partes = red.split(':');
    final host = partes.first;
    final puerto = partes.length > 1 ? int.tryParse(partes[1]) : 9100;
    if (host.isEmpty || puerto == null) throw ErrorImpresora('La impresora de red debe ser IP:puerto, por ejemplo 192.168.1.74:9101.');
    Socket? s;
    try {
      s = await Socket.connect(host, puerto, timeout: const Duration(seconds: 5));
      s.add(bytes);
      await s.flush();
    } on SocketException {
      throw ErrorImpresora('No hay respuesta de la impresora en $host:$puerto. Revisa que esté encendida y en el mismo Wi-Fi.');
    } finally {
      await s?.close();
    }
  }
}

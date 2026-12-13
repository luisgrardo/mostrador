import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;

import 'modelos.dart';

class ApiException implements Exception {
  final int status;
  final String codigo;
  final String mensaje;
  /// Cobro que quedó en estado error (si el backend lo devolvió).
  final Cobro? cobro;
  const ApiException(this.status, this.codigo, this.mensaje, {this.cobro});
  @override
  String toString() => mensaje;
}

/// Cliente del backend de Mostrador. La app nunca ve la API key de pey: solo el token de Mostrador.
class MostradorApi {
  final Uri base;
  final String token;
  final http.Client _http;

  MostradorApi({required String url, required this.token, http.Client? cliente})
      : base = Uri.parse(url.endsWith('/') ? url.substring(0, url.length - 1) : url),
        _http = cliente ?? http.Client();

  Map<String, String> get _headers => {
        'Authorization': 'Bearer $token',
        'Accept': 'application/json',
        'Content-Type': 'application/json',
      };

  Uri _uri(String ruta, [Map<String, String>? query]) =>
      base.replace(path: '${base.path}$ruta', queryParameters: query);

  Future<Map<String, dynamic>> _llamar(String metodo, String ruta,
      {Object? cuerpo, Map<String, String>? query, Duration espera = const Duration(seconds: 20)}) async {
    final req = http.Request(metodo, _uri(ruta, query))..headers.addAll(_headers);
    if (cuerpo != null) req.body = jsonEncode(cuerpo);
    http.Response res;
    try {
      res = await http.Response.fromStream(await _http.send(req).timeout(espera));
    } on TimeoutException {
      throw const ApiException(0, 'SIN_RESPUESTA', 'El servidor de Mostrador no respondió. Revisa la conexión.');
    } catch (_) {
      throw ApiException(0, 'SIN_CONEXION', 'No se pudo conectar con $base. Revisa la URL en Ajustes y tu internet.');
    }
    Map<String, dynamic>? json;
    try {
      json = jsonDecode(utf8.decode(res.bodyBytes)) as Map<String, dynamic>;
    } catch (_) {}
    if (res.statusCode >= 400) {
      final err = json?['error'] as Map<String, dynamic>?;
      final cobro = json?['cobro'];
      throw ApiException(
        res.statusCode,
        (err?['codigo'] as String?) ?? 'ERROR_HTTP',
        (err?['mensaje'] as String?) ?? 'Error del servidor (HTTP ${res.statusCode})',
        cobro: cobro is Map<String, dynamic> ? Cobro.fromJson(cobro) : null,
      );
    }
    return json ?? {};
  }

  Future<Map<String, dynamic>> salud() => _llamar('GET', '/health');

  /// Rol (dueño u operador) y límites vigentes: tope por cobro y si hay cobros activos.
  Future<Yo> yo() async => Yo.fromJson(await _llamar('GET', '/yo'));

  Future<Cobro> crearCobro({required String monto, required String concepto, String? referencia}) async =>
      Cobro.fromJson(await _llamar('POST', '/charges', cuerpo: {
        'monto': monto,
        'concepto': concepto,
        if (referencia != null && referencia.isNotEmpty) 'referencia': referencia,
      }));

  Future<Cobro> obtener(String id) async => Cobro.fromJson(await _llamar('GET', '/charges/${Uri.encodeComponent(id)}'));

  Future<Cobro> cancelar(String id) async =>
      Cobro.fromJson(await _llamar('POST', '/charges/${Uri.encodeComponent(id)}/cancel'));

  Future<List<Cobro>> listar({String? estado, int limite = 50}) async {
    final j = await _llamar('GET', '/charges', query: {'limite': '$limite', if (estado != null) 'estado': estado});
    return (j['cobros'] as List).map((c) => Cobro.fromJson(c as Map<String, dynamic>)).toList();
  }

  /// Resumen de hoy (o de [fecha] AAAA-MM-DD) calculado por el servidor. El operador ve solo lo suyo.
  Future<ResumenDia> resumenDia({String? fecha}) async =>
      ResumenDia.fromJson(await _llamar('GET', '/resumen', query: fecha == null ? null : {'fecha': fecha}));

  // ---------- negocios configurables ----------

  Future<List<Negocio>> listarNegocios() async {
    final j = await _llamar('GET', '/negocios');
    return (j['negocios'] as List).map((n) => Negocio.fromJson(n as Map<String, dynamic>)).toList();
  }

  Map<String, dynamic> _destino(String modo, String? bankAccountId) =>
      {'modo': modo, if (modo == 'cuenta') 'bankAccountId': bankAccountId};

  Future<Negocio> crearNegocio({
    required String nombre,
    Giro giro = Giro.general,
    required String destino,
    String? bankAccountId,
    required List<ProductoNegocio> productos,
  }) async =>
      Negocio.fromJson(await _llamar('POST', '/negocios', cuerpo: {
        'nombre': nombre,
        'giro': giro.name,
        'destino': _destino(destino, bankAccountId),
        'productos': productos.map((p) => p.toJson()).toList(),
      }));

  Future<Negocio> actualizarNegocio(String id,
          {String? nombre, Giro? giro, bool? activo, String? destino, String? bankAccountId}) async =>
      Negocio.fromJson(await _llamar('PUT', '/negocios/${Uri.encodeComponent(id)}', cuerpo: {
        if (nombre != null) 'nombre': nombre,
        if (giro != null) 'giro': giro.name,
        if (activo != null) 'activo': activo,
        if (destino != null) 'destino': _destino(destino, bankAccountId),
      }));

  Future<Negocio> guardarProductos(String id, List<ProductoNegocio> productos) async =>
      Negocio.fromJson(await _llamar('PUT', '/negocios/${Uri.encodeComponent(id)}/productos',
          cuerpo: {'productos': productos.map((p) => p.toJson()).toList()}));

  /// Lee la foto de un menú con la IA del backend (solo el dueño). Devuelve un borrador: no guarda nada.
  Future<BorradorCatalogo> leerFotoMenu(Uint8List imagen, String tipo) async => BorradorCatalogo.deLectura(
        await _llamar('POST', '/catalogo/leer-foto',
            cuerpo: {'imagen': base64Encode(imagen), 'tipo': tipo}, espera: const Duration(seconds: 120)),
      );

  /// El backend calcula el total con su catálogo. No genera QR.
  Future<Cotizacion> cotizar(String negocioId, Map<String, int> cantidades) async =>
      Cotizacion.fromJson(await _llamar('POST', '/cotizaciones', cuerpo: {
        'negocioId': negocioId,
        'articulos': [
          for (final e in cantidades.entries)
            if (e.value > 0) {'productoId': e.key, 'cantidad': e.value},
        ],
      }));

  /// Monto libre que dicta el operador; el servidor valida el tope y decide la cuenta.
  Future<Cotizacion> cotizarMonto(String negocioId, String monto, {String? referencia, String? detalle}) async =>
      Cotizacion.fromJson(await _llamar('POST', '/cotizaciones', cuerpo: {
        'negocioId': negocioId,
        'monto': monto,
        if (referencia != null && referencia.trim().isNotEmpty) 'referencia': referencia.trim(),
        if (detalle != null && detalle.trim().isNotEmpty) 'detalle': detalle.trim(),
      }));

  /// Genera el QR una sola vez por cotización; repetir devuelve el mismo cobro.
  /// canal 'liga': liga de pago de pey para enviar (p. ej. por WhatsApp) en lugar del QR.
  Future<({Cobro cobro, bool repetido})> confirmar(String cotizacionId, {String canal = 'qr'}) async {
    final j = await _llamar('POST', '/cotizaciones/${Uri.encodeComponent(cotizacionId)}/confirmar',
        cuerpo: canal == 'qr' ? null : {'canal': canal});
    return (cobro: Cobro.fromJson(j['cobro'] as Map<String, dynamic>), repetido: j['repetido'] as bool);
  }

  Future<List<Operador>> listarOperadores() async {
    final j = await _llamar('GET', '/operadores');
    return (j['operadores'] as List).map((o) => Operador.fromJson(o as Map<String, dynamic>)).toList();
  }

  /// El token se muestra una sola vez: el backend solo guarda su hash.
  Future<({Operador operador, String token})> crearOperador(String nombre, List<String> negocios) async {
    final j = await _llamar('POST', '/operadores', cuerpo: {'nombre': nombre, 'negocios': negocios});
    return (operador: Operador.fromJson(j['operador'] as Map<String, dynamic>), token: j['token'] as String);
  }

  /// Cambia nombre y negocios; el token del operador no cambia.
  Future<Operador> editarOperador(String id, {String? nombre, List<String>? negocios}) async =>
      Operador.fromJson(await _llamar('PATCH', '/operadores/${Uri.encodeComponent(id)}', cuerpo: {
        if (nombre != null) 'nombre': nombre,
        if (negocios != null) 'negocios': negocios,
      }));

  /// Token nuevo para el mismo operador (se muestra una sola vez); el anterior deja de servir.
  Future<({Operador operador, String token})> regenerarToken(String id) async {
    final j = await _llamar('POST', '/operadores/${Uri.encodeComponent(id)}/token');
    return (operador: Operador.fromJson(j['operador'] as Map<String, dynamic>), token: j['token'] as String);
  }

  /// Revoca su token y lo quita de la lista; sus cobros pasados se conservan.
  Future<void> eliminarOperador(String id) => _llamar('DELETE', '/operadores/${Uri.encodeComponent(id)}');

  /// El negocio deja de aparecer en la app, el MCP y los operadores; sus cobros pasados se conservan.
  Future<void> eliminarNegocio(String id) => _llamar('DELETE', '/negocios/${Uri.encodeComponent(id)}');

  /// Solo backend en modo mock: simula que el cliente pagó.
  Future<void> simularPago(String id) => _llamar('POST', '/dev/mock/pay/${Uri.encodeComponent(id)}');

  /// Cambios en tiempo real de un cobro. En Android usa SSE (GET /events);
  /// en web (vista previa) consulta cada 2 s porque el navegador no permite headers en EventSource.
  Stream<Cobro> seguir(String id) {
    late StreamController<Cobro> ctrl;
    var activo = true;
    http.Client? cliente;

    Future<void> sondeo() async {
      while (activo) {
        try {
          ctrl.add(await obtener(id));
        } catch (_) {}
        await Future<void>.delayed(const Duration(seconds: 2));
      }
    }

    Future<void> sse() async {
      while (activo) {
        cliente = http.Client();
        try {
          final req = http.Request('GET', _uri('/events', {'cobroId': id}))
            ..headers.addAll({'Authorization': 'Bearer $token', 'Accept': 'text/event-stream'});
          final res = await cliente!.send(req);
          if (res.statusCode != 200) throw Exception('SSE HTTP ${res.statusCode}');
          var datos = StringBuffer();
          await for (final linea in res.stream.transform(utf8.decoder).transform(const LineSplitter())) {
            if (!activo) break;
            if (linea.startsWith('data:')) {
              datos.write(linea.substring(5).trimLeft());
            } else if (linea.isEmpty && datos.isNotEmpty) {
              ctrl.add(Cobro.fromJson(jsonDecode(datos.toString()) as Map<String, dynamic>));
              datos = StringBuffer();
            }
          }
        } catch (_) {
          // Si se cae la conexión, consultamos una vez para no perder un cambio y reconectamos.
          if (activo) {
            try {
              ctrl.add(await obtener(id));
            } catch (_) {}
          }
        } finally {
          cliente?.close();
        }
        if (activo) await Future<void>.delayed(const Duration(seconds: 2));
      }
    }

    ctrl = StreamController<Cobro>(
      onListen: () => kIsWeb ? sondeo() : sse(),
      onCancel: () {
        activo = false;
        cliente?.close();
      },
    );
    return ctrl.stream;
  }
}

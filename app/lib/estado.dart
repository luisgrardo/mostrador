import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

import 'api.dart';
import 'modelos.dart';

/// Estado de la app: conexión con el backend, último negocio usado y recibos de cobros pagados.
/// Todo lo de negocio (catálogo, cuentas, permisos) vive en el servidor.
class Tienda extends ChangeNotifier {
  final SharedPreferences _prefs;
  final http.Client? _cliente;
  Tienda._(this._prefs, this._cliente);

  static const _kUrl = 'url';
  static const _kToken = 'token';
  static const _kNegocio = 'negocio_actual';

  static String get urlPorOmision => kIsWeb ? 'http://localhost:8080' : 'http://10.0.2.2:8080';

  /// Valores precargados al compilar (`--dart-define=MOSTRADOR_URL=...` y `--dart-define=MOSTRADOR_TOKEN=...`),
  /// para que la app abra lista en las pruebas cerradas. No se escriben en el código: llegan del comando
  /// de compilación. Lo que el usuario guarde en Ajustes tiene prioridad.
  static const urlPrecargada = String.fromEnvironment('MOSTRADOR_URL');
  static const tokenPrecargado = String.fromEnvironment('MOSTRADOR_TOKEN');

  /// [cliente] solo para pruebas (respuestas simuladas del backend).
  static Future<Tienda> cargar({http.Client? cliente}) async => Tienda._(await SharedPreferences.getInstance(), cliente);

  String get url => _prefs.getString(_kUrl) ?? (urlPrecargada.isNotEmpty ? urlPrecargada : urlPorOmision);
  String get token => _prefs.getString(_kToken) ?? tokenPrecargado;
  bool get configurada => token.isNotEmpty;

  MostradorApi get api => MostradorApi(url: url, token: token, cliente: _cliente);

  Future<void> guardarAjustes({required String url, required String token}) async {
    await _prefs.setString(_kUrl, url.trim());
    await _prefs.setString(_kToken, token.trim());
    notifyListeners();
  }

  /// Impresora térmica de red ("IP:puerto"). Vacío: impresora USB conectada al celular.
  String get impresoraRed => _prefs.getString('impresora_red') ?? '';
  Future<void> guardarImpresoraRed(String v) => _prefs.setString('impresora_red', v.trim());

  /// Último negocio elegido en la pantalla de cobro.
  String? get negocioActual => _prefs.getString(_kNegocio);
  Future<void> elegirNegocio(String id) => _prefs.setString(_kNegocio, id);

  /// Guarda en el teléfono el detalle de un cobro (el backend guarda el total y el concepto).
  /// referencia: "Pedido 12", "Mesa 4"…; negocio: nombre que sale en el comprobante.
  Future<void> guardarRecibo(String cobroId, String? referencia, List<LineaCuenta> lineas,
          {String? negocio, String? etiqueta}) =>
      _prefs.setString(
        'recibo_$cobroId',
        jsonEncode({'referencia': referencia, 'etiqueta': etiqueta, 'negocio': negocio, 'lineas': lineas.map((l) => l.toJson()).toList()}),
      );

  ({String? referencia, String? etiqueta, String? negocio, List<LineaCuenta> lineas})? recibo(String cobroId) {
    final j = _prefs.getString('recibo_$cobroId');
    if (j == null) return null;
    final m = jsonDecode(j) as Map<String, dynamic>;
    return (
      // Recibos de versiones anteriores guardaban la mesa.
      referencia: (m['referencia'] ?? m['mesa']) as String?,
      etiqueta: (m['etiqueta'] as String?) ?? (m['mesa'] != null ? 'Mesa' : null),
      negocio: m['negocio'] as String?,
      lineas: (m['lineas'] as List).map((l) => LineaCuenta.fromJson(l as Map<String, dynamic>)).toList(),
    );
  }
}

import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'api.dart';
import 'modelos.dart';

/// Estado de la app: ajustes, menú y mesas. Se guarda en el teléfono (shared_preferences).
class Tienda extends ChangeNotifier {
  final SharedPreferences _prefs;
  Tienda._(this._prefs);

  static const _kUrl = 'url';
  static const _kToken = 'token';
  static const _kMesas = 'mesas';
  static const _kMenu = 'menu_json';

  late Menu menu;
  late String menuJson;
  final List<Mesa> mesas = [];

  static String get urlPorOmision => kIsWeb ? 'http://localhost:8080' : 'http://10.0.2.2:8080';

  static Future<Tienda> cargar() async {
    final t = Tienda._(await SharedPreferences.getInstance());
    await t._cargarMenu();
    t._cargarMesas();
    return t;
  }

  String get url => _prefs.getString(_kUrl) ?? urlPorOmision;
  String get token => _prefs.getString(_kToken) ?? '';
  bool get configurada => token.isNotEmpty;
  String get negocio => menu.negocio;

  MostradorApi get api => MostradorApi(url: url, token: token);

  Future<void> guardarAjustes({required String url, required String token}) async {
    await _prefs.setString(_kUrl, url.trim());
    await _prefs.setString(_kToken, token.trim());
    notifyListeners();
  }

  Future<void> _cargarMenu() async {
    final propio = _prefs.getString(_kMenu);
    menuJson = propio ?? await rootBundle.loadString('assets/menu.json');
    try {
      menu = Menu.fromJson(jsonDecode(menuJson) as Map<String, dynamic>);
    } catch (_) {
      menuJson = await rootBundle.loadString('assets/menu.json');
      menu = Menu.fromJson(jsonDecode(menuJson) as Map<String, dynamic>);
    }
  }

  /// Valida y guarda un menú editado. Devuelve un mensaje de error o null si quedó bien.
  Future<String?> guardarMenu(String json) async {
    try {
      final m = Menu.fromJson(jsonDecode(json) as Map<String, dynamic>);
      if (m.categorias.isEmpty) return 'El menú necesita al menos una categoría';
      menu = m;
      menuJson = json;
      await _prefs.setString(_kMenu, json);
      notifyListeners();
      return null;
    } catch (e) {
      return 'JSON inválido: $e';
    }
  }

  Future<void> restaurarMenu() async {
    await _prefs.remove(_kMenu);
    await _cargarMenu();
    notifyListeners();
  }

  void _cargarMesas() {
    final j = _prefs.getString(_kMesas);
    if (j != null) {
      mesas.addAll((jsonDecode(j) as List).map((m) => Mesa.fromJson(m as Map<String, dynamic>)));
    } else {
      mesas.addAll([
        for (var i = 1; i <= 8; i++) Mesa(id: 'mesa-$i', nombre: 'Mesa $i'),
        Mesa(id: 'llevar', nombre: 'Para llevar'),
      ]);
    }
  }

  Future<void> _guardarMesas() => _prefs.setString(_kMesas, jsonEncode(mesas.map((m) => m.toJson()).toList()));

  Mesa mesa(String id) => mesas.firstWhere((m) => m.id == id);

  void agregar(Mesa mesa, Producto p) {
    final l = mesa.lineas.where((l) => l.producto.id == p.id).firstOrNull;
    if (l != null) {
      l.cantidad++;
    } else {
      mesa.lineas.add(LineaCuenta(p, 1));
    }
    _cambio();
  }

  void quitar(Mesa mesa, Producto p) {
    final l = mesa.lineas.where((l) => l.producto.id == p.id).firstOrNull;
    if (l == null) return;
    l.cantidad--;
    if (l.cantidad <= 0) mesa.lineas.remove(l);
    _cambio();
  }

  void asignarCobro(Mesa mesa, String? cobroId) {
    mesa.cobroId = cobroId;
    _cambio();
  }

  void cerrarMesa(Mesa mesa) {
    mesa.lineas.clear();
    mesa.cobroId = null;
    _cambio();
  }

  /// Guarda en el teléfono el detalle de consumos de un cobro pagado (el backend solo conoce el total).
  /// mesa: nombre de la mesa (restaurante) o null; negocio: nombre del negocio si no es el restaurante.
  Future<void> guardarRecibo(String cobroId, String? mesa, List<LineaCuenta> lineas, {String? negocio}) => _prefs.setString(
        'recibo_$cobroId',
        jsonEncode({'mesa': mesa, 'negocio': negocio, 'lineas': lineas.map((l) => l.toJson()).toList()}),
      );

  ({String? mesa, String? negocio, List<LineaCuenta> lineas})? recibo(String cobroId) {
    final j = _prefs.getString('recibo_$cobroId');
    if (j == null) return null;
    final m = jsonDecode(j) as Map<String, dynamic>;
    return (
      mesa: m['mesa'] as String?,
      negocio: m['negocio'] as String?,
      lineas: (m['lineas'] as List).map((l) => LineaCuenta.fromJson(l as Map<String, dynamic>)).toList(),
    );
  }

  void nuevaMesa() {
    final n = mesas.where((m) => m.id.startsWith('mesa-')).length + 1;
    mesas.insert(mesas.length - 1, Mesa(id: 'mesa-${DateTime.now().millisecondsSinceEpoch}', nombre: 'Mesa $n'));
    _cambio();
  }

  void _cambio() {
    _guardarMesas();
    notifyListeners();
  }
}

import 'dinero.dart';

class Producto {
  final String id;
  final String nombre;
  final int precio; // centavos
  final String? descripcion;

  const Producto({required this.id, required this.nombre, required this.precio, this.descripcion});

  factory Producto.fromJson(Map<String, dynamic> j) => Producto(
        id: j['id'] as String,
        nombre: j['nombre'] as String,
        precio: centavosDe(j['precio'].toString()),
        descripcion: j['descripcion'] as String?,
      );

  Map<String, dynamic> toJson() => {'id': id, 'nombre': nombre, 'precio': textoDe(precio), 'descripcion': descripcion};
}

class Categoria {
  final String nombre;
  final String icono;
  final List<Producto> productos;
  const Categoria({required this.nombre, required this.icono, required this.productos});

  factory Categoria.fromJson(Map<String, dynamic> j) => Categoria(
        nombre: j['nombre'] as String,
        icono: (j['icono'] as String?) ?? '🍽️',
        productos: (j['productos'] as List).map((p) => Producto.fromJson(p as Map<String, dynamic>)).toList(),
      );
}

class Menu {
  final String negocio;
  final List<Categoria> categorias;
  const Menu({required this.negocio, required this.categorias});

  factory Menu.fromJson(Map<String, dynamic> j) => Menu(
        negocio: (j['negocio'] as String?) ?? 'Mi negocio',
        categorias: (j['categorias'] as List).map((c) => Categoria.fromJson(c as Map<String, dynamic>)).toList(),
      );
}

class LineaCuenta {
  final Producto producto;
  int cantidad;
  LineaCuenta(this.producto, this.cantidad);

  int get subtotal => producto.precio * cantidad;

  Map<String, dynamic> toJson() => {'producto': producto.toJson(), 'cantidad': cantidad};
  factory LineaCuenta.fromJson(Map<String, dynamic> j) =>
      LineaCuenta(Producto.fromJson(j['producto'] as Map<String, dynamic>), j['cantidad'] as int);
}

class Mesa {
  final String id;
  String nombre;
  final List<LineaCuenta> lineas;
  /// Cobro en curso (pendiente) de esta mesa, si existe.
  String? cobroId;

  Mesa({required this.id, required this.nombre, List<LineaCuenta>? lineas, this.cobroId}) : lineas = lineas ?? [];

  int get total => lineas.fold(0, (s, l) => s + l.subtotal);
  int get articulos => lineas.fold(0, (s, l) => s + l.cantidad);
  bool get ocupada => lineas.isNotEmpty;

  Map<String, dynamic> toJson() =>
      {'id': id, 'nombre': nombre, 'lineas': lineas.map((l) => l.toJson()).toList(), 'cobroId': cobroId};

  factory Mesa.fromJson(Map<String, dynamic> j) => Mesa(
        id: j['id'] as String,
        nombre: j['nombre'] as String,
        lineas: (j['lineas'] as List? ?? []).map((l) => LineaCuenta.fromJson(l as Map<String, dynamic>)).toList(),
        cobroId: j['cobroId'] as String?,
      );

  /// Concepto que verá el cliente en su banco (pey muestra 40 caracteres).
  String concepto(String negocio) {
    final c = '$nombre - $negocio';
    return c.length > 40 ? c.substring(0, 40) : c;
  }
}

enum EstadoCobro { pendiente, pagado, cancelado, expirado, error }

EstadoCobro _estado(String s) =>
    EstadoCobro.values.firstWhere((e) => e.name == s, orElse: () => EstadoCobro.error);

class PagoRecibido {
  final String transactionId;
  final int monto;
  final DateTime pagadoEn;
  final String? claveRastreo;
  const PagoRecibido({required this.transactionId, required this.monto, required this.pagadoEn, this.claveRastreo});

  factory PagoRecibido.fromJson(Map<String, dynamic> j) => PagoRecibido(
        transactionId: j['transactionId'] as String,
        monto: centavosDe(j['monto'] as String),
        pagadoEn: DateTime.parse(j['pagadoEn'] as String),
        claveRastreo: j['claveRastreo'] as String?,
      );
}

class Cobro {
  final String id;
  final int monto;
  final String concepto;
  final String? referencia;
  final EstadoCobro estado;
  final String? alerta;
  final String proveedor;
  final String? qr;
  final String? errorCodigo;
  final String? errorMensaje;
  final DateTime creadoEn;
  final DateTime expiraEn;
  final DateTime? pagadoEn;
  final List<PagoRecibido> pagos;

  const Cobro({
    required this.id,
    required this.monto,
    required this.concepto,
    this.referencia,
    required this.estado,
    this.alerta,
    required this.proveedor,
    this.qr,
    this.errorCodigo,
    this.errorMensaje,
    required this.creadoEn,
    required this.expiraEn,
    this.pagadoEn,
    this.pagos = const [],
  });

  bool get esSimulado => proveedor == 'mock';
  bool get esFinal => estado != EstadoCobro.pendiente;

  factory Cobro.fromJson(Map<String, dynamic> j) {
    final error = j['error'] as Map<String, dynamic>?;
    return Cobro(
      id: j['id'] as String,
      monto: centavosDe(j['monto'] as String),
      concepto: j['concepto'] as String,
      referencia: j['referencia'] as String?,
      estado: _estado(j['estado'] as String),
      alerta: j['alerta'] as String?,
      proveedor: j['proveedor'] as String,
      qr: j['qr'] as String?,
      errorCodigo: error?['codigo'] as String?,
      errorMensaje: error?['mensaje'] as String?,
      creadoEn: DateTime.parse(j['creadoEn'] as String),
      expiraEn: DateTime.parse(j['expiraEn'] as String),
      pagadoEn: j['pagadoEn'] == null ? null : DateTime.parse(j['pagadoEn'] as String),
      pagos: (j['pagos'] as List? ?? []).map((p) => PagoRecibido.fromJson(p as Map<String, dynamic>)).toList(),
    );
  }

  String? get textoAlerta => switch (alerta) {
        'pago_tras_cancelacion' => 'Se recibió un pago después de cancelar. Revisa si hay que devolverlo.',
        'pago_duplicado' => 'El QR se pagó más de una vez. Revisa si hay que devolver un pago.',
        'monto_distinto' => 'El monto recibido es distinto al del cobro.',
        null => null,
        _ => alerta,
      };
}

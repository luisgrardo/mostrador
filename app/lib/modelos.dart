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

/// incierto: pey no respondió al crear el QR y no se sabe si existe. No se muestra QR ni se genera otro solo.
enum EstadoCobro { pendiente, pagado, cancelado, expirado, error, incierto }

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
  bool get esFinal => estado != EstadoCobro.pendiente && estado != EstadoCobro.incierto;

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

// ---------- negocios configurables (taquilla, etc.) ----------

/// real: QR CoDi de verdad · simulado: backend en modo desarrollo · solo_cotizacion: sin cuenta autorizada.
enum ModoCobro { real, simulado, soloCotizacion }

ModoCobro _modo(String? s) => switch (s) {
      'real' => ModoCobro.real,
      'simulado' => ModoCobro.simulado,
      _ => ModoCobro.soloCotizacion,
    };

class ProductoNegocio {
  final String? id;
  final String nombre;
  final int precio; // centavos
  final bool activo;
  const ProductoNegocio({this.id, required this.nombre, required this.precio, this.activo = true});

  factory ProductoNegocio.fromJson(Map<String, dynamic> j) => ProductoNegocio(
        id: j['id'] as String,
        nombre: j['nombre'] as String,
        precio: centavosDe(j['precio'] as String),
        activo: (j['activo'] as bool?) ?? true,
      );

  Map<String, dynamic> toJson() => {if (id != null) 'id': id, 'nombre': nombre, 'precio': textoDe(precio), 'activo': activo};
}

/// destino: 'ninguno' (solo cotiza), 'principal' (cuenta del comercio) o 'cuenta' (otra cuenta de la misma API key).
class Negocio {
  final String id;
  final String nombre;
  final ModoCobro cobro;
  final String destinoModo;
  final String destinoDescripcion;
  final String? bankAccountId;
  final bool activo;
  final List<ProductoNegocio> productos;

  const Negocio({
    required this.id,
    required this.nombre,
    required this.cobro,
    required this.destinoModo,
    required this.destinoDescripcion,
    this.bankAccountId,
    required this.activo,
    required this.productos,
  });

  List<ProductoNegocio> get productosActivos => productos.where((p) => p.activo).toList();

  factory Negocio.fromJson(Map<String, dynamic> j) {
    final d = j['destino'] as Map<String, dynamic>;
    return Negocio(
      id: j['id'] as String,
      nombre: j['nombre'] as String,
      cobro: _modo(j['cobro'] as String?),
      destinoModo: d['modo'] as String,
      destinoDescripcion: (d['descripcion'] as String?) ?? '',
      bankAccountId: d['bankAccountId'] as String?,
      activo: (j['activo'] as bool?) ?? true,
      productos: (j['productos'] as List).map((p) => ProductoNegocio.fromJson(p as Map<String, dynamic>)).toList(),
    );
  }
}

class LineaCotizacion {
  /// null en cobros de monto libre.
  final String? productoId;
  final String nombre;
  final int cantidad;
  final int precioUnitario;
  final int subtotal;
  const LineaCotizacion(this.productoId, this.nombre, this.cantidad, this.precioUnitario, this.subtotal);

  factory LineaCotizacion.fromJson(Map<String, dynamic> j) => LineaCotizacion(
        j['productoId'] as String?,
        j['nombre'] as String,
        j['cantidad'] as int,
        centavosDe(j['precioUnitario'] as String),
        centavosDe(j['subtotal'] as String),
      );

  /// Para el comprobante (mismo formato que las cuentas del restaurante).
  LineaCuenta comoLineaCuenta() => LineaCuenta(Producto(id: productoId ?? 'monto', nombre: nombre, precio: precioUnitario), cantidad);
}

/// Importe calculado por el backend con el catálogo de ese momento.
class Cotizacion {
  final String id;
  final String negocioId;
  final String negocio;
  final List<LineaCotizacion> lineas;
  final int total;
  final ModoCobro cobro;
  final DateTime venceEn;

  const Cotizacion({
    required this.id,
    required this.negocioId,
    required this.negocio,
    required this.lineas,
    required this.total,
    required this.cobro,
    required this.venceEn,
  });

  factory Cotizacion.fromJson(Map<String, dynamic> j) => Cotizacion(
        id: j['id'] as String,
        negocioId: j['negocioId'] as String,
        negocio: j['negocio'] as String,
        lineas: (j['lineas'] as List).map((l) => LineaCotizacion.fromJson(l as Map<String, dynamic>)).toList(),
        total: centavosDe(j['total'] as String),
        cobro: _modo(j['cobro'] as String?),
        venceEn: DateTime.parse(j['venceEn'] as String),
      );
}

class Operador {
  final String id;
  final String nombre;
  final bool activo;
  final List<String> negocios;
  const Operador({required this.id, required this.nombre, required this.activo, required this.negocios});

  factory Operador.fromJson(Map<String, dynamic> j) => Operador(
        id: j['id'] as String,
        nombre: j['nombre'] as String,
        activo: j['activo'] as bool,
        negocios: (j['negocios'] as List).cast<String>(),
      );
}

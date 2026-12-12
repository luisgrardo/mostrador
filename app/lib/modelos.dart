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

class LineaCuenta {
  final Producto producto;
  int cantidad;
  LineaCuenta(this.producto, this.cantidad);

  int get subtotal => producto.precio * cantidad;

  Map<String, dynamic> toJson() => {'producto': producto.toJson(), 'cantidad': cantidad};
  factory LineaCuenta.fromJson(Map<String, dynamic> j) =>
      LineaCuenta(Producto.fromJson(j['producto'] as Map<String, dynamic>), j['cantidad'] as int);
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
  /// qr: QR en el mostrador · liga: liga de pago de pey para compartir.
  final String canal;
  final String? qr;
  final String? liga;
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
    this.canal = 'qr',
    this.qr,
    this.liga,
    this.errorCodigo,
    this.errorMensaje,
    required this.creadoEn,
    required this.expiraEn,
    this.pagadoEn,
    this.pagos = const [],
  });

  bool get esSimulado => proveedor == 'mock';
  bool get esLiga => canal == 'liga';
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
      canal: (j['canal'] as String?) ?? 'qr',
      qr: j['qr'] as String?,
      liga: j['liga'] as String?,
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
  /// null: sin categoría (los catálogos anteriores a las categorías siguen funcionando igual).
  final String? categoria;
  const ProductoNegocio({this.id, required this.nombre, required this.precio, this.activo = true, this.categoria});

  factory ProductoNegocio.fromJson(Map<String, dynamic> j) => ProductoNegocio(
        id: j['id'] as String,
        nombre: j['nombre'] as String,
        precio: centavosDe(j['precio'] as String),
        activo: (j['activo'] as bool?) ?? true,
        categoria: j['categoria'] as String?,
      );

  Map<String, dynamic> toJson() => {
        if (id != null) 'id': id,
        'nombre': nombre,
        'precio': textoDe(precio),
        'activo': activo,
        'categoria': categoria,
      };
}

/// Producto propuesto por una plantilla o por la lectura de una foto. Aún no está guardado.
class ProductoBorrador {
  final String nombre;
  /// Centavos; null si falta o es dudoso ("Revisar precio").
  final int? precio;
  final bool revisarPrecio;
  final String? categoria;
  const ProductoBorrador({required this.nombre, this.precio, this.revisarPrecio = false, this.categoria});
}

/// Borrador de catálogo: categorías en orden y sus productos. Nunca se guarda solo.
class BorradorCatalogo {
  final List<String> categorias;
  final List<ProductoBorrador> productos;
  final List<String> avisos;
  const BorradorCatalogo({required this.categorias, required this.productos, this.avisos = const []});

  /// Respuesta de POST /catalogo/leer-foto.
  factory BorradorCatalogo.deLectura(Map<String, dynamic> j) {
    final b = j['borrador'] as Map<String, dynamic>;
    return BorradorCatalogo(
      categorias: [for (final c in (b['categorias'] as List? ?? const [])) (c as Map<String, dynamic>)['nombre'] as String],
      productos: [
        for (final p in (b['productos'] as List? ?? const []))
          () {
            final m = p as Map<String, dynamic>;
            final precio = m['precio'] as String?;
            return ProductoBorrador(
              nombre: m['nombre'] as String,
              precio: precio == null ? null : centavosDe(precio),
              revisarPrecio: (m['revisarPrecio'] as bool?) ?? precio == null,
              categoria: m['categoria'] as String?,
            );
          }(),
      ],
      avisos: [for (final a in (b['avisos'] as List? ?? const [])) a as String],
    );
  }

  /// Plantilla incluida en la app (assets/plantillas/*.json).
  factory BorradorCatalogo.dePlantilla(Map<String, dynamic> j) {
    final categorias = <String>[];
    final productos = <ProductoBorrador>[];
    for (final c in (j['categorias'] as List)) {
      final m = c as Map<String, dynamic>;
      final nombre = m['nombre'] as String;
      categorias.add(nombre);
      for (final p in (m['productos'] as List)) {
        final pm = p as Map<String, dynamic>;
        productos.add(ProductoBorrador(nombre: pm['nombre'] as String, precio: centavosDe(pm['precio'] as String), categoria: nombre));
      }
    }
    return BorradorCatalogo(categorias: categorias, productos: productos);
  }
}

/// destino: 'ninguno' (solo cotiza), 'principal' (cuenta del comercio) o 'cuenta' (otra cuenta de la misma API key).
class Negocio {
  final String id;
  final String nombre;
  final Giro giro;
  final ModoCobro cobro;
  final String destinoModo;
  final String destinoDescripcion;
  final String? bankAccountId;
  final bool activo;
  /// Parte de la demo: se edita pero no se elimina ni se desactiva.
  final bool protegido;
  final List<ProductoNegocio> productos;

  const Negocio({
    required this.id,
    required this.nombre,
    this.giro = Giro.general,
    required this.cobro,
    required this.destinoModo,
    required this.destinoDescripcion,
    this.bankAccountId,
    required this.activo,
    this.protegido = false,
    required this.productos,
  });

  List<ProductoNegocio> get productosActivos => productos.where((p) => p.activo).toList();

  factory Negocio.fromJson(Map<String, dynamic> j) {
    final d = j['destino'] as Map<String, dynamic>;
    return Negocio(
      id: j['id'] as String,
      nombre: j['nombre'] as String,
      giro: giroDe(j['giro'] as String?),
      cobro: _modo(j['cobro'] as String?),
      destinoModo: d['modo'] as String,
      destinoDescripcion: (d['descripcion'] as String?) ?? '',
      bankAccountId: d['bankAccountId'] as String?,
      activo: (j['activo'] as bool?) ?? true,
      protegido: (j['protegido'] as bool?) ?? false,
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
  /// Parte de la demo: se edita pero no se elimina.
  final bool protegido;
  const Operador(
      {required this.id, required this.nombre, required this.activo, required this.negocios, this.protegido = false});

  factory Operador.fromJson(Map<String, dynamic> j) => Operador(
        id: j['id'] as String,
        nombre: j['nombre'] as String,
        activo: j['activo'] as bool,
        negocios: (j['negocios'] as List).cast<String>(),
        protegido: (j['protegido'] as bool?) ?? false,
      );
}

/// Giro del negocio: solo cambia las palabras de la app (pedido, mesa, folio…), nunca las reglas de cobro.
enum Giro {
  general('General', 'Referencia', 'Artículo', 'A-001', 'Lo que se cobra'),
  reposteria('Repostería', 'Pedido', 'Producto', 'Pedido 12', 'Pastel de chocolate'),
  restaurante('Restaurante', 'Mesa', 'Platillo', 'Mesa 4', 'Comida del día'),
  taquilla('Taquilla', 'Folio', 'Boleto', 'Folio 120', 'Función de las 8'),
  tienda('Tienda', 'Ticket', 'Artículo', 'Ticket 45', 'Despensa');

  final String etiqueta;
  /// Cómo se llama la referencia del cobro en este giro.
  final String referencia;
  /// Cómo se llama un artículo del catálogo.
  final String articulo;
  final String ejemploReferencia;
  final String ejemploDetalle;
  const Giro(this.etiqueta, this.referencia, this.articulo, this.ejemploReferencia, this.ejemploDetalle);

  /// "1 boleto", "2 boletos".
  String articulos(int n) => '$n ${articulo.toLowerCase()}${n == 1 ? '' : 's'}';
}

Giro giroDe(String? s) => Giro.values.firstWhere((g) => g.name == s, orElse: () => Giro.general);

/// Quién está usando la app (GET /yo) y los límites vigentes del servidor.
class Yo {
  final bool esAdmin;
  final String nombre;
  /// Tope por cobro en centavos (MAX_COBRO del servidor).
  final int maxCobro;
  final bool cobrosActivos;
  const Yo({required this.esAdmin, required this.nombre, required this.maxCobro, required this.cobrosActivos});

  factory Yo.fromJson(Map<String, dynamic> j) {
    final l = (j['limites'] as Map<String, dynamic>?) ?? const {};
    return Yo(
      esAdmin: j['rol'] == 'admin',
      nombre: (j['nombre'] as String?) ?? '',
      maxCobro: l['maxCobro'] is String ? centavosDe(l['maxCobro'] as String) : 100000000,
      cobrosActivos: (l['cobrosActivos'] as bool?) ?? true,
    );
  }
}

/// Una fila del resumen del día (persona o negocio). Montos en centavos.
class FilaResumen {
  final String nombre;
  final int pagado;
  final int pagados;
  final int pendiente;
  final int pendientes;
  const FilaResumen(
      {required this.nombre, required this.pagado, required this.pagados, required this.pendiente, required this.pendientes});

  factory FilaResumen.fromJson(Map<String, dynamic> j, {String? nombre}) {
    final p = j['pagado'] as Map<String, dynamic>;
    final q = j['pendiente'] as Map<String, dynamic>;
    return FilaResumen(
      nombre: nombre ?? (j['nombre'] as String? ?? ''),
      pagado: centavosDe(p['total'] as String),
      pagados: p['cobros'] as int,
      pendiente: centavosDe(q['total'] as String),
      pendientes: q['cobros'] as int,
    );
  }
}

/// Resumen del día que calcula el servidor (hora de la Ciudad de México).
class ResumenDia {
  final String fecha;
  final FilaResumen total;
  final List<FilaResumen> porPersona;
  final List<FilaResumen> porNegocio;
  const ResumenDia({required this.fecha, required this.total, required this.porPersona, required this.porNegocio});

  factory ResumenDia.fromJson(Map<String, dynamic> j) => ResumenDia(
        fecha: j['fecha'] as String,
        total: FilaResumen.fromJson(j, nombre: 'Total'),
        porPersona: (j['porPersona'] as List).map((x) => FilaResumen.fromJson(x as Map<String, dynamic>)).toList(),
        porNegocio: (j['porNegocio'] as List).map((x) => FilaResumen.fromJson(x as Map<String, dynamic>)).toList(),
      );
}

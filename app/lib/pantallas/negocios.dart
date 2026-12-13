import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../api.dart';
import '../dinero.dart';
import '../main.dart';
import '../mascota.dart';
import '../modelos.dart';
import '../tema.dart';
import 'catalogo.dart';
import 'historial.dart';
import 'venta.dart';

/// Pantalla principal: los negocios del comercio. El dueño los crea y configura; un operador solo ve
/// y cobra en los suyos. La configuración vive en el backend, así que un
/// agente en una sesión nueva la recupera igual que esta app.
class PantallaNegocios extends StatefulWidget {
  const PantallaNegocios({super.key});

  @override
  State<PantallaNegocios> createState() => _PantallaNegociosState();
}

class _PantallaNegociosState extends State<PantallaNegocios> {
  late Future<({Yo yo, List<Negocio> negocios})> _negocios = _cargar();

  Future<({Yo yo, List<Negocio> negocios})> _cargar() async {
    final api = TiendaScope.leer(context).api;
    final r = await (api.yo(), api.listarNegocios()).wait;
    return (yo: r.$1, negocios: r.$2);
  }

  late Future<ResumenDia?> _resumen = _cargarResumen();

  /// El resumen del día es opcional: si falla, la lista de negocios se muestra igual.
  Future<ResumenDia?> _cargarResumen() async {
    try {
      return await TiendaScope.leer(context).api.resumenDia();
    } on Object {
      return null;
    }
  }

  void _recargar() => setState(() {
    _negocios = _cargar();
    _resumen = _cargarResumen();
  });

  Future<void> _editar(int maxCobro, [Negocio? n]) async {
    final cambio = await Navigator.push<bool>(
      context,
      MaterialPageRoute(builder: (_) => PantallaEditarNegocio(negocio: n, maxCobro: maxCobro)),
    );
    if (cambio == true) _recargar();
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder(
      future: _negocios,
      builder: (context, snap) {
        // Solo el dueño administra; con token de operador se ocultan alta, edición y operadores.
        final esAdmin = snap.data?.yo.esAdmin ?? false;
        final maxCobro = snap.data?.yo.maxCobro ?? 100000000;
        return Scaffold(
          floatingActionButton:
              esAdmin
                  ? FloatingActionButton.extended(
                    onPressed: () => _editar(maxCobro),
                    icon: const Icon(Icons.add_rounded),
                    label: const Text('Nuevo negocio'),
                  )
                  : null,
          body: SafeArea(
            bottom: false,
            child: RefreshIndicator(
              onRefresh: () async => _recargar(),
              child: ListView(
                padding: const EdgeInsets.fromLTRB(20, 12, 20, 96),
                children: [
                  Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Logotipo(),
                            SizedBox(height: 2),
                            Text(
                              'TU TIENDITA COBRA CON CODI',
                              style: TextStyle(fontSize: 12, letterSpacing: 0.8, color: Colores.marca),
                            ),
                          ],
                        ),
                      ),
                      if (esAdmin)
                        IconButton(
                          tooltip: 'Quién puede cobrar',
                          color: Colores.marca,
                          icon: const Icon(Icons.badge_outlined),
                          onPressed:
                              () => Navigator.push(
                                context,
                                MaterialPageRoute(builder: (_) => const PantallaOperadores()),
                              ),
                        ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  FutureBuilder(
                    future: _resumen,
                    builder: (context, r) => _MascotaConNota(cobrado: r.data?.total.pagado),
                  ),
                  const SizedBox(height: 12),
                  const _FormasDeCobro(),
                  const SizedBox(height: 12),
                  FutureBuilder(
                    future: _resumen,
                    builder:
                        (context, r) => TarjetaHoy(
                          resumen: r.data,
                          cargando: r.connectionState != ConnectionState.done,
                        ),
                  ),
                  const SizedBox(height: 18),
                  const Text(
                    'Tus negocios',
                    style: TextStyle(fontSize: 17, fontWeight: FontWeight.w800, color: Colores.marca),
                  ),
                  const SizedBox(height: 8),
                  if (snap.connectionState != ConnectionState.done)
                    const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator()))
                  else if (snap.hasError)
                    _Error(snap.error.toString(), _recargar)
                  else ...[
                    if (snap.data!.negocios.isEmpty)
                      Padding(
                        padding: const EdgeInsets.symmetric(vertical: 24),
                        child: Text(
                          esAdmin
                              ? 'Aún no hay negocios. Crea el primero con «Nuevo negocio»: '
                                  'usa una plantilla, una foto del menú o captúralo a mano.'
                              : 'Aún no tienes negocios asignados. Pide acceso al dueño del comercio.',
                          textAlign: TextAlign.center,
                          style: const TextStyle(fontSize: 16, color: Colores.apagado),
                        ),
                      ),
                    for (final n in snap.data!.negocios) ...[
                      _TarjetaNegocio(
                        negocio: n,
                        onCobrar:
                            n.activo && n.productosActivos.isNotEmpty
                                ? () => Navigator.push(
                                  context,
                                  MaterialPageRoute(builder: (_) => PantallaVenta(negocio: n)),
                                ).then((_) => _recargar())
                                : null,
                        onEditar: esAdmin ? () => _editar(maxCobro, n) : null,
                      ),
                      const SizedBox(height: 12),
                    ],
                    const Text(
                      'Cada negocio tiene su giro, su cuenta y, si quieres, un catálogo; el cobro CoDi es el mismo. '
                      'Crear un negocio no abre ni activa ninguna cuenta.',
                      style: TextStyle(fontSize: 13, color: Colores.apagado),
                    ),
                  ],
                ],
              ),
            ),
          ),
        );
      },
    );
  }
}

/// La mascota con una nota a mano en rojo: lo cobrado hoy o un ánimo para empezar.
class _MascotaConNota extends StatelessWidget {
  final int? cobrado;
  const _MascotaConNota({required this.cobrado});

  @override
  Widget build(BuildContext context) {
    final c = cobrado;
    final nota = c == null ? null : (c > 0 ? '¡hoy ${pesos(c)}!' : '¡a vender!');
    return SizedBox(
      height: 124,
      child: Stack(
        alignment: Alignment.center,
        children: [
          const Mascota(alto: 112),
          if (nota != null)
            Positioned(
              right: 0,
              top: 4,
              child: Transform.rotate(
                angle: -0.14,
                child: Text(
                  nota,
                  key: const ValueKey('notaHoy'),
                  style: const TextStyle(
                    fontFamily: Tipos.mano,
                    fontVariations: Tipos.manoGruesa,
                    fontSize: 30,
                    color: Colores.notaRoja,
                  ),
                ),
              ),
            ),
        ],
      ),
    );
  }
}

/// Las tres formas de cobrar, en una tarjeta azul. Al tocar una se explica en una hoja.
class _FormasDeCobro extends StatelessWidget {
  const _FormasDeCobro();

  static const _formas = [
    (
      Icons.qr_code_2_rounded,
      'QR en mostrador',
      'Eliges productos o un monto y el cliente escanea el QR CoDi con la app de su banco. '
          'La pantalla cambia sola a PAGADO cuando llega el pago.',
    ),
    (
      Icons.send_to_mobile_rounded,
      'Liga por WhatsApp',
      'Para pedidos a distancia: generas una liga de pago y la compartes por WhatsApp o donde quieras. '
          'El cliente paga con CoDi o con tarjeta.',
    ),
    (
      Icons.smart_toy_outlined,
      'Agente',
      'Un agente de IA conectado por MCP consulta tu catálogo, cotiza y genera el cobro por ti; '
          'el dinero llega igual a tu cuenta.',
    ),
  ];

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(vertical: 14, horizontal: 4),
      decoration: BoxDecoration(color: Colores.marca, borderRadius: BorderRadius.circular(20)),
      child: IntrinsicHeight(
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            for (var i = 0; i < _formas.length; i++) ...[
              if (i > 0) const _LineaPunteada(),
              Expanded(
                child: InkWell(
                  borderRadius: BorderRadius.circular(12),
                  onTap: () => _explicar(context, _formas[i]),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Column(
                      children: [
                        Icon(_formas[i].$1, color: Colors.white, size: 34),
                        const SizedBox(height: 6),
                        Text(
                          _formas[i].$2,
                          textAlign: TextAlign.center,
                          style: const TextStyle(color: Colors.white, fontSize: 13, fontWeight: FontWeight.w600),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }

  void _explicar(BuildContext context, (IconData, String, String) f) {
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder:
          (_) => SafeArea(
            child: Padding(
              padding: const EdgeInsets.fromLTRB(24, 0, 24, 24),
              child: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Row(
                    children: [
                      Icon(f.$1, color: Colores.marca, size: 30),
                      const SizedBox(width: 10),
                      Text(f.$2, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800, color: Colores.marca)),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Text(f.$3, style: const TextStyle(fontSize: 16)),
                ],
              ),
            ),
          ),
    );
  }
}

/// Separador vertical punteado, como en una libreta.
class _LineaPunteada extends StatelessWidget {
  const _LineaPunteada();

  @override
  Widget build(BuildContext context) => const SizedBox(width: 2, child: CustomPaint(painter: _Punteado()));
}

class _Punteado extends CustomPainter {
  const _Punteado();

  @override
  void paint(Canvas canvas, Size s) {
    final p = Paint()
      ..color = Colors.white54
      ..strokeWidth = 1.5;
    for (var y = 0.0; y < s.height; y += 8) {
      canvas.drawLine(Offset(s.width / 2, y), Offset(s.width / 2, y + 4 > s.height ? s.height : y + 4), p);
    }
  }

  @override
  bool shouldRepaint(_Punteado o) => false;
}

class _TarjetaNegocio extends StatelessWidget {
  final Negocio negocio;
  final VoidCallback? onCobrar;
  final VoidCallback? onEditar;
  const _TarjetaNegocio({required this.negocio, required this.onCobrar, required this.onEditar});

  @override
  Widget build(BuildContext context) {
    final n = negocio;
    final productos = n.productosActivos;
    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onCobrar,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 16, 8, 16),
          child: Row(
            children: [
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Flexible(
                          child: Text(
                            n.nombre,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800),
                          ),
                        ),
                        const SizedBox(width: 8),
                        ChipModo(n.cobro),
                      ],
                    ),
                    const SizedBox(height: 6),
                    Text(
                      productos.isEmpty
                          ? 'Sin productos'
                          : productos.take(3).map((p) => '${p.nombre} ${pesos(p.precio)}').join(' · ') +
                              (productos.length > 3 ? ' · …' : ''),
                      style: const TextStyle(fontSize: 15, color: Colores.apagado),
                    ),
                    if (!n.activo)
                      const Text(
                        'Desactivado',
                        style: TextStyle(fontSize: 14, color: Colores.error, fontWeight: FontWeight.w700),
                      ),
                  ],
                ),
              ),
              if (onEditar != null)
                IconButton(tooltip: 'Configurar', icon: const Icon(Icons.edit_outlined), onPressed: onEditar),
            ],
          ),
        ),
      ),
    );
  }
}

/// Etiqueta del modo de cobro: deja claro cuándo un QR es real.
class ChipModo extends StatelessWidget {
  final ModoCobro modo;
  const ChipModo(this.modo, {super.key});

  @override
  Widget build(BuildContext context) {
    final (texto, fondo, tinta) = switch (modo) {
      ModoCobro.real => ('Cobro real', const Color(0xFFE3EEDF), const Color(0xFF2E6B3A)),
      ModoCobro.simulado => ('Simulado', const Color(0xFFFFF1D6), const Color(0xFF8A5A00)),
      ModoCobro.soloCotizacion => ('Solo cotiza', const Color(0xFFECEAE6), Colores.apagado),
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(color: fondo, borderRadius: BorderRadius.circular(8)),
      child: Text(texto, style: TextStyle(fontSize: 13, fontWeight: FontWeight.w800, color: tinta)),
    );
  }
}

// ---------------------------------------------------------------------------------------------
// Alta y edición
// ---------------------------------------------------------------------------------------------

class PantallaEditarNegocio extends StatefulWidget {
  final Negocio? negocio;
  /// Tope por cobro del servidor (centavos): el editor avisa antes de guardar un precio mayor.
  final int maxCobro;
  /// Inyectable en pruebas; en la app abre la galería.
  final Future<FotoMenu?> Function() elegirFoto;
  final Future<FotoMenu?> Function() elegirPdf;
  const PantallaEditarNegocio({
    super.key,
    this.negocio,
    this.maxCobro = 100000000,
    this.elegirFoto = elegirFotoDeGaleria,
    this.elegirPdf = elegirPdfDeArchivos,
  });

  @override
  State<PantallaEditarNegocio> createState() => _PantallaEditarNegocioState();
}

class _PantallaEditarNegocioState extends State<PantallaEditarNegocio> {
  late final _nombre = TextEditingController(text: widget.negocio?.nombre ?? '');
  late final _cuenta = TextEditingController(text: widget.negocio?.bankAccountId ?? '');
  late String _destino = widget.negocio?.destinoModo ?? 'ninguno';
  late bool _activo = widget.negocio?.activo ?? true;
  late Giro _giro = widget.negocio?.giro ?? Giro.general;
  late final _catalogo = ControladorCatalogo(widget.negocio?.productosActivos ?? const []);
  bool _guardando = false;

  bool get _nuevo => widget.negocio == null;

  @override
  void dispose() {
    _nombre.dispose();
    _cuenta.dispose();
    _catalogo.dispose();
    super.dispose();
  }

  Future<void> _guardar() async {
    final nombre = _nombre.text.trim();
    if (nombre.isEmpty) return _aviso('Ponle nombre al negocio.');
    if (_destino == 'cuenta' && _cuenta.text.trim().isEmpty) return _aviso('Escribe el ID de la cuenta en pey.');
    final leido = _catalogo.leer(widget.maxCobro);
    if (leido.error != null) return _aviso(leido.error!);
    final productos = leido.productos!;
    final api = TiendaScope.leer(context).api;
    setState(() => _guardando = true);
    try {
      if (_nuevo) {
        await api.crearNegocio(
          nombre: nombre,
          giro: _giro,
          destino: _destino,
          bankAccountId: _cuenta.text.trim(),
          productos: productos,
        );
      } else {
        final n = widget.negocio!;
        final cambioDestino =
            _destino != n.destinoModo || (_destino == 'cuenta' && _cuenta.text.trim() != n.bankAccountId);
        await api.actualizarNegocio(
          n.id,
          nombre: nombre != n.nombre ? nombre : null,
          giro: _giro != n.giro ? _giro : null,
          activo: _activo != n.activo ? _activo : null,
          destino: cambioDestino ? _destino : null,
          bankAccountId: _cuenta.text.trim(),
        );
        await api.guardarProductos(n.id, productos);
      }
      if (mounted) Navigator.pop(context, true);
    } on ApiException catch (e) {
      _aviso(e.mensaje);
    } finally {
      if (mounted) setState(() => _guardando = false);
    }
  }

  void _aviso(String m) {
    if (!mounted) return;
    ScaffoldMessenger.of(context)
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(m)));
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(_nuevo ? 'Nuevo negocio' : 'Configurar negocio')),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(20, 4, 20, 32),
        children: [
          TextField(
            controller: _nombre,
            textCapitalization: TextCapitalization.sentences,
            maxLength: 60,
            decoration: const InputDecoration(labelText: 'Nombre', hintText: 'Ej. Dulce Temporada'),
          ),
          const SizedBox(height: 8),
          DropdownButtonFormField<Giro>(
            value: _giro,
            decoration: const InputDecoration(
              labelText: 'Giro',
              helperText: 'Solo cambia las palabras de la app (pedido, mesa, folio…).',
            ),
            items: [for (final g in Giro.values) DropdownMenuItem(value: g, child: Text(g.etiqueta))],
            onChanged: (g) => setState(() => _giro = g ?? _giro),
          ),
          const SizedBox(height: 8),
          EditorCatalogo(
            controlador: _catalogo,
            maxCobro: widget.maxCobro,
            elegirFoto: widget.elegirFoto,
            elegirPdf: widget.elegirPdf,
            onGiroSugerido: (g) {
              if (_nuevo && _giro == Giro.general) setState(() => _giro = g);
            },
          ),
          const SizedBox(height: 8),
          const _Titulo('Cuenta de cobro'),
          const Text(
            'Solo cuentas de tu propio comercio en pey. Mostrador no abre cuentas ni cobra a nombre de otros.',
            style: TextStyle(fontSize: 14, color: Colores.apagado),
          ),
          RadioListTile<String>(
            value: 'ninguno',
            groupValue: _destino,
            onChanged: (v) => setState(() => _destino = v!),
            title: const Text('Sin cuenta: solo cotiza'),
            subtitle: const Text('Calcula importes pero no genera QR.'),
            contentPadding: EdgeInsets.zero,
          ),
          RadioListTile<String>(
            value: 'principal',
            groupValue: _destino,
            onChanged: (v) => setState(() => _destino = v!),
            title: const Text('Cuenta principal del comercio'),
            subtitle: const Text('La misma con la que cobra el restaurante.'),
            contentPadding: EdgeInsets.zero,
          ),
          RadioListTile<String>(
            value: 'cuenta',
            groupValue: _destino,
            onChanged: (v) => setState(() => _destino = v!),
            title: const Text('Otra cuenta de mi API key'),
            subtitle: const Text('Se verifica en pey: debe ser tuya y tener CoDi activo.'),
            contentPadding: EdgeInsets.zero,
          ),
          if (_destino == 'cuenta')
            TextField(
              controller: _cuenta,
              decoration: const InputDecoration(labelText: 'ID de la cuenta en pey', hintText: '01J...'),
            ),
          if (!_nuevo) ...[
            const SizedBox(height: 8),
            SwitchListTile(
              value: _activo,
              onChanged: widget.negocio!.protegido ? null : (v) => setState(() => _activo = v),
              title: const Text('Activo'),
              subtitle: Text(
                widget.negocio!.protegido
                    ? 'Es parte de la demo: siempre queda activo.'
                    : 'Un negocio desactivado no cotiza ni cobra.',
              ),
              contentPadding: EdgeInsets.zero,
            ),
          ],
          const SizedBox(height: 20),
          FilledButton(
            onPressed: _guardando ? null : _guardar,
            child:
                _guardando
                    ? const SizedBox.square(
                      dimension: 26,
                      child: CircularProgressIndicator(strokeWidth: 3, color: Colors.white),
                    )
                    : const Text('Guardar'),
          ),
          if (!_nuevo && !widget.negocio!.protegido) ...[
            const SizedBox(height: 12),
            TextButton.icon(
              key: const ValueKey('eliminarNegocio'),
              style: TextButton.styleFrom(foregroundColor: Colores.error),
              onPressed: _guardando ? null : _eliminar,
              icon: const Icon(Icons.delete_outline_rounded),
              label: const Text('Eliminar negocio'),
            ),
          ],
        ],
      ),
    );
  }

  Future<void> _eliminar() async {
    final n = widget.negocio!;
    final ok = await showDialog<bool>(
      context: context,
      builder:
          (_) => AlertDialog(
            title: Text('¿Eliminar ${n.nombre}?'),
            content: const Text(
              'Deja de aparecer en la app, en el agente y para los operadores. '
              'Sus cobros pasados se conservan en el historial. No se puede deshacer.',
            ),
            actions: [
              TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('No')),
              TextButton(
                style: TextButton.styleFrom(foregroundColor: Colores.error),
                onPressed: () => Navigator.pop(context, true),
                child: const Text('Eliminar'),
              ),
            ],
          ),
    );
    if (ok != true || !mounted) return;
    setState(() => _guardando = true);
    try {
      await TiendaScope.leer(context).api.eliminarNegocio(n.id);
      if (mounted) Navigator.pop(context, true);
    } on ApiException catch (e) {
      if (mounted) {
        setState(() => _guardando = false);
        _aviso(e.mensaje);
      }
    }
  }
}

class _Titulo extends StatelessWidget {
  final String texto;
  const _Titulo(this.texto);
  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 8, bottom: 4),
    child: Text(texto, style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
  );
}

class _Error extends StatelessWidget {
  final String mensaje;
  final VoidCallback reintentar;
  const _Error(this.mensaje, this.reintentar);
  @override
  Widget build(BuildContext context) => Center(
    child: Padding(
      padding: const EdgeInsets.all(32),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Mascota(pose: Pose.preocupada, alto: 90),
          const SizedBox(height: 12),
          Text(mensaje, textAlign: TextAlign.center, style: const TextStyle(fontSize: 16)),
          const SizedBox(height: 16),
          OutlinedButton(onPressed: reintentar, child: const Text('Reintentar')),
        ],
      ),
    ),
  );
}

// ---------------------------------------------------------------------------------------------
// Operadores: quién puede cobrar
// ---------------------------------------------------------------------------------------------

class PantallaOperadores extends StatefulWidget {
  const PantallaOperadores({super.key});

  @override
  State<PantallaOperadores> createState() => _PantallaOperadoresState();
}

class _PantallaOperadoresState extends State<PantallaOperadores> {
  late Future<(List<Operador>, List<Negocio>)> _datos = _cargar();

  Future<(List<Operador>, List<Negocio>)> _cargar() async {
    final api = TiendaScope.leer(context).api;
    return (await api.listarOperadores(), await api.listarNegocios());
  }

  void _recargar() => setState(() {
    _datos = _cargar();
  });

  Future<void> _nuevo(List<Negocio> negocios) async {
    final api = TiendaScope.leer(context).api;
    final r = await showDialog<(String, List<String>)>(context: context, builder: (_) => _DialogoOperador(negocios));
    if (r == null || !mounted) return;
    try {
      final creado = await api.crearOperador(r.$1, r.$2);
      if (!mounted) return;
      await showDialog<void>(context: context, builder: (_) => _DialogoToken(creado.operador.nombre, creado.token));
      _recargar();
    } on ApiException catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.mensaje)));
    }
  }

  Future<void> _editar(Operador o, List<Negocio> negocios) async {
    final api = TiendaScope.leer(context).api;
    final r = await showDialog<(String, List<String>)>(
      context: context,
      builder: (_) => _DialogoOperador(negocios, operador: o),
    );
    if (r == null || !mounted) return;
    try {
      await api.editarOperador(o.id, nombre: r.$1, negocios: r.$2);
      if (!mounted) return;
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(SnackBar(content: Text('${r.$1} actualizado. Su token sigue siendo el mismo.')));
      _recargar();
    } on ApiException catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.mensaje)));
    }
  }

  Future<void> _regenerar(Operador o) async {
    final ok = await showDialog<bool>(
      context: context,
      builder:
          (_) => AlertDialog(
            title: Text('¿Nuevo token para ${o.nombre}?'),
            content: const Text(
              'El token actual deja de funcionar de inmediato. Conserva sus negocios. '
              'Si es un agente de IA, tendrás que cargar el nuevo token en su servidor.',
            ),
            actions: [
              TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('No')),
              TextButton(onPressed: () => Navigator.pop(context, true), child: const Text('Regenerar')),
            ],
          ),
    );
    if (ok != true || !mounted) return;
    try {
      final r = await TiendaScope.leer(context).api.regenerarToken(o.id);
      if (!mounted) return;
      await showDialog<void>(context: context, builder: (_) => _DialogoToken(r.operador.nombre, r.token));
    } on ApiException catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.mensaje)));
    }
  }

  Future<void> _eliminar(Operador o) async {
    final ok = await showDialog<bool>(
      context: context,
      builder:
          (_) => AlertDialog(
            title: Text('¿Eliminar a ${o.nombre}?'),
            content: const Text(
              'Su token deja de funcionar de inmediato, también en un agente de IA. Sus cobros pasados se conservan.',
            ),
            actions: [
              TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('No')),
              TextButton(
                style: TextButton.styleFrom(foregroundColor: Colores.error),
                onPressed: () => Navigator.pop(context, true),
                child: const Text('Eliminar'),
              ),
            ],
          ),
    );
    if (ok != true || !mounted) return;
    try {
      await TiendaScope.leer(context).api.eliminarOperador(o.id);
    } on ApiException catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.mensaje)));
    }
    _recargar();
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder<(List<Operador>, List<Negocio>)>(
      future: _datos,
      builder: (context, snap) {
        final listo = snap.connectionState == ConnectionState.done && !snap.hasError;
        return Scaffold(
          appBar: AppBar(title: const Text('Quién puede cobrar')),
          floatingActionButton:
              listo
                  ? FloatingActionButton.extended(
                    onPressed: () => _nuevo(snap.data!.$2),
                    icon: const Icon(Icons.person_add_alt_rounded),
                    label: const Text('Nuevo operador'),
                  )
                  : null,
          body:
              !listo
                  ? (snap.hasError
                      ? _Error(snap.error.toString(), _recargar)
                      : const Center(child: CircularProgressIndicator()))
                  : ListView(
                    padding: const EdgeInsets.fromLTRB(20, 4, 20, 96),
                    children: [
                      const Text(
                        'Cada operador tiene su propio token y solo cobra en sus negocios: no cambia precios ni cuentas. '
                        'Úsalo también para conectar un agente de IA (MCP). Toca un operador para cambiar sus negocios; '
                        'su token sigue siendo el mismo. Los que tienen candado son de la demo y no se eliminan.',
                        style: TextStyle(fontSize: 15, color: Colores.apagado),
                      ),
                      const SizedBox(height: 12),
                      for (final o in snap.data!.$1)
                        Card(
                          margin: const EdgeInsets.only(bottom: 10),
                          child: ListTile(
                            onTap: o.activo ? () => _editar(o, snap.data!.$2) : null,
                            title: Row(
                              children: [
                                Flexible(
                                  child: Text(o.nombre, style: const TextStyle(fontWeight: FontWeight.w800)),
                                ),
                                if (o.protegido) ...[
                                  const SizedBox(width: 8),
                                  const Icon(Icons.lock_outline_rounded, size: 16, color: Colores.apagado),
                                ],
                              ],
                            ),
                            subtitle: Text(
                              o.activo
                                  ? (snap.data!.$2
                                      .where((n) => o.negocios.contains(n.id))
                                      .map((n) => n.nombre)
                                      .join(', ')
                                      .ifEmpty('Sin negocios'))
                                  : 'Sin acceso',
                            ),
                            trailing: PopupMenuButton<String>(
                              tooltip: 'Opciones de ${o.nombre}',
                              onSelected: (v) => v == 'token' ? _regenerar(o) : _eliminar(o),
                              itemBuilder:
                                  (_) => [
                                    if (o.activo)
                                      const PopupMenuItem(
                                        value: 'token',
                                        child: ListTile(
                                          leading: Icon(Icons.key_rounded),
                                          title: Text('Regenerar token'),
                                          contentPadding: EdgeInsets.zero,
                                        ),
                                      ),
                                    if (!o.protegido)
                                      const PopupMenuItem(
                                        value: 'eliminar',
                                        child: ListTile(
                                          leading: Icon(Icons.delete_outline_rounded, color: Colores.error),
                                          title: Text('Eliminar operador'),
                                          contentPadding: EdgeInsets.zero,
                                        ),
                                      ),
                                  ],
                            ),
                          ),
                        ),
                    ],
                  ),
        );
      },
    );
  }
}

extension on String {
  String ifEmpty(String otro) => isEmpty ? otro : this;
}

class _DialogoOperador extends StatefulWidget {
  final List<Negocio> negocios;
  /// Con operador, el diálogo edita nombre y negocios en lugar de crear.
  final Operador? operador;
  const _DialogoOperador(this.negocios, {this.operador});
  @override
  State<_DialogoOperador> createState() => _DialogoOperadorState();
}

class _DialogoOperadorState extends State<_DialogoOperador> {
  late final _nombre = TextEditingController(text: widget.operador?.nombre ?? '');
  late final _elegidos = <String>{...?widget.operador?.negocios};

  @override
  void dispose() {
    _nombre.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(widget.operador == null ? 'Nuevo operador' : 'Editar operador'),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            TextField(
              controller: _nombre,
              decoration: const InputDecoration(labelText: 'Nombre', hintText: 'Ana (taquilla)'),
            ),
            const SizedBox(height: 12),
            const Text('Puede cobrar en:', style: TextStyle(fontWeight: FontWeight.w700)),
            for (final n in widget.negocios)
              CheckboxListTile(
                value: _elegidos.contains(n.id),
                onChanged: (v) => setState(() => v == true ? _elegidos.add(n.id) : _elegidos.remove(n.id)),
                title: Text(n.nombre),
                contentPadding: EdgeInsets.zero,
              ),
          ],
        ),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancelar')),
        TextButton(
          onPressed: () {
            if (_nombre.text.trim().isEmpty) return;
            Navigator.pop(context, (_nombre.text.trim(), _elegidos.toList()));
          },
          child: Text(widget.operador == null ? 'Crear' : 'Guardar'),
        ),
      ],
    );
  }
}

class _DialogoToken extends StatelessWidget {
  final String nombre;
  final String token;
  const _DialogoToken(this.nombre, this.token);

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      icon: const Icon(Icons.key_rounded, size: 40, color: Colores.marca),
      title: Text('Token de $nombre'),
      content: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          const Text('Cópialo ahora: no se volverá a mostrar. Úsalo como MOSTRADOR_TOKEN en el agente de IA.'),
          const SizedBox(height: 12),
          SelectableText(token, style: const TextStyle(fontFamily: 'monospace', fontSize: 13)),
        ],
      ),
      actions: [
        TextButton.icon(
          onPressed: () async {
            await Clipboard.setData(ClipboardData(text: token));
            if (context.mounted) {
              ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Token copiado')));
            }
          },
          icon: const Icon(Icons.copy_rounded),
          label: const Text('Copiar'),
        ),
        TextButton(onPressed: () => Navigator.pop(context), child: const Text('Listo')),
      ],
    );
  }
}

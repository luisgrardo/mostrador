import 'dart:async';

import 'package:flutter/material.dart';
import 'package:qr_flutter/qr_flutter.dart';
import 'package:share_plus/share_plus.dart';

import '../api.dart';
import '../dinero.dart';
import '../impresora.dart';
import '../main.dart';
import '../mascota.dart';
import '../modelos.dart';
import '../tema.dart';
import 'pagado.dart';

/// Texto que se envía con la liga. Lo comparte el operador; la app no manda mensajes sola.
String textoLiga(Cobro c, String negocio) {
  final ref = c.referencia != null && !c.referencia!.startsWith('cot_') ? ' (${c.referencia})' : '';
  return 'Hola, te comparto la liga para pagar ${pesos(c.monto)} en $negocio$ref: ${c.liga}';
}

/// Abre la hoja de compartir de Android (WhatsApp, SMS, correo…) con la liga y el texto.
Future<void> compartirLiga(Cobro c, String negocio) async {
  if (c.liga == null) return;
  await SharePlus.instance.share(ShareParams(text: textoLiga(c, negocio), subject: 'Liga de pago · $negocio'));
}

/// Resultado al cerrar la pantalla de cobro.
enum SalidaCobro { volver, regenerar }

/// QR a pantalla completa con el monto. Escucha el estado en tiempo real y pasa a PAGADO.
class PantallaCobro extends StatefulWidget {
  final Cobro cobroInicial;
  /// Título de la pantalla, nombre en el comprobante, referencia ("12" de "Pedido 12") y desglose.
  final String? titulo;
  final String? negocio;
  final String? referencia;
  final String etiquetaReferencia;
  final List<LineaCuenta> lineas;
  const PantallaCobro(
      {super.key,
      required this.cobroInicial,
      this.titulo,
      this.negocio,
      this.referencia,
      this.etiquetaReferencia = 'Referencia',
      this.lineas = const []});

  @override
  State<PantallaCobro> createState() => _PantallaCobroState();
}

class _PantallaCobroState extends State<PantallaCobro> {
  late Cobro _cobro = widget.cobroInicial;
  StreamSubscription<Cobro>? _sub;
  Timer? _reloj;
  bool _ocupado = false;
  bool _yaPagado = false;

  @override
  void initState() {
    super.initState();
    final api = TiendaScope.leer(context).api;
    _sub = api.seguir(_cobro.id).listen(_actualizar);
    _reloj = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted) setState(() {});
    });
    if (_cobro.estado == EstadoCobro.pagado) WidgetsBinding.instance.addPostFrameCallback((_) => _irAPagado());
  }

  @override
  void dispose() {
    _sub?.cancel();
    _reloj?.cancel();
    super.dispose();
  }

  void _actualizar(Cobro c) {
    if (!mounted || c.id != _cobro.id) return;
    setState(() => _cobro = c);
    if (c.estado == EstadoCobro.pagado) _irAPagado();
  }

  void _irAPagado() {
    if (_yaPagado || !mounted) return;
    _yaPagado = true;
    final tienda = TiendaScope.leer(context);
    final lineas = widget.lineas;
    tienda.guardarRecibo(_cobro.id, widget.referencia, lineas, negocio: widget.negocio, etiqueta: widget.etiquetaReferencia);
    Navigator.pushReplacement(
      context,
      PageRouteBuilder<void>(
        transitionDuration: const Duration(milliseconds: 350),
        pageBuilder: (_, __, ___) => PantallaPagado(
            cobro: _cobro,
            referencia: widget.referencia,
            etiquetaReferencia: widget.etiquetaReferencia,
            negocio: widget.negocio,
            lineas: lineas,
            celebrar: true),
        transitionsBuilder: (_, a, __, child) => FadeTransition(opacity: a, child: child),
      ),
    );
  }

  Future<void> _cancelar() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (_) => AlertDialog(
        title: const Text('¿Cancelar el cobro?'),
        content: Text(
          _cobro.esLiga
              ? 'Pídele al cliente que no pague la liga: pey no permite anularla. Si aun así paga, el cobro aparecerá con una alerta.'
              : 'Si el cliente ya escaneó el QR, pídele que no pague. CoDi no permite anular el QR: vencerá solo en unos minutos.',
          style: const TextStyle(fontSize: 16),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Seguir cobrando')),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: Colores.error, minimumSize: const Size(120, 44)),
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Cancelar cobro', style: TextStyle(fontSize: 16)),
          ),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    final tienda = TiendaScope.leer(context);
    setState(() => _ocupado = true);
    try {
      final c = await tienda.api.cancelar(_cobro.id);
      _actualizar(c);
    } on ApiException catch (e) {
      _aviso(e.mensaje);
    } finally {
      if (mounted) setState(() => _ocupado = false);
    }
  }

  /// Cobro incierto: el operador decide reintentar. Se cancela primero para que un pago tardío
  /// a este cobro quede marcado con alerta en vez de pasar inadvertido.
  Future<void> _cancelarYRegenerar() async {
    final tienda = TiendaScope.leer(context);
    setState(() => _ocupado = true);
    try {
      await tienda.api.cancelar(_cobro.id);
      if (mounted) Navigator.pop(context, SalidaCobro.regenerar);
    } on ApiException catch (e) {
      _aviso(e.mensaje);
    } finally {
      if (mounted) setState(() => _ocupado = false);
    }
  }

  Future<void> _simularPago() async {
    setState(() => _ocupado = true);
    try {
      await TiendaScope.leer(context).api.simularPago(_cobro.id);
    } on ApiException catch (e) {
      _aviso(e.mensaje);
    } finally {
      if (mounted) setState(() => _ocupado = false);
    }
  }

  bool _imprimiendo = false;

  /// Imprime el QR en la térmica USB para que el cliente lo escanee desde el ticket.
  Future<void> _imprimir(Cobro c) async {
    setState(() => _imprimiendo = true);
    try {
      await Impresora.imprimir(TicketQr.construir(
        qr: c.qr!,
        monto: pesos(c.monto),
        negocio: widget.negocio,
        referencia: widget.referencia,
        etiquetaReferencia: widget.etiquetaReferencia,
      ), red: TiendaScope.leer(context).impresoraRed);
      _aviso('QR impreso');
    } on ErrorImpresora catch (e) {
      _aviso(e.mensaje);
    } finally {
      if (mounted) setState(() => _imprimiendo = false);
    }
  }

  void _aviso(String m) {
    if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));
  }

  @override
  Widget build(BuildContext context) {
    final c = _cobro;
    return Scaffold(
      backgroundColor: Colors.white,
      appBar: AppBar(
        backgroundColor: Colors.white,
        title: Text(widget.titulo ?? c.referencia ?? 'Cobro'),
        actions: [
          if (!c.esLiga && c.qr != null && c.estado == EstadoCobro.pendiente)
            IconButton(
              key: const Key('imprimirQr'),
              tooltip: 'Imprimir QR',
              icon: _imprimiendo
                  ? const SizedBox.square(dimension: 22, child: CircularProgressIndicator(strokeWidth: 2))
                  : const Icon(Icons.print_rounded),
              onPressed: _imprimiendo ? null : () => _imprimir(c),
            ),
          if (c.esSimulado)
            Container(
              margin: const EdgeInsets.only(right: 16),
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
              decoration: BoxDecoration(color: const Color(0xFFFFF1D6), borderRadius: BorderRadius.circular(8)),
              child: const Text('SIMULADO', style: TextStyle(fontWeight: FontWeight.w800, color: Color(0xFF8A5A00))),
            ),
        ],
      ),
      body: SafeArea(
        child: switch (c.estado) {
          EstadoCobro.pendiente || EstadoCobro.pagado => c.esLiga ? _vistaLiga(c) : _vistaQr(c),
          EstadoCobro.expirado => _vistaFinal(
              icono: Icons.timer_off_rounded,
              color: Colores.pendiente,
              titulo: c.esLiga ? 'La liga venció' : 'El QR venció',
              detalle: c.esLiga
                  ? 'Pasaron 24 h sin pago. Si el cliente aún paga la liga, Mostrador lo registrará con una alerta.'
                  : 'Nadie pagó a tiempo. Genera un QR nuevo para volver a cobrar ${pesos(c.monto)}.',
              principal: (c.esLiga ? 'Cotizar de nuevo' : 'Generar QR nuevo', () => Navigator.pop(context, SalidaCobro.regenerar)),
            ),
          EstadoCobro.cancelado => _vistaFinal(
              icono: Icons.block_rounded,
              color: Colores.apagado,
              titulo: 'Cobro cancelado',
              detalle: 'El cobro de ${pesos(c.monto)} se canceló.',
              principal: ('Volver', () => Navigator.pop(context, SalidaCobro.volver)),
            ),
          EstadoCobro.error => _vistaFinal(
              icono: Icons.error_outline_rounded,
              color: Colores.error,
              mascota: true,
              titulo: 'No se pudo cobrar',
              detalle: c.errorMensaje ?? 'Ocurrió un error al crear el cobro.',
              principal: ('Intentar de nuevo', () => Navigator.pop(context, SalidaCobro.regenerar)),
            ),
          // Seguimos escuchando: si el QR sí se creó y alguien paga, la pantalla pasa sola a PAGADO.
          EstadoCobro.incierto => _vistaFinal(
              icono: Icons.help_outline_rounded,
              color: Colores.pendiente,
              mascota: true,
              titulo: 'No sabemos si se generó el QR',
              detalle: 'pey no respondió a tiempo. No hay QR que mostrar y no se generó otro para no cobrar dos veces. '
                  'Si el cliente no ve ningún QR, cancela este y genera uno nuevo.',
              principal: ('Cancelar y generar otro', () => _ocupado ? null : _cancelarYRegenerar()),
            ),
        },
      ),
    );
  }

  /// Liga enviada: se espera el pago (llega por webhook o conciliación) y la pantalla pasa sola a PAGADO.
  Widget _vistaLiga(Cobro c) {
    final negocio = widget.negocio ?? 'Mostrador';
    return SingleChildScrollView(
      padding: const EdgeInsets.fromLTRB(24, 0, 24, 24),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        const Text('Liga de pago', textAlign: TextAlign.center, style: TextStyle(fontSize: 18, color: Colores.apagado, fontWeight: FontWeight.w600)),
        FittedBox(
          child: Text(pesos(c.monto),
              style: const TextStyle(fontSize: 64, fontWeight: FontWeight.w900, letterSpacing: -2, height: 1.1)),
        ),
        Text(c.concepto, textAlign: TextAlign.center, style: const TextStyle(fontSize: 16, color: Colores.apagado)),
        const SizedBox(height: 20),
        Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: Colores.fondo,
            borderRadius: BorderRadius.circular(20),
            border: Border.all(color: Colores.marca, width: 2),
          ),
          child: SelectableText(c.liga ?? 'Creando liga…', style: const TextStyle(fontSize: 15)),
        ),
        const SizedBox(height: 16),
        const Text(
          'El cliente puede pagar con CoDi o con tarjeta (con tarjeta, pey le cobra una comisión). '
          'La liga no se puede anular; Mostrador la da por vencida a las 24 h.',
          textAlign: TextAlign.center,
          style: TextStyle(fontSize: 14, color: Colores.apagado),
        ),
        const SizedBox(height: 16),
        const Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          _Pulso(),
          SizedBox(width: 10),
          Text('Esperando pago', style: TextStyle(fontSize: 16, color: Colores.apagado)),
        ]),
        const SizedBox(height: 20),
        FilledButton.icon(
          key: const Key('compartirLiga'),
          onPressed: c.liga == null ? null : () => compartirLiga(c, negocio),
          icon: const Icon(Icons.send_rounded),
          label: const Text('Compartir otra vez'),
        ),
        const SizedBox(height: 8),
        OutlinedButton.icon(
          style: OutlinedButton.styleFrom(foregroundColor: Colores.error),
          onPressed: _ocupado ? null : _cancelar,
          icon: const Icon(Icons.close_rounded),
          label: const Text('Cancelar cobro'),
        ),
      ]),
    );
  }

  Widget _vistaQr(Cobro c) {
    final restante = c.expiraEn.difference(DateTime.now());
    final seg = restante.inSeconds.clamp(0, 99999);
    final reloj = '${seg ~/ 60}:${(seg % 60).toString().padLeft(2, '0')}';
    return LayoutBuilder(builder: (context, caja) {
      final lado = (caja.maxWidth - 64).clamp(180.0, 380.0).toDouble();
      final ladoQr = lado > caja.maxHeight * 0.45 ? caja.maxHeight * 0.45 : lado;
      return SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(24, 0, 24, 24),
        child: ConstrainedBox(
          constraints: BoxConstraints(minHeight: caja.maxHeight - 24),
          child: Column(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
            Column(children: [
              const Text('Total a pagar', style: TextStyle(fontSize: 18, color: Colores.apagado, fontWeight: FontWeight.w600)),
              FittedBox(
                child: Text(pesos(c.monto),
                    style: const TextStyle(fontSize: 64, fontWeight: FontWeight.w900, letterSpacing: -2, height: 1.1)),
              ),
              Text(c.concepto, style: const TextStyle(fontSize: 16, color: Colores.apagado)),
            ]),
            const SizedBox(height: 16),
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: Colors.white,
                borderRadius: BorderRadius.circular(28),
                border: Border.all(color: Colores.marca, width: 4),
              ),
              child: c.qr == null
                  ? SizedBox.square(dimension: ladoQr, child: const Center(child: CircularProgressIndicator()))
                  : QrImageView(
                      data: c.qr!,
                      size: ladoQr,
                      padding: EdgeInsets.zero,
                      errorCorrectionLevel: QrErrorCorrectLevel.M,
                      semanticsLabel: 'Código QR CoDi para pagar ${pesos(c.monto)}',
                    ),
            ),
            const SizedBox(height: 16),
            const Row(mainAxisAlignment: MainAxisAlignment.center, children: [
              Icon(Icons.phone_iphone_rounded, color: Colores.marca),
              SizedBox(width: 8),
              Flexible(
                child: Text('Escanea con la app de tu banco (CoDi)',
                    textAlign: TextAlign.center, style: TextStyle(fontSize: 19, fontWeight: FontWeight.w700)),
              ),
            ]),
            const SizedBox(height: 8),
            Row(mainAxisAlignment: MainAxisAlignment.center, children: [
              const _Pulso(),
              const SizedBox(width: 10),
              Text('Esperando pago · vence en $reloj',
                  style: const TextStyle(fontSize: 16, color: Colores.apagado, fontFeatures: [FontFeature.tabularFigures()])),
            ]),
            const SizedBox(height: 20),
            Column(children: [
              if (c.esSimulado)
                TextButton.icon(
                  onPressed: _ocupado ? null : _simularPago,
                  icon: const Icon(Icons.science_outlined),
                  label: const Text('Simular pago (solo desarrollo)'),
                ),
              OutlinedButton.icon(
                style: OutlinedButton.styleFrom(foregroundColor: Colores.error),
                onPressed: _ocupado ? null : _cancelar,
                icon: const Icon(Icons.close_rounded),
                label: const Text('Cancelar cobro'),
              ),
            ]),
          ]),
        ),
      );
    });
  }

  Widget _vistaFinal({
    required IconData icono,
    required Color color,
    required String titulo,
    required String detalle,
    required (String, VoidCallback) principal,
    bool mascota = false,
  }) {
    return Padding(
      padding: const EdgeInsets.all(28),
      child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
        if (mascota) const Mascota(pose: Pose.preocupada, alto: 130) else Icon(icono, size: 110, color: color),
        const SizedBox(height: 20),
        Text(titulo, textAlign: TextAlign.center, style: const TextStyle(fontSize: 34, fontWeight: FontWeight.w900)),
        const SizedBox(height: 12),
        Text(detalle, textAlign: TextAlign.center, style: const TextStyle(fontSize: 18, color: Colores.apagado)),
        const SizedBox(height: 36),
        FilledButton(onPressed: principal.$2, child: Text(principal.$1)),
        const SizedBox(height: 10),
        TextButton(onPressed: () => Navigator.pop(context, SalidaCobro.volver), child: const Text('Volver')),
      ]),
    );
  }
}

/// Punto que late mientras se espera el pago.
class _Pulso extends StatefulWidget {
  const _Pulso();
  @override
  State<_Pulso> createState() => _PulsoState();
}

class _PulsoState extends State<_Pulso> with SingleTickerProviderStateMixin {
  late final _a = AnimationController(vsync: this, duration: const Duration(milliseconds: 900))..repeat(reverse: true);
  @override
  void dispose() {
    _a.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => FadeTransition(
        opacity: Tween(begin: 0.25, end: 1.0).animate(_a),
        child: Container(
          width: 12,
          height: 12,
          decoration: const BoxDecoration(color: Colores.pendiente, shape: BoxShape.circle),
        ),
      );
}

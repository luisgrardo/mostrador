import 'dart:ui' as ui;

import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:share_plus/share_plus.dart';

import '../dinero.dart';
import '../mascota.dart';
import '../modelos.dart';
import '../tema.dart';

/// Pantalla de éxito: animación, sonido, vibración y comprobante digital compartible.
class PantallaPagado extends StatefulWidget {
  final Cobro cobro;
  /// Referencia del cobro ("12") y cómo se llama en el giro ("Pedido").
  final String? referencia;
  final String etiquetaReferencia;
  /// Nombre del negocio en el comprobante.
  final String? negocio;
  final List<LineaCuenta> lineas;
  /// true cuando el pago acaba de llegar (suena y vibra); false al abrir un comprobante viejo.
  final bool celebrar;

  const PantallaPagado(
      {super.key,
      required this.cobro,
      this.referencia,
      this.etiquetaReferencia = 'Referencia',
      this.negocio,
      this.lineas = const [],
      this.celebrar = false});

  @override
  State<PantallaPagado> createState() => _PantallaPagadoState();
}

class _PantallaPagadoState extends State<PantallaPagado> with SingleTickerProviderStateMixin {
  late final AnimationController _anim =
      AnimationController(vsync: this, duration: const Duration(milliseconds: 1400));
  final _llaveRecibo = GlobalKey();
  final _audio = AudioPlayer();
  bool _compartiendo = false;

  @override
  void initState() {
    super.initState();
    if (widget.celebrar) {
      _anim.forward();
      _festejar();
    } else {
      _anim.value = 1;
    }
  }

  Future<void> _festejar() async {
    HapticFeedback.heavyImpact();
    try {
      await _audio.play(AssetSource('sonidos/pagado.wav'));
    } catch (_) {
      SystemSound.play(SystemSoundType.alert);
    }
    await Future<void>.delayed(const Duration(milliseconds: 180));
    HapticFeedback.heavyImpact();
    await Future<void>.delayed(const Duration(milliseconds: 180));
    HapticFeedback.mediumImpact();
  }

  @override
  void dispose() {
    _anim.dispose();
    _audio.dispose();
    super.dispose();
  }

  Future<void> _compartir() async {
    setState(() => _compartiendo = true);
    final negocio = widget.negocio ?? 'Mostrador';
    try {
      final limite = _llaveRecibo.currentContext!.findRenderObject()! as RenderRepaintBoundary;
      final imagen = await limite.toImage(pixelRatio: 3);
      final bytes = (await imagen.toByteData(format: ui.ImageByteFormat.png))!.buffer.asUint8List();
      await SharePlus.instance.share(ShareParams(
        files: [XFile.fromData(bytes, mimeType: 'image/png', name: 'comprobante-${widget.cobro.id}.png')],
        fileNameOverrides: ['comprobante-${widget.cobro.id}.png'],
        text: 'Comprobante de pago CoDi · $negocio · ${pesos(widget.cobro.monto)}',
      ));
    } catch (e) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text('No se pudo compartir: $e')));
      }
    } finally {
      if (mounted) setState(() => _compartiendo = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = widget.cobro;
    final entrada = CurvedAnimation(parent: _anim, curve: const Interval(0.45, 1, curve: Curves.easeOutCubic));
    return Scaffold(
      backgroundColor: Colores.fondo,
      body: SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 12, 20, 16),
          child: Column(children: [
            ScaleTransition(
              scale: CurvedAnimation(parent: _anim, curve: const Interval(0, 0.45, curve: Curves.elasticOut)),
              child: Stack(clipBehavior: Clip.none, children: [
                const Mascota(pose: Pose.festeja, alto: 150),
                Positioned(right: -6, bottom: 0, child: _Palomita(animacion: _anim)),
              ]),
            ),
            ScaleTransition(
              scale: CurvedAnimation(parent: _anim, curve: const Interval(0.3, 0.7, curve: Curves.elasticOut)),
              child: const Text('¡Pagado!',
                  style: TextStyle(
                      fontFamily: Tipos.mano, fontVariations: Tipos.manoGruesa, fontSize: 64, fontWeight: FontWeight.w700, color: Colores.pagado, height: 1.1)),
            ),
            FadeTransition(
              opacity: entrada,
              child: Text(pesos(c.monto),
                  style: const TextStyle(fontSize: 44, fontWeight: FontWeight.w900, color: Colores.tinta, height: 1.1)),
            ),
            if (c.textoAlerta != null) ...[
              const SizedBox(height: 14),
              Container(
                padding: const EdgeInsets.all(14),
                decoration: BoxDecoration(color: const Color(0xFFFFF1D6), borderRadius: BorderRadius.circular(14)),
                child: Row(children: [
                  const Icon(Icons.warning_amber_rounded, color: Color(0xFF8A5A00)),
                  const SizedBox(width: 10),
                  Expanded(child: Text(c.textoAlerta!, style: const TextStyle(fontSize: 15, color: Color(0xFF5A3B00)))),
                ]),
              ),
            ],
            const SizedBox(height: 14),
            SlideTransition(
              position: Tween(begin: const Offset(0, 0.25), end: Offset.zero).animate(entrada),
              child: FadeTransition(
                opacity: entrada,
                child: RepaintBoundary(
                  key: _llaveRecibo,
                  child: Comprobante(
                      cobro: c,
                      referencia: widget.referencia,
                      etiquetaReferencia: widget.etiquetaReferencia,
                      negocio: widget.negocio,
                      lineas: widget.lineas),
                ),
              ),
            ),
            const SizedBox(height: 14),
            FadeTransition(
              opacity: entrada,
              child: Column(children: [
                OutlinedButton.icon(
                  onPressed: _compartiendo ? null : _compartir,
                  icon: const Icon(Icons.ios_share_rounded),
                  label: const Text('Compartir comprobante'),
                ),
                const SizedBox(height: 10),
                FilledButton(
                  // Vuelve a donde se cobró (pantalla de cobro, catálogo o historial).
                  onPressed: () => Navigator.pop(context),
                  child: const Text('Listo'),
                ),
              ]),
            ),
          ]),
        ),
      ),
    );
  }
}

/// Círculo verde que aparece y una palomita blanca que se dibuja.
class _Palomita extends StatelessWidget {
  final Animation<double> animacion;
  const _Palomita({required this.animacion});

  @override
  Widget build(BuildContext context) {
    final circulo = CurvedAnimation(parent: animacion, curve: const Interval(0, 0.35, curve: Curves.easeOutBack));
    final trazo = CurvedAnimation(parent: animacion, curve: const Interval(0.25, 0.6, curve: Curves.easeOut));
    return ScaleTransition(
      scale: circulo,
      child: Container(
        width: 58,
        height: 58,
        decoration: BoxDecoration(
          color: Colores.pagado,
          shape: BoxShape.circle,
          border: Border.all(color: Colores.fondo, width: 3),
        ),
        child: AnimatedBuilder(
          animation: trazo,
          builder: (_, __) => CustomPaint(painter: _PintorPalomita(trazo.value)),
        ),
      ),
    );
  }
}

class _PintorPalomita extends CustomPainter {
  final double t;
  _PintorPalomita(this.t);

  @override
  void paint(Canvas canvas, Size s) {
    final ruta = Path()
      ..moveTo(s.width * 0.27, s.height * 0.52)
      ..lineTo(s.width * 0.44, s.height * 0.68)
      ..lineTo(s.width * 0.75, s.height * 0.35);
    final pincel = Paint()
      ..color = Colors.white
      ..style = PaintingStyle.stroke
      ..strokeWidth = 6
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    for (final m in ruta.computeMetrics()) {
      canvas.drawPath(m.extractPath(0, m.length * t), pincel);
    }
  }

  @override
  bool shouldRepaint(_PintorPalomita o) => o.t != t;
}

/// Comprobante digital (se renderiza a PNG para compartir).
class Comprobante extends StatelessWidget {
  final Cobro cobro;
  final String? referencia;
  final String etiquetaReferencia;
  final String? negocio;
  final List<LineaCuenta> lineas;
  const Comprobante(
      {super.key,
      required this.cobro,
      this.referencia,
      this.etiquetaReferencia = 'Referencia',
      this.negocio,
      this.lineas = const []});

  String _fecha(DateTime d) {
    final l = d.toLocal();
    String dos(int n) => n.toString().padLeft(2, '0');
    const meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    return '${l.day} ${meses[l.month - 1]} ${l.year}, ${dos(l.hour)}:${dos(l.minute)}';
  }

  @override
  Widget build(BuildContext context) {
    final negocio = this.negocio ?? 'Mostrador';
    final pago = cobro.pagos.isNotEmpty ? cobro.pagos.first : null;
    const etiqueta = TextStyle(fontSize: 14, color: Colores.apagado);
    const valor = TextStyle(fontSize: 14, fontWeight: FontWeight.w700);
    Widget fila(String a, String b) => Padding(
          padding: const EdgeInsets.symmetric(vertical: 1.5),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(a, style: etiqueta),
            const SizedBox(width: 12),
            Expanded(child: Text(b, textAlign: TextAlign.right, style: valor)),
          ]),
        );
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(20, 16, 20, 16),
      decoration: BoxDecoration(
          color: Colors.white,
          borderRadius: BorderRadius.circular(22),
          border: Border.all(color: Colores.marca, width: 1.5)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Container(
            width: 30,
            height: 30,
            decoration: BoxDecoration(color: Colores.marca, borderRadius: BorderRadius.circular(8)),
            child: const Icon(Icons.storefront_rounded, color: Colors.white, size: 19),
          ),
          const SizedBox(width: 10),
          Expanded(child: Text(negocio, style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w800))),
          const Text('Comprobante', style: etiqueta),
        ]),
        const Divider(height: 18),
        if (lineas.isNotEmpty) ...[
          for (final l in lineas)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 2),
              child: Row(children: [
                Text('${l.cantidad} × ', style: etiqueta),
                Expanded(child: Text(l.producto.nombre, style: const TextStyle(fontSize: 15))),
                Text(pesos(l.subtotal), style: const TextStyle(fontSize: 15)),
              ]),
            ),
          const Divider(height: 16),
        ],
        Row(children: [
          const Text('Total', style: TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
          const Spacer(),
          Text(pesos(cobro.monto), style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w900)),
        ]),
        const SizedBox(height: 12),
        if (referencia != null) fila(etiquetaReferencia, referencia!),
        fila('Concepto', cobro.concepto),
        fila('Fecha de pago', _fecha(cobro.pagadoEn ?? DateTime.now())),
        fila('Método', 'CoDi (transferencia SPEI)'),
        if (pago?.claveRastreo != null) fila('Clave de rastreo', pago!.claveRastreo!),
        fila('Folio Mostrador', cobro.id),
        if (cobro.esSimulado) ...[
          const SizedBox(height: 10),
          const Text('Pago SIMULADO (modo desarrollo). No es un comprobante válido.',
              style: TextStyle(fontSize: 13, color: Colores.error, fontWeight: FontWeight.w700)),
        ],
      ]),
    );
  }
}

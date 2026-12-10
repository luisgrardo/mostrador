import 'package:flutter/material.dart';

import 'tema.dart';

/// Cómo se ve la tiendita según el momento.
enum Pose { saluda, festeja, lee, preocupada }

/// Mascota de Mostrador: una tiendita con toldo dibujada a una tinta, en vector (sin imágenes).
class Mascota extends StatelessWidget {
  final Pose pose;
  final double alto;
  final Color tinta;
  const Mascota({super.key, this.pose = Pose.saluda, this.alto = 120, this.tinta = Colores.marca});

  @override
  Widget build(BuildContext context) {
    return Semantics(
      label: 'Mascota de Mostrador',
      image: true,
      child: SizedBox(
        height: alto,
        width: alto * PintorMascota.ancho / PintorMascota.alto,
        child: CustomPaint(painter: PintorMascota(pose: pose, tinta: tinta)),
      ),
    );
  }
}

/// Dibuja la mascota en una caja de 240 × 190 y la escala al tamaño pedido.
class PintorMascota extends CustomPainter {
  static const ancho = 240.0;
  static const alto = 190.0;
  final Pose pose;
  final Color tinta;
  final Color relleno;
  PintorMascota({required this.pose, this.tinta = Colores.marca, this.relleno = Colores.papel});

  @override
  void paint(Canvas canvas, Size s) {
    final k = (s.width / ancho) < (s.height / alto) ? s.width / ancho : s.height / alto;
    canvas.save();
    canvas.translate((s.width - ancho * k) / 2, (s.height - alto * k) / 2);
    canvas.scale(k);

    final trazo = Paint()
      ..color = tinta
      ..style = PaintingStyle.stroke
      ..strokeWidth = 5
      ..strokeCap = StrokeCap.round
      ..strokeJoin = StrokeJoin.round;
    final lleno = Paint()..color = tinta;
    final papel = Paint()..color = relleno;
    final toldoSuave = Paint()..color = Color.alphaBlend(tinta.withValues(alpha: 0.16), relleno);

    // Cuerpo: un mostrador ligeramente chueco, como hecho a mano.
    final cuerpo = Path()
      ..moveTo(40, 66)
      ..lineTo(39, 165)
      ..lineTo(202, 166)
      ..lineTo(200, 66);
    canvas.drawPath(Path.from(cuerpo)..close(), papel);
    canvas.drawPath(cuerpo, trazo);

    // Toldo con orilla de ondas y rayas.
    final toldo = Path()
      ..moveTo(30, 40)
      ..lineTo(210, 36)
      ..lineTo(214, 62);
    const ondas = 8;
    const paso = (214 - 26) / ondas;
    for (var i = 0; i < ondas; i++) {
      final x0 = 214 - paso * i;
      toldo.quadraticBezierTo(x0 - paso / 2, 80, x0 - paso, 62);
    }
    toldo.close();
    canvas.drawPath(toldo, toldoSuave);
    for (var i = 1; i < ondas; i += 2) {
      final x = 26 + paso * i;
      canvas.drawLine(Offset(x + 2, 39), Offset(x, 62), trazo);
      if (x + paso < 205) canvas.drawLine(Offset(x + paso + 2, 38), Offset(x + paso, 62), trazo);
    }
    canvas.drawPath(toldo, trazo);

    // Patas.
    canvas.drawLine(const Offset(70, 166), const Offset(69, 178), trazo);
    canvas.drawLine(const Offset(170, 166), const Offset(171, 178), trazo);

    switch (pose) {
      case Pose.saluda:
        _ojosFelices(canvas, trazo);
        canvas.drawPath(Path()..moveTo(100, 126)..quadraticBezierTo(121, 144, 142, 125), trazo);
        canvas.drawLine(const Offset(40, 122), const Offset(24, 140), trazo);
        canvas.drawLine(const Offset(201, 116), const Offset(226, 96), trazo);
        canvas.drawLine(const Offset(226, 96), const Offset(224, 86), trazo);
        canvas.drawLine(const Offset(226, 96), const Offset(235, 92), trazo);
      case Pose.festeja:
        _ojosFelices(canvas, trazo);
        final boca = Path()
          ..moveTo(98, 122)
          ..quadraticBezierTo(121, 150, 144, 122)
          ..quadraticBezierTo(121, 130, 98, 122)
          ..close();
        canvas.drawPath(boca, lleno);
        canvas.drawLine(const Offset(40, 104), const Offset(16, 74), trazo);
        canvas.drawLine(const Offset(201, 104), const Offset(224, 74), trazo);
        for (final (a, b) in const [
          (Offset(10, 20), Offset(17, 31)),
          (Offset(230, 16), Offset(223, 27)),
          (Offset(120, 4), Offset(120, 16)),
          (Offset(66, 8), Offset(71, 19)),
          (Offset(176, 8), Offset(170, 19)),
          (Offset(4, 70), Offset(15, 72)),
          (Offset(236, 66), Offset(226, 69)),
        ]) {
          canvas.drawLine(a, b, trazo);
        }
      case Pose.lee:
        canvas.drawCircle(const Offset(82, 106), 5, lleno);
        canvas.drawCircle(const Offset(158, 106), 5, lleno);
        canvas.drawCircle(const Offset(121, 126), 5, trazo);
        final hoja = RRect.fromLTRBR(78, 132, 164, 182, const Radius.circular(4));
        canvas.drawRRect(hoja, papel);
        canvas.drawRRect(hoja, trazo);
        for (final y in const [146.0, 158.0, 170.0]) {
          canvas.drawLine(Offset(90, y), Offset(y == 170 ? 130 : 152, y), trazo..strokeWidth = 3);
        }
        trazo.strokeWidth = 5;
        canvas.drawLine(const Offset(40, 128), const Offset(80, 150), trazo);
        canvas.drawLine(const Offset(201, 128), const Offset(162, 150), trazo);
      case Pose.preocupada:
        canvas.drawCircle(const Offset(80, 106), 5, lleno);
        canvas.drawCircle(const Offset(160, 106), 5, lleno);
        canvas.drawLine(const Offset(68, 90), const Offset(88, 96), trazo);
        canvas.drawLine(const Offset(172, 90), const Offset(152, 96), trazo);
        canvas.drawPath(
          Path()
            ..moveTo(100, 132)
            ..quadraticBezierTo(107, 124, 114, 132)
            ..quadraticBezierTo(121, 140, 128, 132)
            ..quadraticBezierTo(135, 124, 142, 132),
          trazo,
        );
        final gota = Path()
          ..moveTo(222, 64)
          ..quadraticBezierTo(214, 80, 222, 84)
          ..quadraticBezierTo(230, 80, 222, 64);
        canvas.drawPath(gota, trazo);
        canvas.drawLine(const Offset(40, 120), const Offset(26, 142), trazo);
        canvas.drawLine(const Offset(201, 120), const Offset(215, 142), trazo);
    }
    canvas.restore();
  }

  void _ojosFelices(Canvas canvas, Paint trazo) {
    canvas.drawPath(Path()..moveTo(72, 106)..quadraticBezierTo(80, 96, 88, 106), trazo);
    canvas.drawPath(Path()..moveTo(152, 106)..quadraticBezierTo(160, 96, 168, 106), trazo);
  }

  @override
  bool shouldRepaint(PintorMascota o) => o.pose != pose || o.tinta != tinta || o.relleno != relleno;
}

/// Nombre de la app en letra manuscrita.
class Logotipo extends StatelessWidget {
  final double tamano;
  final Color color;
  const Logotipo({super.key, this.tamano = 40, this.color = Colores.marca});

  @override
  Widget build(BuildContext context) => Text(
    'Mostrador',
    style: TextStyle(fontFamily: Tipos.mano, fontVariations: Tipos.manoGruesa, fontSize: tamano, fontWeight: FontWeight.w700, color: color, height: 1),
  );
}

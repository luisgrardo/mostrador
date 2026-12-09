import 'package:flutter/material.dart';

import '../api.dart';
import '../dinero.dart';
import '../main.dart';
import '../modelos.dart';
import '../tema.dart';
import 'cobro.dart';
import 'pagado.dart';

/// Lista de cobros del backend con su estado y total cobrado.
class PantallaHistorial extends StatefulWidget {
  const PantallaHistorial({super.key});
  @override
  State<PantallaHistorial> createState() => _PantallaHistorialState();
}

class _PantallaHistorialState extends State<PantallaHistorial> {
  late Future<List<Cobro>> _cobros;

  @override
  void initState() {
    super.initState();
    _cobros = TiendaScope.leer(context).api.listar();
  }

  Future<void> _recargar() async {
    setState(() => _cobros = TiendaScope.leer(context).api.listar());
    await _cobros;
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Cobros')),
      body: FutureBuilder<List<Cobro>>(
        future: _cobros,
        builder: (context, snap) {
          if (snap.connectionState != ConnectionState.done) return const Center(child: CircularProgressIndicator());
          if (snap.hasError) {
            final msg = snap.error is ApiException ? (snap.error as ApiException).mensaje : '${snap.error}';
            return Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  const Icon(Icons.cloud_off_rounded, size: 64, color: Colores.apagado),
                  const SizedBox(height: 12),
                  Text(msg, textAlign: TextAlign.center, style: const TextStyle(fontSize: 16)),
                  const SizedBox(height: 16),
                  OutlinedButton(onPressed: _recargar, child: const Text('Reintentar')),
                ]),
              ),
            );
          }
          final cobros = snap.data!;
          final pagados = cobros.where((c) => c.estado == EstadoCobro.pagado);
          final total = pagados.fold(0, (s, c) => s + c.monto);
          return RefreshIndicator(
            onRefresh: _recargar,
            child: ListView(padding: const EdgeInsets.all(16), children: [
              Card(
                color: Colores.marca,
                child: Padding(
                  padding: const EdgeInsets.all(20),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    const Text('Cobrado', style: TextStyle(color: Colors.white70, fontSize: 16)),
                    Text(pesos(total),
                        style: const TextStyle(color: Colors.white, fontSize: 38, fontWeight: FontWeight.w900)),
                    Text('${pagados.length} pago${pagados.length == 1 ? '' : 's'} en los últimos ${cobros.length} cobros',
                        style: const TextStyle(color: Colors.white70, fontSize: 15)),
                  ]),
                ),
              ),
              const SizedBox(height: 12),
              if (cobros.isEmpty)
                const Padding(
                  padding: EdgeInsets.all(32),
                  child: Text('Aún no hay cobros', textAlign: TextAlign.center, style: TextStyle(fontSize: 16)),
                ),
              for (final c in cobros)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: Card(
                    child: ListTile(
                      contentPadding: const EdgeInsets.symmetric(horizontal: 18, vertical: 6),
                      title: Text(pesos(c.monto), style: const TextStyle(fontSize: 20, fontWeight: FontWeight.w800)),
                      subtitle: Text('${c.concepto}\n${_hora(c.creadoEn)}', style: const TextStyle(fontSize: 14)),
                      isThreeLine: true,
                      trailing: ChipEstado(c),
                      onTap: () => _abrir(c),
                    ),
                  ),
                ),
            ]),
          );
        },
      ),
    );
  }

  void _abrir(Cobro c) {
    if (c.estado == EstadoCobro.pagado) {
      final r = TiendaScope.leer(context).recibo(c.id);
      Navigator.push(context,
          MaterialPageRoute(
              builder: (_) =>
                  PantallaPagado(
                      cobro: c,
                      referencia: r?.referencia,
                      etiquetaReferencia: r?.etiqueta ?? 'Referencia',
                      negocio: r?.negocio,
                      lineas: r?.lineas ?? const [])));
    } else if (c.estado == EstadoCobro.pendiente || c.estado == EstadoCobro.incierto) {
      Navigator.push(context, MaterialPageRoute(builder: (_) => PantallaCobro(cobroInicial: c)))
          .then((_) => _recargar());
    }
  }

  String _hora(DateTime d) {
    final l = d.toLocal();
    String dos(int n) => n.toString().padLeft(2, '0');
    return '${dos(l.day)}/${dos(l.month)} ${dos(l.hour)}:${dos(l.minute)}';
  }
}

class ChipEstado extends StatelessWidget {
  final Cobro cobro;
  const ChipEstado(this.cobro, {super.key});

  @override
  Widget build(BuildContext context) {
    final (texto, color) = switch (cobro.estado) {
      EstadoCobro.pagado => ('Pagado', Colores.pagado),
      EstadoCobro.pendiente => ('Pendiente', Colores.pendiente),
      EstadoCobro.cancelado => ('Cancelado', Colores.apagado),
      EstadoCobro.expirado => ('Expirado', Colores.apagado),
      EstadoCobro.error => ('Error', Colores.error),
      EstadoCobro.incierto => ('Sin confirmar', Colores.pendiente),
    };
    return Column(mainAxisAlignment: MainAxisAlignment.center, crossAxisAlignment: CrossAxisAlignment.end, children: [
      Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
        decoration: BoxDecoration(color: color.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(8)),
        child: Text(texto, style: TextStyle(color: color, fontWeight: FontWeight.w800)),
      ),
      if (cobro.alerta != null) const Icon(Icons.warning_amber_rounded, color: Colores.pendiente, size: 18),
    ]);
  }
}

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
  /// Resumen de hoy calculado por el servidor; null si no se pudo obtener.
  late Future<ResumenDia?> _resumen;

  @override
  void initState() {
    super.initState();
    _cargar();
  }

  void _cargar() {
    final api = TiendaScope.leer(context).api;
    _cobros = api.listar();
    _resumen = api.resumenDia().then<ResumenDia?>((r) => r).catchError((_) => null);
  }

  Future<void> _recargar() async {
    setState(_cargar);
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
          return RefreshIndicator(
            onRefresh: _recargar,
            child: ListView(padding: const EdgeInsets.all(16), children: [
              FutureBuilder<ResumenDia?>(
                future: _resumen,
                builder: (context, r) => TarjetaHoy(resumen: r.data, cargando: r.connectionState != ConnectionState.done),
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

const _meses = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

/// "2026-12-09" -> "9 dic".
String fechaCorta(String fecha) {
  final p = fecha.split('-');
  if (p.length != 3) return fecha;
  final mes = int.tryParse(p[1]) ?? 0;
  return '${int.tryParse(p[2]) ?? p[2]} ${mes >= 1 && mes <= 12 ? _meses[mes - 1] : p[1]}';
}

String _pagos(int n) => '$n pago${n == 1 ? '' : 's'}';

/// Tarjeta verde con el resumen de hoy que calcula el servidor. Al tocarla, detalle por persona y negocio.
class TarjetaHoy extends StatelessWidget {
  final ResumenDia? resumen;
  final bool cargando;
  const TarjetaHoy({super.key, required this.resumen, this.cargando = false});

  @override
  Widget build(BuildContext context) {
    final r = resumen;
    const suave = TextStyle(color: Colores.apagado, fontSize: 15);
    return Card(
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: r == null ? null : () => _detalle(context, r),
        child: Padding(
          padding: const EdgeInsets.all(20),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(r == null ? 'Hoy' : 'Hoy · ${fechaCorta(r.fecha)}', style: const TextStyle(color: Colores.marca, fontSize: 16, fontWeight: FontWeight.w600)),
            if (r == null)
              Text(cargando ? 'Calculando…' : 'Resumen no disponible',
                  style: const TextStyle(color: Colores.tinta, fontSize: 22, fontWeight: FontWeight.w800))
            else ...[
              Text('${pesos(r.total.pagado)} cobrado',
                  style: const TextStyle(color: Colores.tinta, fontSize: 34, fontWeight: FontWeight.w900)),
              Row(children: [
                Expanded(
                  child: Text(
                    _pagos(r.total.pagados) +
                        (r.total.pendientes == 0
                            ? ''
                            : ' · ${r.total.pendientes} pendiente${r.total.pendientes == 1 ? '' : 's'} (${pesos(r.total.pendiente)})'),
                    style: suave,
                  ),
                ),
                const Text('Ver detalle ›', style: TextStyle(color: Colores.marca, fontSize: 15, fontWeight: FontWeight.w700)),
              ]),
            ],
          ]),
        ),
      ),
    );
  }

  void _detalle(BuildContext context, ResumenDia r) {
    Widget fila(FilaResumen f) => ListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(f.nombre, style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
          subtitle: Text(_pagos(f.pagados) +
              (f.pendientes == 0 ? '' : ' · ${f.pendientes} pendiente${f.pendientes == 1 ? '' : 's'} (${pesos(f.pendiente)})')),
          trailing: Text(pesos(f.pagado), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
        );
    const titulo = TextStyle(fontSize: 14, fontWeight: FontWeight.w800, color: Colores.apagado);
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (_) => SafeArea(
        child: ListView(shrinkWrap: true, padding: const EdgeInsets.fromLTRB(20, 0, 20, 20), children: [
          Text('Hoy · ${fechaCorta(r.fecha)}', style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w900)),
          const Text('Hora de la Ciudad de México. Lo calcula el servidor.', style: TextStyle(color: Colores.apagado)),
          const SizedBox(height: 12),
          if (r.porPersona.isEmpty) const Text('Aún no hay cobros hoy.', style: TextStyle(fontSize: 16)),
          if (r.porPersona.isNotEmpty) ...[
            const Text('QUIÉN COBRÓ', style: titulo),
            for (final f in r.porPersona) fila(f),
          ],
          if (r.porNegocio.length > 1) ...[
            const SizedBox(height: 8),
            const Text('POR NEGOCIO', style: titulo),
            for (final f in r.porNegocio) fila(f),
          ],
        ]),
      ),
    );
  }
}

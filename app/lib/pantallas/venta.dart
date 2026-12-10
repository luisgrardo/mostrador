import 'package:flutter/material.dart';

import '../api.dart';
import '../dinero.dart';
import '../main.dart';
import '../modelos.dart';
import '../tema.dart';
import 'cobro.dart';
import 'negocios.dart';

/// Cobro por cantidad (p. ej. "dos boletos"): se eligen productos y cantidades, el servidor cotiza
/// con su catálogo y, tras confirmar, genera el QR. Mismo flujo que usa el agente por MCP.
class PantallaVenta extends StatefulWidget {
  final Negocio negocio;
  const PantallaVenta({super.key, required this.negocio});

  @override
  State<PantallaVenta> createState() => _PantallaVentaState();
}

class _PantallaVentaState extends State<PantallaVenta> {
  final _cantidades = <String, int>{};
  bool _ocupado = false;

  int get _articulos => _cantidades.values.fold(0, (s, n) => s + n);

  void _cambiar(String id, int delta) => setState(() {
        final n = ((_cantidades[id] ?? 0) + delta).clamp(0, 999);
        n == 0 ? _cantidades.remove(id) : _cantidades[id] = n;
      });

  void _aviso(String m) {
    if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));
  }

  Future<void> _cotizar() async {
    final api = TiendaScope.leer(context).api;
    setState(() => _ocupado = true);
    try {
      final cot = await api.cotizar(widget.negocio.id, _cantidades);
      if (!mounted) return;
      // La liga de pey siempre deposita en la cuenta principal: solo se ofrece en esos negocios.
      final canal = await showModalBottomSheet<String>(
        context: context,
        isScrollControlled: true,
        showDragHandle: true,
        builder: (_) => _HojaCotizacion(cot, permiteLiga: widget.negocio.destinoModo == 'principal'),
      );
      if (canal != null && mounted) await _confirmar(cot, canal);
    } on ApiException catch (e) {
      _aviso(e.mensaje);
    } finally {
      if (mounted) setState(() => _ocupado = false);
    }
  }

  Future<void> _confirmar(Cotizacion cot, String canal) async {
    final api = TiendaScope.leer(context).api;
    final r = await api.confirmar(cot.id, canal: canal);
    if (!mounted) return;
    // Liga: se abre la hoja de compartir de Android (WhatsApp u otra app). El operador envía; la app no.
    if (r.cobro.esLiga && r.cobro.liga != null && r.cobro.estado == EstadoCobro.pendiente) {
      await compartirLiga(r.cobro, widget.negocio.nombre);
      if (!mounted) return;
    }
    final salida = await Navigator.push<SalidaCobro>(
      context,
      MaterialPageRoute(
        builder: (_) => PantallaCobro(
          cobroInicial: r.cobro,
          titulo: widget.negocio.nombre,
          negocio: widget.negocio.nombre,
          lineas: cot.lineas.map((l) => l.comoLineaCuenta()).toList(),
        ),
      ),
    );
    if (!mounted) return;
    if (salida == SalidaCobro.regenerar) {
      // QR vencido o incierto y cancelado: se cotiza de nuevo con los precios actuales.
      return _cotizar();
    }
    try {
      final final_ = await api.obtener(r.cobro.id);
      if (final_.estado == EstadoCobro.pagado) setState(_cantidades.clear);
    } catch (_) {}
  }

  @override
  Widget build(BuildContext context) {
    final n = widget.negocio;
    final productos = n.productosActivos;
    return Scaffold(
      appBar: AppBar(
        title: Text(n.nombre),
        actions: [Padding(padding: const EdgeInsets.only(right: 16), child: Center(child: ChipModo(n.cobro)))],
      ),
      body: CustomScrollView(slivers: [
        // Con categorías: una sección por categoría (los productos sin categoría van al final).
        for (final g in gruposPorCategoria(productos)) ...[
          if (g.categoria != null || gruposPorCategoria(productos).length > 1)
            SliverPadding(
              padding: const EdgeInsets.fromLTRB(20, 14, 20, 0),
              sliver: SliverToBoxAdapter(
                child: Text(g.categoria ?? 'Otros',
                    style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: Colores.marcaOscuro)),
              ),
            ),
          SliverPadding(
            padding: const EdgeInsets.fromLTRB(20, 8, 20, 8),
            sliver: SliverGrid.builder(
              gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(
                maxCrossAxisExtent: 260,
                mainAxisSpacing: 12,
                crossAxisSpacing: 12,
                childAspectRatio: 0.95,
              ),
              itemCount: g.productos.length,
              itemBuilder: (_, i) {
                final p = g.productos[i];
              final cant = _cantidades[p.id!] ?? 0;
              return Card(
                clipBehavior: Clip.antiAlias,
                child: InkWell(
                  onTap: () => _cambiar(p.id!, 1),
                  child: Padding(
                    padding: const EdgeInsets.all(16),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(p.nombre, maxLines: 2, overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 19, fontWeight: FontWeight.w800)),
                      const SizedBox(height: 4),
                      Text(pesos(p.precio), style: const TextStyle(fontSize: 20, color: Colores.marca, fontWeight: FontWeight.w800)),
                      const Spacer(),
                      Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
                        IconButton.filledTonal(
                          tooltip: 'Quitar uno',
                          onPressed: cant == 0 ? null : () => _cambiar(p.id!, -1),
                          icon: const Icon(Icons.remove_rounded),
                        ),
                        Text('$cant', style: const TextStyle(fontSize: 28, fontWeight: FontWeight.w900)),
                        IconButton.filled(tooltip: 'Agregar uno', onPressed: () => _cambiar(p.id!, 1), icon: const Icon(Icons.add_rounded)),
                      ]),
                    ]),
                  ),
                ),
              );
              },
            ),
          ),
        ],
      ]),
      bottomNavigationBar: SafeArea(
        child: Container(
          padding: const EdgeInsets.fromLTRB(20, 12, 20, 12),
          decoration: const BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
            boxShadow: [BoxShadow(color: Color(0x14000000), blurRadius: 16, offset: Offset(0, -4))],
          ),
          child: FilledButton(
            onPressed: _articulos == 0 || _ocupado ? null : _cotizar,
            child: _ocupado
                ? const SizedBox.square(dimension: 26, child: CircularProgressIndicator(strokeWidth: 3, color: Colors.white))
                : Text(_articulos == 0 ? 'Elige productos' : 'Cotizar $_articulos artículo${_articulos == 1 ? '' : 's'}'),
          ),
        ),
      ),
    );
  }
}

/// Desglose calculado por el servidor. Confirmar es lo único que genera el QR.
class _HojaCotizacion extends StatelessWidget {
  final Cotizacion cot;
  final bool permiteLiga;
  const _HojaCotizacion(this.cot, {this.permiteLiga = false});

  @override
  Widget build(BuildContext context) {
    final solo = cot.cobro == ModoCobro.soloCotizacion;
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(24, 0, 24, 20),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            Expanded(child: Text(cot.negocio, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800))),
            ChipModo(cot.cobro),
          ]),
          const SizedBox(height: 12),
          for (final l in cot.lineas)
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 3),
              child: Row(children: [
                Expanded(child: Text('${l.cantidad} × ${l.nombre}  (${pesos(l.precioUnitario)} c/u)', style: const TextStyle(fontSize: 16))),
                Text(pesos(l.subtotal), style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
              ]),
            ),
          const Divider(height: 24),
          Row(children: [
            const Expanded(child: Text('Total', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800))),
            Text(pesos(cot.total), style: const TextStyle(fontSize: 32, fontWeight: FontWeight.w900)),
          ]),
          const SizedBox(height: 4),
          const Text('Calculado por el servidor con el catálogo actual.', style: TextStyle(fontSize: 13, color: Colores.apagado)),
          const SizedBox(height: 16),
          if (solo) ...[
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(color: const Color(0xFFECEAE6), borderRadius: BorderRadius.circular(14)),
              child: const Text(
                'Solo cotización: este negocio no tiene una cuenta de cobro autorizada, así que no se genera QR. '
                'Configúrala en el negocio para cobrar.',
                style: TextStyle(fontSize: 15),
              ),
            ),
            const SizedBox(height: 12),
            OutlinedButton(onPressed: () => Navigator.pop(context), child: const Text('Cerrar')),
          ] else ...[
            FilledButton(onPressed: () => Navigator.pop(context, 'qr'), child: Text('Confirmar y cobrar ${pesos(cot.total)}')),
            if (permiteLiga) ...[
              const SizedBox(height: 8),
              OutlinedButton.icon(
                key: const Key('enviarLiga'),
                onPressed: () => Navigator.pop(context, 'liga'),
                icon: const Icon(Icons.send_rounded),
                label: const Text('Enviar liga por WhatsApp'),
              ),
            ],
            const SizedBox(height: 8),
            TextButton(onPressed: () => Navigator.pop(context), child: const Text('Corregir')),
          ],
        ]),
      ),
    );
  }
}

/// Agrupa en el orden del catálogo; los productos sin categoría van al final.
List<({String? categoria, List<ProductoNegocio> productos})> gruposPorCategoria(List<ProductoNegocio> productos) {
  final orden = <String?>[];
  for (final p in productos) {
    if (p.categoria != null && !orden.contains(p.categoria)) orden.add(p.categoria);
  }
  if (productos.any((p) => p.categoria == null)) orden.add(null);
  return [for (final c in orden) (categoria: c, productos: productos.where((p) => p.categoria == c).toList())];
}

import 'package:flutter/material.dart';

import '../api.dart';
import '../dinero.dart';
import '../main.dart';
import '../modelos.dart';
import '../tema.dart';
import 'cobro.dart';

/// Cuenta de una mesa: agregar consumos del menú y cobrar.
class PantallaCuenta extends StatefulWidget {
  final String mesaId;
  const PantallaCuenta({super.key, required this.mesaId});

  @override
  State<PantallaCuenta> createState() => _PantallaCuentaState();
}

class _PantallaCuentaState extends State<PantallaCuenta> {
  bool _creando = false;

  Future<void> _cobrar() async {
    final tienda = TiendaScope.leer(context);
    final mesa = tienda.mesa(widget.mesaId);
    if (mesa.total <= 0) return;
    setState(() => _creando = true);
    try {
      Cobro? cobro;
      // Si la mesa ya tiene un cobro pendiente por el mismo monto, lo reutilizamos (no generamos otro QR).
      if (mesa.cobroId != null) {
        try {
          final previo = await tienda.api.obtener(mesa.cobroId!);
          // Si ya lo pagaron (p. ej. con la app cerrada), mostramos el PAGADO en vez de cobrar otra vez.
          // Un cobro incierto tampoco se reemplaza a ciegas: se muestra y el mesero decide.
          if (previo.estado == EstadoCobro.pendiente && previo.monto == mesa.total ||
              previo.estado == EstadoCobro.pagado ||
              previo.estado == EstadoCobro.incierto) {
            cobro = previo;
          }
          if (previo.estado == EstadoCobro.pendiente && previo.monto != mesa.total) {
            await tienda.api.cancelar(previo.id); // cambió la cuenta: el QR anterior ya no aplica
          }
        } catch (_) {}
      }
      cobro ??= await tienda.api.crearCobro(
        monto: textoDe(mesa.total),
        concepto: mesa.concepto(tienda.negocio),
        referencia: mesa.nombre,
      );
      tienda.asignarCobro(mesa, cobro.id);
      if (!mounted) return;
      final salida = await Navigator.push<SalidaCobro>(
        context,
        MaterialPageRoute(builder: (_) => PantallaCobro(cobroInicial: cobro!, mesaId: mesa.id)),
      );
      if (salida == SalidaCobro.regenerar && mounted) {
        setState(() => _creando = false);
        tienda.asignarCobro(mesa, null);
        return _cobrar();
      }
    } on ApiException catch (e) {
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        builder: (_) => AlertDialog(
          icon: const Icon(Icons.error_outline_rounded, color: Colores.error, size: 40),
          title: const Text('No se pudo crear el cobro'),
          content: Text(e.mensaje, style: const TextStyle(fontSize: 16)),
          actions: [TextButton(onPressed: () => Navigator.pop(context), child: const Text('Entendido'))],
        ),
      );
    } finally {
      if (mounted) setState(() => _creando = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final tienda = TiendaScope.of(context);
    final mesa = tienda.mesa(widget.mesaId);
    final cats = tienda.menu.categorias;
    return DefaultTabController(
      length: cats.length,
      child: Scaffold(
        appBar: AppBar(
          title: Text(mesa.nombre),
          actions: [
            if (mesa.ocupada)
              IconButton(
                tooltip: 'Vaciar cuenta',
                icon: const Icon(Icons.delete_outline_rounded),
                onPressed: () async {
                  final ok = await showDialog<bool>(
                    context: context,
                    builder: (_) => AlertDialog(
                      title: Text('¿Vaciar ${mesa.nombre}?'),
                      content: const Text('Se quitarán todos los consumos.'),
                      actions: [
                        TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('No')),
                        FilledButton(
                          style: FilledButton.styleFrom(minimumSize: const Size(100, 44)),
                          onPressed: () => Navigator.pop(context, true),
                          child: const Text('Vaciar', style: TextStyle(fontSize: 16)),
                        ),
                      ],
                    ),
                  );
                  if (ok == true) tienda.cerrarMesa(mesa);
                },
              ),
          ],
          bottom: TabBar(
            isScrollable: true,
            tabAlignment: TabAlignment.start,
            labelStyle: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800),
            tabs: [for (final c in cats) Tab(text: '${c.icono}  ${c.nombre}')],
          ),
        ),
        body: TabBarView(children: [
          for (final c in cats)
            GridView.builder(
              padding: const EdgeInsets.all(16),
              gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(
                maxCrossAxisExtent: 200,
                mainAxisSpacing: 12,
                crossAxisSpacing: 12,
                childAspectRatio: 1.25,
              ),
              itemCount: c.productos.length,
              itemBuilder: (_, i) => _TarjetaProducto(
                producto: c.productos[i],
                cantidad: mesa.lineas.where((l) => l.producto.id == c.productos[i].id).firstOrNull?.cantidad ?? 0,
                onTap: () => tienda.agregar(mesa, c.productos[i]),
              ),
            ),
        ]),
        bottomNavigationBar: _PanelCuenta(mesa: mesa, creando: _creando, onCobrar: _cobrar),
      ),
    );
  }
}

class _TarjetaProducto extends StatelessWidget {
  final Producto producto;
  final int cantidad;
  final VoidCallback onTap;
  const _TarjetaProducto({required this.producto, required this.cantidad, required this.onTap});

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.white,
      borderRadius: BorderRadius.circular(18),
      child: InkWell(
        borderRadius: BorderRadius.circular(18),
        onTap: onTap,
        child: Stack(children: [
          Padding(
            padding: const EdgeInsets.all(14),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(producto.nombre,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700, height: 1.15)),
              const Spacer(),
              Text(pesos(producto.precio),
                  style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800, color: Colores.marca)),
            ]),
          ),
          if (cantidad > 0)
            Positioned(
              top: 8,
              right: 8,
              child: CircleAvatar(
                radius: 14,
                backgroundColor: Colores.marca,
                child: Text('$cantidad',
                    style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800, fontSize: 13)),
              ),
            ),
        ]),
      ),
    );
  }
}

class _PanelCuenta extends StatelessWidget {
  final Mesa mesa;
  final bool creando;
  final VoidCallback onCobrar;
  const _PanelCuenta({required this.mesa, required this.creando, required this.onCobrar});

  @override
  Widget build(BuildContext context) {
    final tienda = TiendaScope.of(context);
    return Container(
      decoration: const BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.vertical(top: Radius.circular(26)),
        boxShadow: [BoxShadow(color: Color(0x14000000), blurRadius: 20, offset: Offset(0, -4))],
      ),
      padding: const EdgeInsets.fromLTRB(20, 14, 20, 16),
      child: SafeArea(
        top: false,
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          if (mesa.lineas.isEmpty)
            const Padding(
              padding: EdgeInsets.symmetric(vertical: 10),
              child: Text('Toca un producto para agregarlo a la cuenta',
                  style: TextStyle(fontSize: 16, color: Colores.apagado)),
            )
          else
            ConstrainedBox(
              constraints: const BoxConstraints(maxHeight: 170),
              child: ListView(shrinkWrap: true, children: [
                for (final l in mesa.lineas)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 2),
                    child: Row(children: [
                      _BotonCantidad(icono: Icons.remove_rounded, onTap: () => tienda.quitar(mesa, l.producto)),
                      SizedBox(
                        width: 34,
                        child: Text('${l.cantidad}',
                            textAlign: TextAlign.center,
                            style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w800)),
                      ),
                      _BotonCantidad(icono: Icons.add_rounded, onTap: () => tienda.agregar(mesa, l.producto)),
                      const SizedBox(width: 12),
                      Expanded(
                          child: Text(l.producto.nombre,
                              overflow: TextOverflow.ellipsis, style: const TextStyle(fontSize: 16))),
                      Text(pesos(l.subtotal), style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
                    ]),
                  ),
              ]),
            ),
          const SizedBox(height: 12),
          FilledButton(
            onPressed: mesa.total > 0 && !creando ? onCobrar : null,
            child: creando
                ? const SizedBox(width: 26, height: 26, child: CircularProgressIndicator(strokeWidth: 3, color: Colors.white))
                : Text(mesa.total > 0 ? 'Cobrar ${pesos(mesa.total)}' : 'Cobrar'),
          ),
        ]),
      ),
    );
  }
}

class _BotonCantidad extends StatelessWidget {
  final IconData icono;
  final VoidCallback onTap;
  const _BotonCantidad({required this.icono, required this.onTap});

  @override
  Widget build(BuildContext context) => Material(
        color: Colores.fondo,
        shape: const CircleBorder(),
        child: InkWell(
          customBorder: const CircleBorder(),
          onTap: onTap,
          child: Padding(padding: const EdgeInsets.all(6), child: Icon(icono, size: 20)),
        ),
      );
}

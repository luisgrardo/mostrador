import 'package:flutter/material.dart';

import '../dinero.dart';
import '../main.dart';
import '../modelos.dart';
import '../tema.dart';
import 'ajustes.dart';
import 'cuenta.dart';
import 'historial.dart';
import 'negocios.dart';

class PantallaMesas extends StatelessWidget {
  const PantallaMesas({super.key});

  @override
  Widget build(BuildContext context) {
    final tienda = TiendaScope.of(context);
    final ocupadas = tienda.mesas.where((m) => m.ocupada).length;
    return Scaffold(
      appBar: AppBar(
        title: Row(children: [
          Container(
            width: 34,
            height: 34,
            decoration: BoxDecoration(color: Colores.marca, borderRadius: BorderRadius.circular(10)),
            child: const Icon(Icons.storefront_rounded, color: Colors.white, size: 22),
          ),
          const SizedBox(width: 10),
          const Flexible(child: Text('Mostrador', overflow: TextOverflow.ellipsis)),
        ]),
        actions: [
          IconButton(
            tooltip: 'Otros negocios',
            icon: const Icon(Icons.store_mall_directory_outlined),
            onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const PantallaNegocios())),
          ),
          IconButton(
            tooltip: 'Cobros',
            icon: const Icon(Icons.receipt_long_rounded),
            onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const PantallaHistorial())),
          ),
          IconButton(
            tooltip: 'Ajustes',
            icon: const Icon(Icons.settings_rounded),
            onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const PantallaAjustes())),
          ),
        ],
      ),
      body: CustomScrollView(slivers: [
        SliverPadding(
          padding: const EdgeInsets.fromLTRB(20, 4, 20, 16),
          sliver: SliverToBoxAdapter(
            child: Text(
              '${tienda.negocio} · ${ocupadas == 0 ? 'todas las mesas libres' : '$ocupadas mesa${ocupadas == 1 ? '' : 's'} abierta${ocupadas == 1 ? '' : 's'}'}',
              style: const TextStyle(fontSize: 16, color: Colores.apagado, fontWeight: FontWeight.w600),
            ),
          ),
        ),
        SliverPadding(
          padding: const EdgeInsets.symmetric(horizontal: 16),
          sliver: SliverGrid(
            gridDelegate: const SliverGridDelegateWithMaxCrossAxisExtent(
              maxCrossAxisExtent: 220,
              mainAxisSpacing: 14,
              crossAxisSpacing: 14,
              childAspectRatio: 1.05,
            ),
            delegate: SliverChildBuilderDelegate(
              (context, i) => _TarjetaMesa(mesa: tienda.mesas[i]),
              childCount: tienda.mesas.length,
            ),
          ),
        ),
        SliverPadding(
          padding: const EdgeInsets.all(16),
          sliver: SliverToBoxAdapter(
            child: TextButton.icon(
              onPressed: tienda.nuevaMesa,
              icon: const Icon(Icons.add_rounded),
              label: const Text('Agregar mesa', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
            ),
          ),
        ),
      ]),
    );
  }
}

class _TarjetaMesa extends StatelessWidget {
  final Mesa mesa;
  const _TarjetaMesa({required this.mesa});

  @override
  Widget build(BuildContext context) {
    final ocupada = mesa.ocupada;
    final cobrando = mesa.cobroId != null;
    final fondo = ocupada ? Colores.marca : Colors.white;
    final tinta = ocupada ? Colors.white : Colores.tinta;
    return Material(
      color: fondo,
      borderRadius: BorderRadius.circular(22),
      child: InkWell(
        borderRadius: BorderRadius.circular(22),
        onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => PantallaCuenta(mesaId: mesa.id))),
        child: Padding(
          padding: const EdgeInsets.all(18),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Icon(mesa.id == 'llevar' ? Icons.takeout_dining_rounded : Icons.table_restaurant_rounded,
                  color: ocupada ? Colors.white70 : Colores.apagado),
              const Spacer(),
              if (cobrando)
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                  decoration: BoxDecoration(color: Colores.pendiente, borderRadius: BorderRadius.circular(8)),
                  child: const Text('COBRANDO',
                      style: TextStyle(color: Colors.white, fontSize: 11, fontWeight: FontWeight.w800)),
                ),
            ]),
            const Spacer(),
            Text(mesa.nombre, style: TextStyle(fontSize: 22, fontWeight: FontWeight.w800, color: tinta)),
            const SizedBox(height: 4),
            Text(
              ocupada ? '${pesos(mesa.total)} · ${mesa.articulos} art.' : 'Libre',
              style: TextStyle(fontSize: 16, color: ocupada ? Colors.white : Colores.apagado, fontWeight: FontWeight.w600),
            ),
          ]),
        ),
      ),
    );
  }
}

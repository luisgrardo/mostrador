import 'package:flutter/material.dart';

import 'ajustes.dart';
import 'historial.dart';
import 'negocios.dart';

/// Marco de la app con la barra inferior: Negocios, Cobros y Ajustes.
/// Cada pestaña se vuelve a cargar al elegirla, para que siempre muestre datos frescos.
class PantallaInicio extends StatefulWidget {
  const PantallaInicio({super.key});

  @override
  State<PantallaInicio> createState() => _PantallaInicioState();
}

class _PantallaInicioState extends State<PantallaInicio> {
  int _pestana = 0;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: switch (_pestana) {
        0 => const PantallaNegocios(),
        1 => const PantallaHistorial(),
        _ => PantallaAjustes(enPestana: true, alGuardar: () => setState(() => _pestana = 0)),
      },
      bottomNavigationBar: SafeArea(
        minimum: const EdgeInsets.fromLTRB(12, 0, 12, 10),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(26),
          child: NavigationBar(
            selectedIndex: _pestana,
            onDestinationSelected: (i) => setState(() => _pestana = i),
            destinations: const [
              NavigationDestination(icon: Icon(Icons.storefront_outlined), label: 'Negocios'),
              NavigationDestination(icon: Icon(Icons.receipt_long_outlined), label: 'Cobros'),
              NavigationDestination(icon: Icon(Icons.settings_outlined), label: 'Ajustes'),
            ],
          ),
        ),
      ),
    );
  }
}

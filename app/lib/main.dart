import 'package:flutter/material.dart';

import 'estado.dart';
import 'pantallas/ajustes.dart';
import 'pantallas/negocios.dart';
import 'tema.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final tienda = await Tienda.cargar();
  runApp(MostradorApp(tienda: tienda));
}

/// Da acceso a la Tienda a toda la app y redibuja cuando cambia.
class TiendaScope extends InheritedNotifier<Tienda> {
  const TiendaScope({super.key, required Tienda tienda, required super.child}) : super(notifier: tienda);

  static Tienda of(BuildContext context) => context.dependOnInheritedWidgetOfExactType<TiendaScope>()!.notifier!;
  static Tienda leer(BuildContext context) => context.getInheritedWidgetOfExactType<TiendaScope>()!.notifier!;
}

class MostradorApp extends StatelessWidget {
  final Tienda tienda;
  const MostradorApp({super.key, required this.tienda});

  @override
  Widget build(BuildContext context) {
    return TiendaScope(
      tienda: tienda,
      child: MaterialApp(
        title: 'Mostrador',
        debugShowCheckedModeBanner: false,
        theme: temaMostrador(),
        home: tienda.configurada ? const PantallaNegocios() : const PantallaAjustes(primeraVez: true),
      ),
    );
  }
}

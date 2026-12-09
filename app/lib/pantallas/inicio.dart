import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../api.dart';
import '../dinero.dart';
import '../main.dart';
import '../modelos.dart';
import '../tema.dart';
import 'ajustes.dart';
import 'cobro.dart';
import 'historial.dart';
import 'negocios.dart';
import 'venta.dart';

/// Convierte lo que escribe el operador ("350", "350.5", "1,350.50") a centavos. null si no es un monto válido.
int? centavosDeEntrada(String texto) {
  final limpio = texto.trim().replaceAll(',', '').replaceAll(r'$', '').replaceAll(' ', '');
  if (limpio.isEmpty) return null;
  try {
    final c = centavosDe(limpio);
    return c > 0 ? c : null;
  } on FormatException {
    return null;
  }
}

/// Pantalla principal: cobrar un monto. Funciona igual con el token del dueño o con el de un operador;
/// el servidor decide la cuenta, aplica el tope y solo deja cobrar en los negocios permitidos.
class PantallaInicio extends StatefulWidget {
  const PantallaInicio({super.key});

  @override
  State<PantallaInicio> createState() => _PantallaInicioState();
}

class _PantallaInicioState extends State<PantallaInicio> {
  late Future<({Yo yo, List<Negocio> negocios})> _datos = _cargar();
  final _monto = TextEditingController();
  final _referencia = TextEditingController();
  final _detalle = TextEditingController();
  String? _negocioId;
  bool _ocupado = false;

  @override
  void initState() {
    super.initState();
    _monto.addListener(() => setState(() {}));
  }

  @override
  void dispose() {
    _monto.dispose();
    _referencia.dispose();
    _detalle.dispose();
    super.dispose();
  }

  Future<({Yo yo, List<Negocio> negocios})> _cargar() async {
    final tienda = TiendaScope.leer(context);
    final api = tienda.api;
    final r = await (api.yo(), api.listarNegocios()).wait;
    final activos = r.$2.where((n) => n.activo).toList();
    if (_negocioId == null || !activos.any((n) => n.id == _negocioId)) {
      final guardado = tienda.negocioActual;
      _negocioId = activos.any((n) => n.id == guardado) ? guardado : activos.firstOrNull?.id;
    }
    return (yo: r.$1, negocios: activos);
  }

  void _recargar() {
    setState(() {
      _datos = _cargar();
    });
  }

  void _aviso(String m) {
    if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));
  }

  void _limpiar() {
    _monto.clear();
    _referencia.clear();
    _detalle.clear();
  }

  /// "Confirmar y cobrar": el operador ya vio el monto en el botón. Cotiza y confirma en un paso.
  Future<void> _cobrar(Negocio n, int centavos) async {
    final api = TiendaScope.leer(context).api;
    setState(() => _ocupado = true);
    try {
      final cot = await api.cotizarMonto(n.id, textoDe(centavos), referencia: _referencia.text, detalle: _detalle.text);
      if (cot.cobro == ModoCobro.soloCotizacion) {
        if (!mounted) return;
        await showDialog<void>(
          context: context,
          builder: (_) => AlertDialog(
            title: Text('Cotización: ${pesos(cot.total)}'),
            content: Text('${n.nombre} no tiene una cuenta de cobro autorizada, así que no se genera QR. '
                'El dueño puede configurarla en Negocios.'),
            actions: [TextButton(onPressed: () => Navigator.pop(context), child: const Text('Entendido'))],
          ),
        );
        return;
      }
      final r = await api.confirmar(cot.id);
      if (!mounted) return;
      final salida = await Navigator.push<SalidaCobro>(
        context,
        MaterialPageRoute(
          builder: (_) => PantallaCobro(
            cobroInicial: r.cobro,
            titulo: n.nombre,
            negocio: n.nombre,
            referencia: _referencia.text.trim().isEmpty ? null : _referencia.text.trim(),
            etiquetaReferencia: n.giro.referencia,
            lineas: cot.lineas.map((l) => l.comoLineaCuenta()).toList(),
          ),
        ),
      );
      if (!mounted) return;
      // Cobro incierto cancelado por el operador: se genera otro solo si él lo pide de nuevo.
      if (salida == SalidaCobro.regenerar) {
        _aviso('Cobro anterior cancelado. Revisa el monto y vuelve a cobrar.');
        return;
      }
      final final_ = await api.obtener(r.cobro.id);
      if (final_.estado == EstadoCobro.pagado) _limpiar();
    } on ApiException catch (e) {
      _aviso(e.mensaje);
    } finally {
      if (mounted) setState(() => _ocupado = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return FutureBuilder(
      future: _datos,
      builder: (context, snap) {
        final datos = snap.data;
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
              const Flexible(child: Text('Cobrar', overflow: TextOverflow.ellipsis)),
            ]),
            actions: [
              if (datos?.yo.esAdmin ?? false)
                IconButton(
                  tooltip: 'Negocios',
                  icon: const Icon(Icons.store_mall_directory_outlined),
                  onPressed: () async {
                    await Navigator.push(context, MaterialPageRoute(builder: (_) => const PantallaNegocios()));
                    _recargar();
                  },
                ),
              IconButton(
                tooltip: 'Cobros',
                icon: const Icon(Icons.receipt_long_rounded),
                onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const PantallaHistorial())),
              ),
              IconButton(
                tooltip: 'Ajustes',
                icon: const Icon(Icons.settings_rounded),
                onPressed: () async {
                  await Navigator.push(context, MaterialPageRoute(builder: (_) => const PantallaAjustes()));
                  _recargar();
                },
              ),
            ],
          ),
          body: switch (snap.connectionState) {
            ConnectionState.done when snap.hasError => _Error(
                mensaje: snap.error is ApiException ? (snap.error as ApiException).mensaje : '${snap.error}',
                onReintentar: _recargar,
              ),
            ConnectionState.done => _cuerpo(datos!),
            _ => const Center(child: CircularProgressIndicator()),
          },
        );
      },
    );
  }

  Widget _cuerpo(({Yo yo, List<Negocio> negocios}) d) {
    if (d.negocios.isEmpty) {
      return _SinNegocios(
        esAdmin: d.yo.esAdmin,
        onCrear: () async {
          await Navigator.push(context, MaterialPageRoute(builder: (_) => const PantallaNegocios()));
          _recargar();
        },
      );
    }
    final n = d.negocios.firstWhere((x) => x.id == _negocioId, orElse: () => d.negocios.first);
    final centavos = centavosDeEntrada(_monto.text);
    final sobreTope = centavos != null && centavos > d.yo.maxCobro;
    final puede = centavos != null && !sobreTope && d.yo.cobrosActivos && !_ocupado;
    final solo = n.cobro == ModoCobro.soloCotizacion;

    return Column(children: [
      Expanded(
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 4, 20, 20), children: [
          if (d.negocios.length > 1)
            DropdownButtonFormField<String>(
              value: n.id,
              decoration: const InputDecoration(labelText: 'Negocio'),
              items: [for (final x in d.negocios) DropdownMenuItem(value: x.id, child: Text(x.nombre))],
              onChanged: (id) {
                if (id == null) return;
                setState(() => _negocioId = id);
                TiendaScope.leer(context).elegirNegocio(id);
              },
            )
          else
            Text(n.nombre, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w800)),
          const SizedBox(height: 6),
          Row(children: [
            ChipModo(n.cobro),
            const SizedBox(width: 8),
            Flexible(
              child: Text('${n.giro.etiqueta} · tope por cobro ${pesos(d.yo.maxCobro)}',
                  style: const TextStyle(fontSize: 14, color: Colores.apagado)),
            ),
          ]),
          if (!d.yo.cobrosActivos) ...[
            const SizedBox(height: 12),
            const _Banner('Los cobros nuevos están pausados por el comercio. Puedes consultar los cobros en curso.'),
          ],
          const SizedBox(height: 18),
          TextField(
            key: const Key('monto'),
            controller: _monto,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.,]'))],
            style: const TextStyle(fontSize: 40, fontWeight: FontWeight.w900),
            decoration: InputDecoration(
              labelText: 'Monto',
              prefixText: r'$ ',
              hintText: '0.00',
              errorText: sobreTope ? 'Supera el tope por cobro de ${pesos(d.yo.maxCobro)}' : null,
            ),
          ),
          const SizedBox(height: 14),
          TextField(
            key: const Key('referencia'),
            controller: _referencia,
            maxLength: 60,
            textCapitalization: TextCapitalization.sentences,
            decoration: InputDecoration(labelText: '${n.giro.referencia} (opcional)', hintText: n.giro.ejemploReferencia),
          ),
          const SizedBox(height: 6),
          TextField(
            key: const Key('detalle'),
            controller: _detalle,
            maxLength: 140,
            textCapitalization: TextCapitalization.sentences,
            decoration: InputDecoration(labelText: 'Detalle (opcional)', hintText: n.giro.ejemploDetalle),
          ),
          if (n.productosActivos.isNotEmpty) ...[
            const SizedBox(height: 4),
            OutlinedButton.icon(
              onPressed: () => Navigator.push(context, MaterialPageRoute(builder: (_) => PantallaVenta(negocio: n))),
              icon: const Icon(Icons.grid_view_rounded),
              label: Text('Cobrar con catálogo (${n.giro.articulos(n.productosActivos.length)})'),
            ),
          ],
        ]),
      ),
      SafeArea(
        child: Container(
          padding: const EdgeInsets.fromLTRB(20, 12, 20, 12),
          decoration: const BoxDecoration(
            color: Colors.white,
            borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
            boxShadow: [BoxShadow(color: Color(0x14000000), blurRadius: 16, offset: Offset(0, -4))],
          ),
          child: FilledButton(
            key: const Key('cobrar'),
            onPressed: puede ? () => _cobrar(n, centavos) : null,
            child: _ocupado
                ? const SizedBox.square(dimension: 26, child: CircularProgressIndicator(strokeWidth: 3, color: Colors.white))
                : Text(centavos == null
                    ? 'Escribe el monto'
                    : solo
                        ? 'Cotizar ${pesos(centavos)}'
                        : 'Confirmar y cobrar ${pesos(centavos)}'),
          ),
        ),
      ),
    ]);
  }
}

class _Banner extends StatelessWidget {
  final String texto;
  const _Banner(this.texto);

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(color: Colores.pendiente.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(14)),
        child: Text(texto, style: const TextStyle(fontSize: 15)),
      );
}

class _SinNegocios extends StatelessWidget {
  final bool esAdmin;
  final VoidCallback onCrear;
  const _SinNegocios({required this.esAdmin, required this.onCrear});

  @override
  Widget build(BuildContext context) => Center(
        child: Padding(
          padding: const EdgeInsets.all(32),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            const Icon(Icons.storefront_outlined, size: 56, color: Colores.apagado),
            const SizedBox(height: 12),
            Text(
              esAdmin
                  ? 'Crea tu primer negocio: nombre, giro y cuenta de cobro.'
                  : 'Aún no tienes negocios asignados. Pídele al dueño que te dé acceso.',
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 17),
            ),
            if (esAdmin) ...[
              const SizedBox(height: 16),
              FilledButton(onPressed: onCrear, child: const Text('Crear negocio')),
            ],
          ]),
        ),
      );
}

class _Error extends StatelessWidget {
  final String mensaje;
  final VoidCallback onReintentar;
  const _Error({required this.mensaje, required this.onReintentar});

  @override
  Widget build(BuildContext context) => Center(
        child: Padding(
          padding: const EdgeInsets.all(32),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            const Icon(Icons.cloud_off_rounded, size: 48, color: Colores.error),
            const SizedBox(height: 12),
            Text(mensaje, textAlign: TextAlign.center, style: const TextStyle(fontSize: 16)),
            const SizedBox(height: 16),
            OutlinedButton(onPressed: onReintentar, child: const Text('Reintentar')),
          ]),
        ),
      );
}

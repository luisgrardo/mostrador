import 'package:flutter/material.dart';

import '../api.dart';
import '../estado.dart';
import '../impresora.dart';
import '../main.dart';
import '../tema.dart';
import '../mascota.dart';
import 'inicio.dart';

/// Conexión con el backend: URL y token (del dueño o de un operador). Nada de pey vive en el teléfono.
class PantallaAjustes extends StatefulWidget {
  final bool primeraVez;
  /// Vive como pestaña de la barra inferior: al guardar no cierra la pantalla, avisa con alGuardar.
  final bool enPestana;
  final VoidCallback? alGuardar;
  const PantallaAjustes({super.key, this.primeraVez = false, this.enPestana = false, this.alGuardar});

  @override
  State<PantallaAjustes> createState() => _PantallaAjustesState();
}

class _PantallaAjustesState extends State<PantallaAjustes> {
  late final _url = TextEditingController(text: TiendaScope.leer(context).url);
  late final _token = TextEditingController(text: TiendaScope.leer(context).token);
  late final _impresora = TextEditingController(text: TiendaScope.leer(context).impresoraRed);
  bool _imprimiendo = false;
  bool _verToken = false;
  bool _probando = false;
  String? _resultado;
  bool _ok = false;

  @override
  void dispose() {
    _url.dispose();
    _token.dispose();
    _impresora.dispose();
    super.dispose();
  }

  Future<bool> _probar() async {
    setState(() {
      _probando = true;
      _resultado = null;
    });
    try {
      final api = MostradorApi(url: _url.text.trim(), token: _token.text.trim());
      final salud = await api.salud();
      final yo = await api.yo(); // valida el token
      final modo = salud['proveedor'] == 'pey' ? 'pey (producción)' : 'SIMULADO (desarrollo)';
      final quien = yo.esAdmin ? 'dueño del comercio' : 'operador ${yo.nombre}';
      _ok = true;
      _resultado = 'Conectado como $quien. Modo de cobro: $modo';
    } on ApiException catch (e) {
      _ok = false;
      _resultado = e.codigo == 'NO_AUTORIZADO' ? 'El token no es válido para este servidor.' : e.mensaje;
    } finally {
      if (mounted) setState(() => _probando = false);
    }
    return _ok;
  }

  /// Guarda la impresora y manda un ticket de prueba con un QR que no cobra nada.
  Future<void> _imprimirPrueba() async {
    final tienda = TiendaScope.leer(context);
    final mensajero = ScaffoldMessenger.of(context);
    setState(() => _imprimiendo = true);
    await tienda.guardarImpresoraRed(_impresora.text);
    String aviso;
    try {
      await Impresora.imprimir(
        TicketQr.construir(qr: 'Mostrador: prueba de impresora', monto: 'Prueba', negocio: 'Mostrador'),
        red: tienda.impresoraRed,
      );
      aviso = 'Ticket de prueba impreso';
    } on ErrorImpresora catch (e) {
      aviso = e.mensaje;
    }
    if (!mounted) return;
    setState(() => _imprimiendo = false);
    mensajero
      ..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(aviso)));
  }

  Future<void> _guardar() async {
    if (!await _probar()) return;
    if (!mounted) return;
    await TiendaScope.leer(context).guardarAjustes(url: _url.text, token: _token.text);
    if (!mounted) return;
    if (widget.primeraVez) {
      Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => const PantallaInicio()));
    } else if (widget.enPestana) {
      ScaffoldMessenger.of(context)
        ..hideCurrentSnackBar()
        ..showSnackBar(const SnackBar(content: Text('Ajustes guardados')));
      widget.alGuardar?.call();
    } else {
      Navigator.pop(context);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(widget.primeraVez ? 'Bienvenido' : 'Ajustes')),
      body: ListView(padding: const EdgeInsets.all(20), children: [
        if (widget.primeraVez) ...[
          const Center(child: Mascota(alto: 130)),
          const SizedBox(height: 8),
          const Center(child: Logotipo(tamano: 46)),
          const SizedBox(height: 16),
          const Padding(
            padding: EdgeInsets.only(bottom: 20),
            child: Text(
              'Conecta la app con tu servidor de Mostrador. Usa el token que te dio el dueño del comercio '
              '(un token de operador basta para cobrar). La API key de pey nunca se guarda en el teléfono.',
              style: TextStyle(fontSize: 16, color: Colores.apagado),
            ),
          ),
        ],
        TextField(
          controller: _url,
          keyboardType: TextInputType.url,
          autocorrect: false,
          decoration: InputDecoration(
            labelText: 'URL del servidor',
            helperText: 'Ej. https://mi-mostrador.fly.dev · emulador: ${Tienda.urlPorOmision}',
          ),
        ),
        const SizedBox(height: 16),
        TextField(
          controller: _token,
          obscureText: !_verToken,
          autocorrect: false,
          enableSuggestions: false,
          decoration: InputDecoration(
            labelText: 'Token de Mostrador',
            suffixIcon: IconButton(
              icon: Icon(_verToken ? Icons.visibility_off_rounded : Icons.visibility_rounded),
              onPressed: () => setState(() => _verToken = !_verToken),
            ),
          ),
        ),
        const SizedBox(height: 16),
        if (_resultado != null)
          Container(
            padding: const EdgeInsets.all(14),
            margin: const EdgeInsets.only(bottom: 16),
            decoration: BoxDecoration(
              color: (_ok ? Colores.pagado : Colores.error).withValues(alpha: 0.12),
              borderRadius: BorderRadius.circular(14),
            ),
            child: Row(children: [
              Icon(_ok ? Icons.check_circle_rounded : Icons.error_outline_rounded,
                  color: _ok ? Colores.pagado : Colores.error),
              const SizedBox(width: 10),
              Expanded(child: Text(_resultado!, style: const TextStyle(fontSize: 15))),
            ]),
          ),
        OutlinedButton(onPressed: _probando ? null : _probar, child: const Text('Probar conexión')),
        const SizedBox(height: 12),
        FilledButton(
          onPressed: _probando ? null : _guardar,
          child: _probando
              ? const SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 3, color: Colors.white))
              : const Text('Guardar'),
        ),
        if (!widget.primeraVez) ...[
          const SizedBox(height: 32),
          const Divider(),
          const SizedBox(height: 12),
          const Text('Impresora de tickets', style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
          const SizedBox(height: 12),
          TextField(
            key: const Key('impresoraRed'),
            controller: _impresora,
            keyboardType: TextInputType.url,
            autocorrect: false,
            decoration: const InputDecoration(
              labelText: 'Impresora de red (IP:puerto)',
              helperText: 'Ej. 192.168.1.74:9101 · vacío: impresora USB con cable OTG',
            ),
            onChanged: TiendaScope.leer(context).guardarImpresoraRed,
          ),
          const SizedBox(height: 12),
          OutlinedButton.icon(
            key: const Key('imprimirPrueba'),
            onPressed: _imprimiendo ? null : _imprimirPrueba,
            icon: const Icon(Icons.print_rounded),
            label: Text(_imprimiendo ? 'Imprimiendo…' : 'Imprimir prueba'),
          ),
        ],
      ]),
    );
  }
}

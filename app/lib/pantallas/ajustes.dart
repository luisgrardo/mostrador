import 'package:flutter/material.dart';

import '../api.dart';
import '../estado.dart';
import '../main.dart';
import '../tema.dart';
import 'mesas.dart';

/// Conexión con el backend (URL y token de Mostrador) y edición del menú en JSON.
class PantallaAjustes extends StatefulWidget {
  final bool primeraVez;
  const PantallaAjustes({super.key, this.primeraVez = false});

  @override
  State<PantallaAjustes> createState() => _PantallaAjustesState();
}

class _PantallaAjustesState extends State<PantallaAjustes> {
  late final _url = TextEditingController(text: TiendaScope.leer(context).url);
  late final _token = TextEditingController(text: TiendaScope.leer(context).token);
  bool _verToken = false;
  bool _probando = false;
  String? _resultado;
  bool _ok = false;

  @override
  void dispose() {
    _url.dispose();
    _token.dispose();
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
      await api.listar(limite: 1); // valida el token
      final modo = salud['proveedor'] == 'pey' ? 'pey (producción)' : 'SIMULADO (desarrollo)';
      _ok = true;
      _resultado = 'Conectado. Modo de cobro: $modo';
    } on ApiException catch (e) {
      _ok = false;
      _resultado = e.codigo == 'NO_AUTORIZADO' ? 'El token no es válido para este servidor.' : e.mensaje;
    } finally {
      if (mounted) setState(() => _probando = false);
    }
    return _ok;
  }

  Future<void> _guardar() async {
    if (!await _probar()) return;
    if (!mounted) return;
    await TiendaScope.leer(context).guardarAjustes(url: _url.text, token: _token.text);
    if (!mounted) return;
    if (widget.primeraVez) {
      Navigator.pushReplacement(context, MaterialPageRoute(builder: (_) => const PantallaMesas()));
    } else {
      Navigator.pop(context);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(widget.primeraVez ? 'Bienvenido a Mostrador' : 'Ajustes')),
      body: ListView(padding: const EdgeInsets.all(20), children: [
        if (widget.primeraVez)
          const Padding(
            padding: EdgeInsets.only(bottom: 20),
            child: Text(
              'Conecta la app con tu servidor de Mostrador. El token es el MOSTRADOR_TOKEN de tu backend; '
              'la API key de pey nunca se guarda en el teléfono.',
              style: TextStyle(fontSize: 16, color: Colores.apagado),
            ),
          ),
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
          const Divider(height: 48),
          ListTile(
            contentPadding: EdgeInsets.zero,
            leading: const Icon(Icons.restaurant_menu_rounded),
            title: const Text('Editar menú (JSON)', style: TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
            subtitle: const Text('Productos, precios y nombre del negocio'),
            trailing: const Icon(Icons.chevron_right_rounded),
            onTap: () => Navigator.push(context, MaterialPageRoute(builder: (_) => const PantallaMenuJson())),
          ),
        ],
      ]),
    );
  }
}

class PantallaMenuJson extends StatefulWidget {
  const PantallaMenuJson({super.key});
  @override
  State<PantallaMenuJson> createState() => _PantallaMenuJsonState();
}

class _PantallaMenuJsonState extends State<PantallaMenuJson> {
  late final _texto = TextEditingController(text: TiendaScope.leer(context).menuJson);
  String? _error;

  @override
  void dispose() {
    _texto.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final tienda = TiendaScope.leer(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Menú'), actions: [
        TextButton(
          onPressed: () async {
            await tienda.restaurarMenu();
            setState(() {
              _texto.text = tienda.menuJson;
              _error = null;
            });
          },
          child: const Text('Restaurar ejemplo'),
        ),
      ]),
      body: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(children: [
          Expanded(
            child: TextField(
              controller: _texto,
              maxLines: null,
              expands: true,
              textAlignVertical: TextAlignVertical.top,
              style: const TextStyle(fontFamily: 'monospace', fontSize: 13),
              decoration: InputDecoration(errorText: _error, errorMaxLines: 3),
            ),
          ),
          const SizedBox(height: 12),
          FilledButton(
            onPressed: () async {
              final err = await tienda.guardarMenu(_texto.text);
              if (err != null) {
                setState(() => _error = err);
              } else if (context.mounted) {
                Navigator.pop(context);
              }
            },
            child: const Text('Guardar menú'),
          ),
        ]),
      ),
    );
  }
}

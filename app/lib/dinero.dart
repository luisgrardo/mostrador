/// Dinero en la app: centavos enteros por dentro, string "150.50" hacia el backend.
/// Nunca se usan doubles para montos.
library;

final _montoRe = RegExp(r'^(\d{1,9})(?:\.(\d{1,2}))?$');

/// "150.5" o "150.50" -> 15050. Lanza FormatException si no es válido.
int centavosDe(String texto) {
  final m = _montoRe.firstMatch(texto.trim());
  if (m == null) throw FormatException('Monto inválido: $texto');
  final enteros = int.parse(m.group(1)!);
  final dec = (m.group(2) ?? '').padRight(2, '0');
  return enteros * 100 + int.parse(dec);
}

/// 15050 -> "150.50" (formato que espera el backend).
String textoDe(int centavos) {
  final signo = centavos < 0 ? '-' : '';
  final abs = centavos.abs();
  return '$signo${abs ~/ 100}.${(abs % 100).toString().padLeft(2, '0')}';
}

/// 124550 -> "$1,245.50"
String pesos(int centavos) {
  final signo = centavos < 0 ? '-' : '';
  final abs = centavos.abs();
  final enteros = (abs ~/ 100).toString();
  final buf = StringBuffer();
  for (var i = 0; i < enteros.length; i++) {
    if (i > 0 && (enteros.length - i) % 3 == 0) buf.write(',');
    buf.write(enteros[i]);
  }
  return '$signo\$$buf.${(abs % 100).toString().padLeft(2, '0')}';
}

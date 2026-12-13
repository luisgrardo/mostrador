import 'package:flutter/material.dart';

/// Identidad de Mostrador: tinta azul cobalto sobre papel crema, como una tiendita dibujada a mano.
/// Los estados de cobro (pagado, pendiente, error) tienen colores propios para no confundirse con la marca.
class Colores {
  static const marca = Color(0xFF1F4FA3);
  static const marcaOscuro = Color(0xFF173C7D);
  static const marcaSuave = Color(0xFFDCE6F7);
  static const pagado = Color(0xFF2E8B57);
  /// Rojo de las notas a mano (solo adorno, nunca para errores).
  static const notaRoja = Color(0xFFD8343A);
  static const fondo = Color(0xFFF7F1E1);
  static const papel = Color(0xFFFFFDF7);
  static const tinta = Color(0xFF1A1F2E);
  static const pendiente = Color(0xFFE59A12);
  static const error = Color(0xFFC8372D);
  static const apagado = Color(0xFF5B6B8C);
}

/// Letra manuscrita solo para la marca y los festejos; montos, botones y datos van en letra normal.
/// Caveat es variable: el grosor se pide con [manoGruesa].
class Tipos {
  static const mano = 'Caveat';
  static const manoGruesa = [FontVariation('wght', 700)];
}

ThemeData temaMostrador() {
  final esquema = ColorScheme.fromSeed(
    seedColor: Colores.marca,
    primary: Colores.marca,
    onPrimary: Colors.white,
    secondary: Colores.marca,
    surface: Colores.papel,
    error: Colores.error,
  );
  final base = ThemeData(useMaterial3: true, colorScheme: esquema, scaffoldBackgroundColor: Colores.fondo);
  final borde = RoundedRectangleBorder(
    borderRadius: BorderRadius.circular(18),
    side: const BorderSide(color: Colores.marca, width: 1.5),
  );
  return base.copyWith(
    appBarTheme: const AppBarTheme(
      backgroundColor: Colores.fondo,
      foregroundColor: Colores.marca,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
      titleTextStyle: TextStyle(fontSize: 24, fontWeight: FontWeight.w800, color: Colores.marca, letterSpacing: -0.5),
    ),
    textTheme: base.textTheme.apply(bodyColor: Colores.tinta, displayColor: Colores.tinta),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        backgroundColor: Colores.marca,
        foregroundColor: Colors.white,
        minimumSize: const Size.fromHeight(64),
        textStyle: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(32)),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        foregroundColor: Colores.marca,
        minimumSize: const Size.fromHeight(56),
        side: const BorderSide(color: Colores.marca, width: 1.5),
        textStyle: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(28)),
      ),
    ),
    floatingActionButtonTheme: const FloatingActionButtonThemeData(
      backgroundColor: Colores.marca,
      foregroundColor: Colors.white,
      elevation: 0,
      highlightElevation: 0,
      shape: StadiumBorder(),
    ),
    cardTheme: CardThemeData(color: Colores.papel, elevation: 0, margin: EdgeInsets.zero, shape: borde),
    dividerTheme: const DividerThemeData(color: Color(0x331F4FA3)),
    chipTheme: base.chipTheme.copyWith(
      backgroundColor: Colores.papel,
      side: const BorderSide(color: Colores.marca),
      labelStyle: const TextStyle(color: Colores.marca),
    ),
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: Colores.marca,
      indicatorColor: Colors.white24,
      height: 66,
      elevation: 0,
      iconTheme: WidgetStateProperty.resolveWith(
        (s) => IconThemeData(color: s.contains(WidgetState.selected) ? Colors.white : Colors.white70),
      ),
      labelTextStyle: WidgetStateProperty.resolveWith(
        (s) => TextStyle(
          fontSize: 12,
          color: s.contains(WidgetState.selected) ? Colors.white : Colors.white70,
          fontWeight: s.contains(WidgetState.selected) ? FontWeight.w700 : FontWeight.w500,
        ),
      ),
    ),
    bottomSheetTheme: const BottomSheetThemeData(backgroundColor: Colores.fondo),
    dialogTheme: const DialogThemeData(backgroundColor: Colores.fondo),
    snackBarTheme: const SnackBarThemeData(backgroundColor: Colores.marcaOscuro, behavior: SnackBarBehavior.floating),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: Colores.papel,
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(14)),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(14),
        borderSide: const BorderSide(color: Color(0x661F4FA3)),
      ),
    ),
  );
}

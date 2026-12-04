import 'package:flutter/material.dart';

/// Paleta de Mostrador: verde "pagado" como color de marca, tipografía grande para leer a distancia.
class Colores {
  static const marca = Color(0xFF0E7C5A);
  static const marcaOscuro = Color(0xFF075A41);
  static const pagado = Color(0xFF12A36F);
  static const fondo = Color(0xFFF6F4EF);
  static const tinta = Color(0xFF1C1B19);
  static const pendiente = Color(0xFFE59A12);
  static const error = Color(0xFFC8372D);
  static const apagado = Color(0xFF7A7670);
}

ThemeData temaMostrador() {
  final esquema = ColorScheme.fromSeed(
    seedColor: Colores.marca,
    primary: Colores.marca,
    surface: Colors.white,
    error: Colores.error,
  );
  final base = ThemeData(useMaterial3: true, colorScheme: esquema, scaffoldBackgroundColor: Colores.fondo);
  return base.copyWith(
    appBarTheme: const AppBarTheme(
      backgroundColor: Colores.fondo,
      foregroundColor: Colores.tinta,
      elevation: 0,
      scrolledUnderElevation: 0,
      centerTitle: false,
      titleTextStyle: TextStyle(fontSize: 24, fontWeight: FontWeight.w800, color: Colores.tinta, letterSpacing: -0.5),
    ),
    textTheme: base.textTheme.apply(bodyColor: Colores.tinta, displayColor: Colores.tinta),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size.fromHeight(64),
        textStyle: const TextStyle(fontSize: 22, fontWeight: FontWeight.w800),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        minimumSize: const Size.fromHeight(56),
        textStyle: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
      ),
    ),
    cardTheme: CardTheme(
      color: Colors.white,
      elevation: 0,
      margin: EdgeInsets.zero,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(20)),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: Colors.white,
      border: OutlineInputBorder(borderRadius: BorderRadius.circular(14)),
    ),
  );
}

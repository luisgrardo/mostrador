import { describe, expect, it } from 'vitest';
import { MontoInvalidoError, aCentavos, aNumeroPey, aTexto, desdeNumeroPey } from '../src/money.js';

describe('montos', () => {
  it.each([
    ['150', 15000],
    ['150.5', 15050],
    ['150.50', 15050],
    ['0.01', 1],
    [' 12.30 ', 1230],
    [150.5, 15050],
    [1, 100],
    ['1000000.00', 100000000],
  ])('acepta %j -> %i centavos', (entrada, centavos) => {
    expect(aCentavos(entrada)).toBe(centavos);
  });

  it.each([
    ['0'],
    ['0.00'],
    ['-5'],
    [-5],
    [0],
    ['1.234'],
    [1.005],
    [0.1 + 0.2],
    ['10,50'],
    ['abc'],
    [''],
    ['1e3'],
    ['01.00'],
    ['1000000.01'],
    [Number.NaN],
    [Number.POSITIVE_INFINITY],
    [null],
    [undefined],
  ])('rechaza %j', (entrada) => {
    expect(() => aCentavos(entrada)).toThrow(MontoInvalidoError);
  });

  it('formatea siempre con 2 decimales', () => {
    expect(aTexto(15050)).toBe('150.50');
    expect(aTexto(1)).toBe('0.01');
    expect(aTexto(100)).toBe('1.00');
  });

  it('convierte de y hacia el number de pey sin errores de float', () => {
    expect(aNumeroPey(15050)).toBe(150.5);
    expect(aNumeroPey(1)).toBe(0.01);
    expect(desdeNumeroPey(0.1 + 0.2)).toBe(30);
    expect(desdeNumeroPey(102.5)).toBe(10250);
    expect(desdeNumeroPey(19.99)).toBe(1999);
  });
});

import { assertEquals } from 'jsr:@std/assert@1';
import { palabrasNombre, nombreBuscable } from './busqueda.js';

Deno.test('palabras del nombre sin comodines', () => {
  assertEquals(palabrasNombre('Ana  Pérez'), ['Ana', 'Pérez']);
  assertEquals(palabrasNombre('a_b%c'), ['a', 'b', 'c']);
  for (const q of ['%%%', ',,,', '***', '___', '(((', '\\\\\\', ' % _ ']) assertEquals(palabrasNombre(q), [], q);
});

Deno.test('nombre buscable: al menos 3 letras tras limpiar', () => {
  for (const q of ['%%%', ',,,', '***', '___', '(((', 'a,,', 'a_b', '% a %']) assertEquals(nombreBuscable(q), false, q);
  assertEquals(nombreBuscable('Ana'), true);
  assertEquals(nombreBuscable('ab c'), true);
  assertEquals(nombreBuscable('Mar_'), true);
});

Deno.test('comillas y dos puntos se limpian: PostgREST las rechazaría en el filtro or', () => {
  assertEquals(palabrasNombre('ab"c'), ['ab', 'c']);
  assertEquals(palabrasNombre('a:b'), ['a', 'b']);
  assertEquals(palabrasNombre('Ana "la" Pérez: (x)'), ['Ana', 'la', 'Pérez', 'x']);
  for (const q of ['"""', ':::', '":"']) assertEquals(palabrasNombre(q), [], q);
  assertEquals(nombreBuscable('"a":'), false);
});

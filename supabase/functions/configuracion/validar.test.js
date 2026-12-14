// deno test supabase/functions/configuracion/
import { assertEquals } from 'jsr:@std/assert@1';
import { parseFirma, parseModo } from './validar.js';

const PNG = 'data:image/png;base64,';

Deno.test('parseFirma acepta un PNG en data URL', () => {
  assertEquals(parseFirma(`${PNG}AAAA`), { firma: `${PNG}AAAA`, error: null });
});

Deno.test('parseFirma rechaza lo que no es un PNG en base64', () => {
  for (const malo of ['data:image/svg+xml;base64,AAAA', 'data:image/jpeg;base64,AAAA', 'javascript:alert(1)', `${PNG}`, `${PNG}AA AA`, `${PNG}<script>`, '', 'hola', 123, null, undefined, {}]) {
    const r = parseFirma(malo);
    assertEquals(r.firma, null, `debía rechazar ${String(malo).slice(0, 30)}`);
    assertEquals(typeof r.error, 'string');
  }
});

Deno.test('parseFirma respeta el máximo de 300000 caracteres', () => {
  assertEquals(parseFirma(PNG + 'A'.repeat(300000 - PNG.length)).error, null);
  assertEquals(typeof parseFirma(PNG + 'A'.repeat(300001 - PNG.length)).error, 'string');
});

Deno.test('parseModo solo acepta un booleano en demo', () => {
  assertEquals(parseModo({ demo: true }), { demo: true, error: null });
  assertEquals(parseModo({ demo: false }), { demo: false, error: null });
  for (const malo of [{ demo: 'false' }, { demo: 1 }, { demo: null }, {}, null, undefined, 'true']) {
    const r = parseModo(malo);
    assertEquals(r.demo, null);
    assertEquals(typeof r.error, 'string');
  }
});

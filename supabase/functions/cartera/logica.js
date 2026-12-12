// Lineamientos del profesor (dic-2026) para el listado de préstamos de la sucursal.
// Módulo puro, sin I/O (testeable): fechas de negocio en America/Lima.
//
//   * Listado inicial = préstamos de la sucursal del usuario que están vigentes
//     en el mes actual (alguna cuota impaga vence dentro del mes) + los morosos.
//     Los PAGADOS y los judiciales (expediente EXTRAJUDICIAL abierto) no se ven
//     salvo que se busquen; tampoco los préstamos de otras sucursales.
//   * Colores: ROJO moroso (cuota vencida impaga) · AMARILLO vence hoy ·
//     VERDE vence en la semana actual · NEGRO pagado.

const UMBRAL = 0.005;

export function hoyLima(ahora = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(ahora);
}

function aUtc(fecha) {
  const [a, m, d] = fecha.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d));
}

function aTexto(date) {
  return date.toISOString().slice(0, 10);
}

// Primer y último día del mes de `hoy` (YYYY-MM-DD).
export function rangoMes(hoy) {
  const d = aUtc(hoy);
  const inicio = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  const fin = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
  return { inicio: aTexto(inicio), fin: aTexto(fin) };
}

// Semana actual lunes–domingo (semana ISO, convención peruana).
export function rangoSemana(hoy) {
  const d = aUtc(hoy);
  const dow = (d.getUTCDay() + 6) % 7; // lunes = 0 … domingo = 6
  const lunes = new Date(d.getTime() - dow * 86400000);
  const domingo = new Date(lunes.getTime() + 6 * 86400000);
  return { inicio: aTexto(lunes), fin: aTexto(domingo) };
}

export function diasEntre(desde, hasta) {
  return Math.round((aUtc(hasta) - aUtc(desde)) / 86400000);
}

// cuotas: [{ vencimiento: 'YYYY-MM-DD', saldo: number }] (saldo = capital+interés
// pendientes). Devuelve el color del semáforo y datos de apoyo para la tabla.
export function clasificarPrestamo({ estado, cuotas, hoy }) {
  const impagas = cuotas.filter((c) => Number(c.saldo) > UMBRAL);
  const semana = rangoSemana(hoy);

  if (estado === 'PAGADO' || (cuotas.length > 0 && impagas.length === 0)) {
    return { semaforo: 'NEGRO', moroso: false, venceHoy: false, venceSemana: false, diasAtraso: 0, proximoVencimiento: null };
  }

  const vencidas = impagas.filter((c) => c.vencimiento < hoy);
  if (vencidas.length > 0) {
    const masAntigua = vencidas.map((c) => c.vencimiento).sort()[0];
    return {
      semaforo: 'ROJO', moroso: true, venceHoy: false, venceSemana: false,
      diasAtraso: diasEntre(masAntigua, hoy), proximoVencimiento: masAntigua,
    };
  }

  const proximo = impagas.map((c) => c.vencimiento).sort()[0] ?? null;
  if (proximo === hoy) {
    return { semaforo: 'AMARILLO', moroso: false, venceHoy: true, venceSemana: true, diasAtraso: 0, proximoVencimiento: proximo };
  }
  if (proximo && proximo > hoy && proximo <= semana.fin) {
    return { semaforo: 'VERDE', moroso: false, venceHoy: false, venceSemana: true, diasAtraso: 0, proximoVencimiento: proximo };
  }
  return { semaforo: null, moroso: false, venceHoy: false, venceSemana: false, diasAtraso: 0, proximoVencimiento: proximo };
}

// ¿Aparece en el listado inicial de la sucursal?
//   - solo préstamos ACTIVOS (los PAGADOS se ocultan; los pendientes de desembolso
//     tienen su propia pantalla);
//   - sin expediente judicial/extrajudicial abierto;
//   - morosos, o con alguna cuota impaga que vence dentro del mes actual o de la
//     semana actual ("la semana manda": una cuota del mes siguiente que cae en
//     esta semana ya se muestra en verde).
export function esVisibleEnListadoInicial({ estado, judicial, clasificacion, cuotas, hoy }) {
  if (estado !== 'ACTIVO' || judicial) return false;
  if (clasificacion.moroso) return true;
  const mes = rangoMes(hoy);
  const semana = rangoSemana(hoy);
  return cuotas.some((c) => {
    if (Number(c.saldo) <= UMBRAL) return false;
    const enMes = c.vencimiento >= mes.inicio && c.vencimiento <= mes.fin;
    const enSemana = c.vencimiento >= semana.inicio && c.vencimiento <= semana.fin;
    return enMes || enSemana;
  });
}

const ORDEN = { ROJO: 0, AMARILLO: 1, VERDE: 2 };

// Orden de trabajo: morosos (más atrasados primero), vence hoy, vence esta
// semana, el resto por próximo vencimiento y al final los pagados.
export function compararFilas(a, b) {
  const oa = ORDEN[a.semaforo] ?? (a.semaforo === 'NEGRO' ? 4 : 3);
  const ob = ORDEN[b.semaforo] ?? (b.semaforo === 'NEGRO' ? 4 : 3);
  if (oa !== ob) return oa - ob;
  if (a.semaforo === 'ROJO') return b.diasAtraso - a.diasAtraso;
  return String(a.proximoVencimiento ?? '9999').localeCompare(String(b.proximoVencimiento ?? '9999'));
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Selector de sucursal del listado → { tipo: 'TODAS' | 'SUCURSAL' | null }.
// Ausente => null (no-admin usa su sede; ADMIN ve todas, como antes).
export function parseSucursal(valor) {
  const v = String(valor ?? '').trim();
  if (v.length === 0) return { tipo: null, sucursalId: null, error: null };
  if (v.toLowerCase() === 'todas') return { tipo: 'TODAS', sucursalId: null, error: null };
  if (!UUID_RE.test(v)) return { tipo: null, sucursalId: null, error: 'Sucursal inválida.' };
  return { tipo: 'SUCURSAL', sucursalId: v, error: null };
}

// Modo "Pagados" del listado inicial: ?pagados=1|true|pagados.
export function parseModoPagados(valor) {
  const v = String(valor ?? '').trim().toLowerCase();
  return v === '1' || v === 'true' || v === 'pagados';
}

// Texto de búsqueda → { dni } | { ruc } | { texto } | { error }.
export function parseBusqueda(valor) {
  const q = String(valor ?? '').trim();
  if (q.length === 0) return { error: null, vacio: true };
  if (/^\d{8}$/.test(q)) return { dni: q, error: null };
  if (/^\d{11}$/.test(q)) return { ruc: q, error: null };
  if (/^\d+$/.test(q)) return { error: 'Un documento numérico debe tener 8 dígitos (DNI) u 11 (RUC).' };
  if (q.length < 3) return { error: 'Escriba al menos 3 caracteres para buscar por nombre.' };
  if (q.length > 80) return { error: 'La búsqueda es demasiado larga.' };
  // Evita que comas, paréntesis o comodines alteren el filtro .or() de PostgREST.
  return { texto: q.replace(/[,()%*\\]/g, ' ').replace(/\s+/g, ' ').trim(), error: null };
}

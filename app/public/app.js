const estado = {
  // La fecha de corte por defecto la define el servidor (FECHA_CORTE).
  corte: null,
  clientes: [],
  resumen: null,
  casos: [],
  recaudo: [],
  eventos: [],
  detalle: null,
};

const dinero = new Intl.NumberFormat('es-CO', {
  style: 'currency',
  currency: 'COP',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const pesos = (centavos) => dinero.format((Number(centavos) || 0) / 100);
const esc = (valor) =>
  String(valor ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[c]);

function fecha(valor) {
  if (!valor) return '-';
  const [a, m, d] = String(valor).slice(0, 10).split('-');
  return d ? `${d}/${m}/${a}` : String(valor);
}

const $ = (selector) => document.querySelector(selector);

async function pedir(ruta) {
  const respuesta = await fetch(ruta, { headers: { accept: 'application/json' } });
  if (!respuesta.ok) {
    const cuerpo = await respuesta.json().catch(() => ({}));
    throw new Error(cuerpo.error || `Error ${respuesta.status}`);
  }
  return respuesta.json();
}

async function cargar() {
  if (!estado.corte) {
    const salud = await pedir('/api/salud');
    estado.corte = salud.fecha_corte;
    $('#corte').value = estado.corte;
  }
  const corte = encodeURIComponent(estado.corte);
  try {
    const [cartera, recaudo, casos, eventos] = await Promise.all([
      pedir(`/api/cartera?corte=${corte}`),
      pedir(`/api/recaudo?corte=${corte}`),
      pedir(`/api/casos?corte=${corte}`),
      pedir('/api/eventos?limite=200'),
    ]);
    estado.clientes = cartera.clientes;
    estado.resumen = cartera.resumen;
    estado.recaudo = recaudo.periodos;
    estado.casos = casos.casos;
    estado.eventos = eventos.eventos;
    render();
  } catch (error) {
    $('#indicadores').innerHTML =
      `<div class="tarjeta error"><b>No se pudo cargar la cartera.</b><p>${esc(error.message)}</p></div>`;
  }
}

function render() {
  renderIndicadores();
  renderClientes();
  renderRecaudo();
  renderCasos();
  renderEventos();
}

function renderIndicadores() {
  const r = estado.resumen;
  if (!r) return;
  const tarjetas = [
    { titulo: 'Clientes', valor: r.total_clientes, nota: 'en la cartera' },
    { titulo: 'Al día', valor: r.al_dia, nota: 'sin periodos pendientes', clase: 'ok' },
    { titulo: 'En mora', valor: r.en_mora, nota: `${r.clientes_en_mora} clientes con periodos sin cubrir`, clase: 'alerta' },
    { titulo: 'Cancelados', valor: r.cancelados, nota: 'suscripcion cancelada', clase: 'neutro' },
    { titulo: 'Saldo por cobrar', valor: pesos(r.saldo_cobrar_cents), nota: 'de periodos sin cubrir', clase: 'alerta' },
    { titulo: 'Recaudo neto', valor: pesos(r.recaudo_neto_cents), nota: 'cobrado menos devuelto' },
  ];
  $('#indicadores').innerHTML = tarjetas
    .map(
      (t) => `<article class="indicador ${t.clase ?? ''}">
        <p class="indicador-titulo">${esc(t.titulo)}</p>
        <p class="indicador-valor">${esc(t.valor)}</p>
        <p class="indicador-nota">${esc(t.nota)}</p>
      </article>`,
    )
    .join('');
}

function renderClientes() {
  const soloMora = $('#solo-mora').checked;
  const filtroEstado = $('#filtro-estado').value;
  const busqueda = $('#buscar').value.trim().toLowerCase();

  const clientes = estado.clientes.filter((c) => {
    if (soloMora && c.estado !== 'En mora') return false;
    if (filtroEstado && c.estado !== filtroEstado) return false;
    if (busqueda) {
      const texto = `${c.nombre} ${c.documento} ${c.plan}`.toLowerCase();
      if (!texto.includes(busqueda)) return false;
    }
    return true;
  });

  $('#conteo-clientes').textContent =
    `${clientes.length} de ${estado.clientes.length} clientes`;

  $('#tabla-clientes tbody').innerHTML = clientes
    .map(
      (c) => `<tr class="fila-cliente" data-documento="${esc(c.documento)}">
        <td class="mono">${esc(c.documento)}</td>
        <td>${esc(c.nombre)}</td>
        <td>${esc(c.plan)}</td>
        <td class="derecha mono">${pesos(c.valor_plan_cents)}</td>
        <td>${c.num_periodos}</td>
        <td><span class="etiqueta ${etiquetaEstado(c.estado)}">${esc(c.estado)}</span></td>
        <td class="derecha">${c.num_periodos_sin_cobrar > 0 ? esc(c.periodos_sin_cobrar.join(', ')) : '-'}</td>
        <td class="derecha mono ${c.saldo_cobrar_cents > 0 ? 'alerta-texto' : ''}">${pesos(c.saldo_cobrar_cents)}</td>
      </tr>`,
    )
    .join('');

  document.querySelectorAll('.fila-cliente').forEach((fila) => {
    fila.addEventListener('click', () => abrirCliente(fila.dataset.documento));
  });
}

function etiquetaEstado(estado) {
  if (estado === 'En mora') return 'mora';
  if (estado === 'Cancelado') return 'cancelado';
  return 'aldia';
}

function renderRecaudo() {
  $('#tabla-recaudo tbody').innerHTML = estado.recaudo
    .map(
      (p) => `<tr>
        <td class="mono">${esc(p.periodo)}</td>
        <td class="derecha mono">${pesos(p.cobrado_cents)}</td>
        <td class="derecha mono">${pesos(p.devuelto_cents)}</td>
        <td class="derecha mono fuerte">${pesos(p.neto_cents)}</td>
        <td class="derecha">${p.clientes}</td>
        <td class="derecha">${p.periodos_sin_cobrar}</td>
      </tr>`,
    )
    .join('');
}

function renderCasos() {
  if (estado.casos.length === 0) {
    $('#lista-casos').innerHTML = '<p class="vacio">No se encontraron casos para revisar.</p>';
    return;
  }
  $('#lista-casos').innerHTML = estado.casos
    .map(
      (c) => `<article class="caso severidad-${esc(c.severidad)}">
        <header>
          <span class="etiqueta ${c.severidad}">${esc(c.severidad)}</span>
          <h3>${esc(c.titulo)}</h3>
          <span class="mono caso-codigo">${esc(c.codigo)}</span>
        </header>
        <p>${esc(c.detalle)}</p>
        ${c.cliente_nombre ? `<p class="caso-cliente">Cliente: <b>${esc(c.cliente_nombre)}</b> <span class="mono">${esc(c.documento ?? '')}</span></p>` : ''}
        <details>
          <summary>Evidencia</summary>
          <pre>${esc(JSON.stringify(c.evidencia, null, 2))}</pre>
        </details>
      </article>`,
    )
    .join('');
}

function renderEventos() {
  $('#tabla-eventos tbody').innerHTML = estado.eventos
    .map(
      (e) => `<tr>
        <td class="mono">${esc(e.id)}</td>
        <td>${esc(e.tipo)}</td>
        <td>${esc(e.api_version)}</td>
        <td>${esc(e.created_at ? e.created_at.replace('T', ' ').slice(0, 19) : '-')}</td>
        <td><span class="etiqueta ${e.resultado === 'aplicado' ? 'aldia' : e.resultado === 'duplicado' ? 'neutro' : 'alerta'}">${esc(e.resultado)}</span></td>
        <td class="derecha">${e.veces_recibido}</td>
      </tr>`,
    )
    .join('');
}

async function abrirCliente(documento) {
  try {
    const detalle = await pedir(`/api/cartera/${encodeURIComponent(documento)}?corte=${encodeURIComponent(estado.corte)}`);
    estado.detalle = detalle;
    renderDetalle(detalle);
    $('#panel-cliente').classList.remove('oculto');
    $('#panel-oscuro').classList.remove('oculto');
  } catch (error) {
    alert(`No se pudo abrir el cliente: ${error.message}`);
  }
}

function renderDetalle(detalle) {
  const c = detalle.cliente;
  const periodos = detalle.periodos ?? [];
  const sinCubrir = periodos.filter((p) => !p.cubierto);

  const explicacion = sinCubrir.length
    ? sinCubrir
        .map((p) => {
          const intentos = (p.intentos_fallidos ?? []).map(
            (i) => `${fecha(i.fecha)} (${i.codigo ?? 'sin codigo'})`,
          );
          const conIntentos = intentos.length
            ? ` Hubo ${intentos.length} intento(s) de cobro: ${intentos.join(', ')}.`
            : ' No hay intentos de cobro registrados para ese periodo.';
          return `El periodo ${p.periodo} se exigia el ${fecha(p.fecha_exigencia)} y no tiene ningun pago aprobado.${conIntentos}`;
        })
        .join(' ')
    : c.estado === 'Cancelado'
      ? `La suscripcion se cancelo el ${fecha(c.fecha_cancelacion)}${c.motivo_cancelacion ? ` (motivo: ${c.motivo_cancelacion})` : ''}. No hay periodos pendientes de cobro.`
      : 'Todos los periodos exigibles tienen un pago aprobado.';

  const filasPeriodos = periodos
    .map(
      (p) => `<tr class="${p.cubierto ? '' : 'fila-alerta'}">
        <td class="mono">${esc(p.periodo)}</td>
        <td>${fecha(p.fecha_exigencia)}</td>
        <td class="derecha mono">${pesos(p.cobrado_cents)}</td>
        <td class="derecha mono">${pesos(p.devuelto_cents)}</td>
        <td class="derecha mono fuerte">${pesos(p.neto_cents)}</td>
        <td>${p.cubierto ? '<span class="etiqueta aldia">Cubierto</span>' : '<span class="etiqueta mora">Sin cubrir</span>'}</td>
      </tr>`,
    )
    .join('');

  const otros = (detalle.cobros_fuera_de_periodo ?? []).length
    ? `<h4>Cobros que no corresponden a un periodo exigible</h4>
       <div class="tabla-envoltura"><table>
         <thead><tr><th>Periodo</th><th>Fecha</th><th class="derecha">Cobrado</th><th class="derecha">Neto</th></tr></thead>
         <tbody>${detalle.cobros_fuera_de_periodo
           .map(
             (p) => `<tr><td class="mono">${esc(p.periodo)}</td><td>${fecha(p.fecha_pago)}</td>
               <td class="derecha mono">${pesos(p.monto_cents)}</td>
               <td class="derecha mono">${pesos(p.neto_cents)}</td></tr>`,
           )
           .join('')}</tbody></table></div>`
    : '';

  $('#panel-cliente').innerHTML = `
    <header class="panel-cabecera">
      <div>
        <h2>${esc(c.nombre)}</h2>
        <p class="mono">${esc(c.documento)} · ${esc(c.plan)} · ${pesos(c.valor_plan_cents)} · empezo el ${fecha(c.fecha_inicio)}, cobra el dia ${c.dia_cobro}</p>
      </div>
      <button id="cerrar-panel" class="boton" aria-label="Cerrar">Cerrar</button>
    </header>
    <p class="panel-estado"><span class="etiqueta ${etiquetaEstado(c.estado)}">${esc(c.estado)}</span>
      <span class="mono">${esc(c.subscription_id)}</span></p>
    <div class="panel-bloque">
      <h3>Por que esta asi</h3>
      <p>${esc(explicacion)}</p>
    </div>
    <div class="panel-bloque">
      <h3>Periodos</h3>
      <div class="tabla-envoltura"><table>
        <thead><tr><th>Periodo</th><th>Exigible desde</th><th class="derecha">Cobrado</th><th class="derecha">Devuelto</th><th class="derecha">Neto</th><th>Estado</th></tr></thead>
        <tbody>${filasPeriodos}</tbody>
      </table></div>
    </div>
    ${otros}
    <div class="panel-bloque">
      <h3>Resumen</h3>
      <ul class="resumen-cliente">
        <li>Cobrado: <b>${pesos(c.cobrado_cents)}</b></li>
        <li>Devuelto: <b>${pesos(c.devuelto_cents)}</b></li>
        <li>Recaudo neto: <b>${pesos(c.neto_cents)}</b></li>
        <li>Saldo por cobrar: <b>${pesos(c.saldo_cobrar_cents)}</b></li>
      </ul>
    </div>`;
  $('#cerrar-panel').addEventListener('click', cerrarPanel);
}

function cerrarPanel() {
  $('#panel-cliente').classList.add('oculto');
  $('#panel-oscuro').classList.add('oculto');
}

$('#recargar').addEventListener('click', () => {
  estado.corte = $('#corte').value || estado.corte;
  cargar();
});
$('#corte').addEventListener('change', () => {
  estado.corte = $('#corte').value || estado.corte;
  cargar();
});
$('#solo-mora').addEventListener('change', renderClientes);
$('#filtro-estado').addEventListener('change', renderClientes);
$('#buscar').addEventListener('input', renderClientes);
$('#panel-oscuro').addEventListener('click', cerrarPanel);

document.querySelectorAll('.pestana').forEach((boton) => {
  boton.addEventListener('click', () => {
    document.querySelectorAll('.pestana').forEach((b) => b.classList.remove('activa'));
    boton.classList.add('activa');
    document.querySelectorAll('.vista').forEach((v) => v.classList.add('oculto'));
    document.querySelector(`#vista-${boton.dataset.vista}`).classList.remove('oculto');
  });
});

cargar();

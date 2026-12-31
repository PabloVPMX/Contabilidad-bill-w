'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

function backend(db) {
  const routes = new Map();
  const app = { use() {}, listen() {}, ...Object.fromEntries(['get', 'post', 'put', 'delete'].map((method) => [method, (url, handler) => routes.set(method + ' ' + url, handler)])) };
  const express = Object.assign(() => app, { json() {}, urlencoded() {}, static() {} });
  let disk = JSON.stringify(db);
  const fakeFs = {
    existsSync: () => true, readFileSync: () => disk,
    writeFileSync: (_file, content) => { disk = content; }, renameSync() {},
    copyFileSync() {}, readdirSync: () => [], mkdirSync() {}
  };
  const context = vm.createContext({ require: (name) => name === 'express' ? express : name === 'fs' ? fakeFs : require(name), __dirname: root, process: { env: {} }, console: { log() {}, error() {} }, setInterval() {} });
  vm.runInContext(fs.readFileSync(path.join(root, 'server.js'), 'utf8'), context);
  function call(method, url, body = {}, id, movId) {
    let status = 200, result;
    const res = { status(n) { status = n; return this; }, json(value) { result = JSON.parse(JSON.stringify(value)); } };
    routes.get(method + ' ' + url)({ body, params: { id, movId } }, res);
    return { status, result };
  }
  return { call, disk: () => JSON.parse(disk) };
}

const legacy = () => ({ saldoInicial: 100, movimientos: [{ id: 1, fecha: '2026-10-05', septima: 50, gastos: 20 }], reserva: [{ id: 1, mes: '2026-10', monto: 30 }], clima: [{ monto: 12 }], promejora: [{ monto: 9 }], seq: { mov: 1, reserva: 1 } });
function frontend(state) {
  const nodes = new Map();
  function node() { return { textContent: '', innerHTML: '', dataset: {}, classList: { toggle() {}, remove() {} }, appendChild() {}, addEventListener() {} }; }
  const document = { querySelector(sel) { if (!nodes.has(sel)) nodes.set(sel, node()); return nodes.get(sel); }, querySelectorAll: () => [], addEventListener() {}, createElement: node };
  const reports = [];
  const context = vm.createContext({ document, navigator: {}, window: { open() { return { document: { open() {}, write(html) { reports.push(html); }, close() {} } }; } }, alert(message) { throw new Error(message); }, console, fetch: async () => ({ ok: true, json: async () => state }) });
  const source = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8').replace(/\nload\(\);\s*$/, '');
  vm.runInContext(source, context);
  context.inputState = state;
  vm.runInContext('STATE = inputState', context);
  return { context, reports, eval: (code) => vm.runInContext(code, context) };
}


function create(api, motivo = 'Cafetera', meta = 500) {
  return api.call('post', '/api/colectas', { motivo, meta }).result.colectasExtras.at(-1);
}
function add(api, id, fecha, persona, monto, tipo = 'aportacion') {
  return api.call('post', '/api/colectas/:id/movimientos', { fecha, tipo, [tipo === 'aportacion' ? 'persona' : 'concepto']: persona, monto }, id);
}

test('colectas, aportaciones repetidas por persona, gastos, cierre y persistencia', () => {
  const api = backend(legacy());
  const c = create(api);
  add(api, c.id, '2026-11-18', 'Juan', 100);
  add(api, c.id, '2026-11-19', 'María', 150);
  add(api, c.id, '2026-11-20', 'Juan', 50);
  let r = add(api, c.id, '2026-11-21', 'Compra de cafetera', 200, 'gasto').result;
  let summary = r.colectasExtras[0];
  assert.equal(summary.recaudado, 300);
  assert.equal(summary.faltante, 200);
  assert.equal(summary.gastado, 200);
  assert.equal(summary.saldo, 100);
  assert.equal(r.resumen.saldoActual, 130);
  assert.equal(r.resumen.totalReserva, 30);
  assert.deepEqual(summary.movimientos.map((m) => m.fecha), ['2026-11-18','2026-11-19','2026-11-20','2026-11-21']);
  assert.equal(api.call('delete', '/api/colectas/:id', {}, c.id).status, 409);
  api.call('put', '/api/colectas/:id', { motivo: 'Cafetera', meta: 500, estado: 'cerrada' }, c.id);
  assert.equal(add(api, c.id, '2026-11-22', 'Pedro', 10).status, 409);
  api.call('put', '/api/colectas/:id', { motivo: 'Cafetera nueva', meta: 350, estado: 'abierta' }, c.id);
  api.call('put', '/api/colectas/:id/movimientos/:movId', { tipo: 'aportacion', fecha: '2026-10-01', persona: 'Juan corregido', monto: 125.25 }, c.id, 1);
  api.call('delete', '/api/colectas/:id/movimientos/:movId', {}, c.id, 2);
  r = backend(api.disk()).call('get', '/api/state').result;
  assert.equal(r.colectasExtras[0].recaudado, 175.25);
  assert.equal(r.colectasExtras[0].movimientos[0].persona, 'Juan corregido');
  assert.equal(r.colectasExtras[0].saldo, -24.75);
  assert.deepEqual(api.disk().clima, legacy().clima);
  const empty = create(api, 'Otra', 0);
  assert.equal(api.call('delete', '/api/colectas/:id', {}, empty.id).status, 200);
  assert.equal(create(api, 'Tercera').id, empty.id + 1);
});

test('migración del formato anterior agrupa motivos y no duplica ni pierde registros', () => {
  const db = legacy();
  db.septimasExtras = [
    { id: 1, fecha: '2026-11-18', motivo: 'Cafetera', ingresosItems: [{ concepto: 'Juan', monto: 100 }], gastosItems: [] },
    { id: 2, fecha: '2026-11-19', motivo: 'cafetera', ingresosItems: [{ concepto: 'María', monto: 150 }], gastosItems: [{ concepto: 'Compra', monto: 200 }] }
  ];
  const api = backend(db);
  let r = api.call('get', '/api/state').result;
  assert.equal(r.colectasExtras.length, 1);
  assert.equal(r.colectasExtras[0].movimientos.length, 3);
  assert.equal(r.resumen.totalSeptimasExtras, 50);
  add(api, 1, '2026-11-20', 'Juan', 25);
  assert.deepEqual(api.disk().septimasExtras, db.septimasExtras);
  r = backend(api.disk()).call('get', '/api/state').result;
  assert.equal(r.colectasExtras[0].movimientos.length, 4);
  assert.equal(r.resumen.totalSeptimasExtras, 75);
  assert.equal(api.call('post', '/api/septimas-extras', {}).status, 409);
});

test('validación de fechas, nombre, monto, meta y pertenencia a la colecta', () => {
  const api = backend(legacy());
  const c = create(api);
  for (const amount of [-1, 0, 'abc', 1.234, null]) assert.equal(add(api, c.id, '2026-11-18', 'Juan', amount).status, 400);
  assert.equal(add(api, c.id, '2026-02-30', 'Juan', 10).status, 400);
  assert.equal(add(api, c.id, '2026-11-18', ' ', 10).status, 400);
  assert.equal(api.call('post', '/api/colectas', { motivo: ' ', meta: 20 }).status, 400);
  assert.equal(api.call('post', '/api/colectas', { motivo: 'Meta inválida', meta: -5 }).status, 400);
  assert.equal(add(api, 999, '2026-11-18', 'Juan', 10).status, 404);
  assert.equal(api.call('put', '/api/colectas/:id/movimientos/:movId', {}, c.id, 999).status, 404);
  assert.equal(api.call('get', '/api/state').result.colectasExtras[0].movimientos.length, 0);
});

test('ambos PDF conservan los movimientos por colecta y los saldos arrastrados', () => {
  const api = backend(legacy());
  const c = create(api, 'Cafetera <nueva>', 500);
  add(api, c.id, '2026-10-01', 'Juan', 100);
  add(api, c.id, '2026-11-18', 'María', 150);
  add(api, c.id, '2026-11-20', 'Juan', 50);
  add(api, c.id, '2026-11-21', 'Compra', 200, 'gasto');
  const other = create(api, 'Vasos', 0);
  add(api, other.id, '2026-11-20', 'Pedro', 10);
  const state = api.call('get', '/api/state').result;
  const ui = frontend(state);
  const months = JSON.parse(JSON.stringify(ui.eval('mesesConExtras()')));
  assert.deepEqual(months.map((m) => m.mes), ['2026-10', '2026-11']);
  assert.equal(months[1].saldoFinalMes, 130);
  assert.equal(months[1].extrasSaldo, 110);
  ui.eval("exportMonthlyPdf('2026-11')");
  ui.eval("exportDateRangePdf('2026-11-18', '2026-11-21')");
  const [mensual, porFechas] = ui.reports;
  for (const html of ui.reports) {
    assert.match(html, /Colecta: Cafetera &lt;nueva&gt;/);
    assert.match(html, /Colecta: Vasos/);
    assert.match(html, /18\/11\/2026/);
    assert.match(html, /20\/11\/2026/);
    assert.match(html, /María/);
    assert.match(html, /Juan/);
    assert.match(html, /Compra/);
    assert.match(html, /\$110\.00/);
  }
  assert.match(mensual, /Desglose de Séptimas extras del mes/);
  assert.match(porFechas, /Desglose de Séptimas extras del periodo/);
  assert.match(porFechas, /TOTAL GENERAL <strong>\$270\.00/);
  assert.match(ui.eval("reporteExtrasHtml([], 'del periodo')"), /Sin movimientos de Séptimas extras/);
});


test('egresos generales validan, persisten y se descuentan solo del fondo total', () => {
  const api = backend(legacy());
  const c = create(api);
  add(api, c.id, '2026-10-01', 'Juan', 100);
  const nuevo = { fecha: '2026-11-10', concepto: '  Material de servicio  ', monto: '25.50' };
  for (const cambio of [{ monto: -1 }, { monto: 0 }, { monto: '1.001' }, { concepto: ' ' }, { fecha: '2026-02-30' }]) {
    assert.equal(api.call('post', '/api/egresos-extras', { ...nuevo, ...cambio }).status, 400);
  }
  let { result } = api.call('post', '/api/egresos-extras', nuevo);
  const egreso = result.egresosExtras[0];
  assert.equal(egreso.concepto, 'Material de servicio');
  assert.equal(result.colectasExtras[0].saldo, 100);
  assert.equal(result.resumen.totalSeptimasExtras, 74.5);
  assert.equal(result.resumen.saldoActual, 130);
  assert.equal(result.resumen.totalReserva, 30);
  assert.equal(result.septimasExtras.at(-1).colectaId, null);
  assert.equal(result.septimasExtras.at(-1).egresos, 25.5);

  const recargada = backend(api.disk());
  assert.equal(recargada.call('get', '/api/state').result.egresosExtras[0].monto, 25.5);
  assert.equal(recargada.call('put', '/api/egresos-extras/:id', { ...nuevo, monto: 0 }, egreso.id).status, 400);
  ({ result } = recargada.call('put', '/api/egresos-extras/:id', { ...nuevo, fecha: '2026-09-30', monto: 40 }, egreso.id));
  assert.equal(result.resumen.totalSeptimasExtras, 60);
  assert.equal(result.septimasExtras[0].fecha, '2026-09-30');
  assert.equal(result.colectasExtras[0].saldo, 100);
  assert.equal(recargada.call('delete', '/api/egresos-extras/:id', {}, egreso.id).result.resumen.totalSeptimasExtras, 100);
  assert.equal(recargada.call('delete', '/api/egresos-extras/:id', {}, egreso.id).status, 404);
});

test('el PDF mensual abre con el total consolidado y muestra los desgloses del mes', () => {
  const db = legacy();
  db.movimientos[0].comentario = 'Papelería';
  db.reserva[0].gastosItems = [{ concepto: 'Compra desde reserva', monto: 5 }];
  db.reserva.push({ id: 2, mes: '2026-12', monto: 100 });
  const api = backend(db);
  const c = create(api);
  add(api, c.id, '2026-09-30', 'Juan', 50);
  add(api, c.id, '2026-10-07', 'Pedro', 30);
  add(api, c.id, '2026-11-01', 'Aportación futura', 60);
  api.call('post', '/api/egresos-extras', { fecha: '2026-10-08', concepto: 'Salida <general>', monto: 10 });
  api.call('post', '/api/egresos-extras', { fecha: '2026-11-02', concepto: 'Gasto futuro', monto: 90 });
  const ui = frontend(api.call('get', '/api/state').result);
  ui.eval("exportMonthlyPdf('2026-10')");
  ui.eval("exportDateRangePdf('2026-10-08', '2026-10-08')");
  const [mensual, porFechas] = ui.reports;
  assert.match(mensual, /<h2[^>]*>TOTAL GENERAL <strong>\$225\.00/);
  assert.ok(mensual.indexOf('TOTAL GENERAL') < mensual.indexOf('Desglose de gastos del mes'));
  assert.match(mensual, /SEPTIMA<\/td><td class="num">\$130\.00/);
  assert.match(mensual, /RESERVA<\/td><td class="num">\$25\.00/);
  assert.match(mensual, /SEPTIMAS EXTRAS<\/td><td class="num">\$70\.00/);
  assert.match(mensual, /saldo inicial del mes \$100\.00\s+\+ séptimas del mes \$50\.00 − gastos del mes \$20\.00/);
  assert.match(mensual, /Papelería/);
  assert.match(mensual, /Compra desde reserva/);
  assert.match(mensual, /Fondo general<\/td>\s*<td>Gasto<\/td><td>Salida &lt;general&gt;<\/td><td class="num neg">\$10\.00/);
  assert.doesNotMatch(mensual, /Aportación futura|Gasto futuro|Promedio de ingreso por sesión|Saldo disponible para operación|reserva apartada al cierre/);
  assert.match(porFechas, /TOTAL GENERAL <strong>\$225\.00/);
  assert.match(porFechas, /08\/10\/2026 al 08\/10\/2026/);
  assert.match(porFechas, /Fondo general<\/td>\s*<td>Gasto<\/td><td>Salida &lt;general&gt;/);
  assert.match(porFechas, /SEPTIMAS EXTRAS<\/td><td class="num">\$70\.00/);
  assert.match(porFechas, /Compra desde reserva/);
  assert.doesNotMatch(porFechas, /Papelería|Promedio de ingreso por sesión/);
  ui.eval("exportMonthlyPdf('2026-12')");
  assert.match(ui.reports.at(-1), /Diciembre 2026/);
});

test('el PDF por fechas usa el corte diario de SEPTIMA y extras y el corte mensual de RESERVA', () => {
  const db = legacy();
  db.movimientos[0].comentario = 'Gasto anterior';
  db.movimientos.push(
    { id: 2, fecha: '2026-10-20', septima: 10, gastos: 5, comentario: 'Primer día' },
    { id: 3, fecha: '2026-11-03', septima: 20, gastos: 2, comentario: 'Último día' },
    { id: 4, fecha: '2026-11-04', septima: 90, gastos: 15, comentario: 'Gasto posterior' }
  );
  db.reserva[0].gastosItems = [{ concepto: 'Gasto reserva octubre', monto: 3 }];
  db.reserva.push(
    { id: 2, mes: '2026-11', monto: 20, gastosItems: [{ concepto: 'Gasto reserva noviembre', monto: 5 }] },
    { id: 3, mes: '2026-12', monto: 50, gastosItems: [{ concepto: 'Gasto reserva futuro', monto: 10 }] }
  );
  const api = backend(db);
  const c = create(api);
  add(api, c.id, '2026-10-19', 'Aportación anterior', 50);
  add(api, c.id, '2026-11-03', 'Última aportación', 40);
  add(api, c.id, '2026-11-04', 'Aportación futura', 60);
  api.call('post', '/api/egresos-extras', { fecha: '2026-10-20', concepto: 'Gasto extras', monto: 12 });
  const ui = frontend(api.call('get', '/api/state').result);
  ui.eval("exportDateRangePdf('2026-10-20', '2026-11-03')");
  const [html] = ui.reports;
  assert.match(html, /TOTAL GENERAL <strong>\$273\.00/);
  assert.ok(html.indexOf('TOTAL GENERAL') < html.indexOf('Desglose de gastos del periodo'));
  assert.match(html, /SEPTIMA<\/td><td class="num">\$153\.00/);
  assert.match(html, /RESERVA<\/td><td class="num">\$42\.00/);
  assert.match(html, /SEPTIMAS EXTRAS<\/td><td class="num">\$78\.00/);
  assert.match(html, /saldo inicial del periodo \$130\.00\s+\+ séptimas del periodo \$30\.00 − gastos del periodo \$7\.00/);
  assert.match(html, /20\/10\/2026 al 03\/11\/2026/);
  assert.match(html, /Primer día/);
  assert.match(html, /Último día/);
  assert.match(html, /Octubre 2026<\/td><td>Gasto reserva octubre/);
  assert.match(html, /Noviembre 2026<\/td><td>Gasto reserva noviembre/);
  assert.match(html, /Última aportación/);
  assert.match(html, /Gasto extras/);
  assert.doesNotMatch(html, /Gasto anterior|Gasto posterior|Aportación anterior|Aportación futura|Gasto reserva futuro|Promedio de ingreso por sesión/);

  ui.eval("exportDateRangePdf('2026-12-10', '2026-12-11')");
  assert.match(ui.reports.at(-1), /Gasto reserva futuro/);
});

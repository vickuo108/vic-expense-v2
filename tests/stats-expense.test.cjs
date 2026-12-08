const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const shareSource = html.slice(html.indexOf('function gfShareRatio('), html.indexOf('function advanceRepayments('));
const fixedSource = html.slice(html.indexOf('function renderFixedSection('), html.indexOf('function renderFloatSection('));
const floatSource = html.slice(html.indexOf('function renderFloatSection('), html.indexOf('const CHART_COLORS='));
const chartSource = html.slice(html.indexOf('const CHART_COLORS='), html.indexOf('function renderFinChart('));
const qmSource = html.slice(html.indexOf('function renderQMReport('), html.indexOf('function getReportPdfTable('));
const finReportSource = html.slice(html.indexOf('function renderFinReport('), html.indexOf('function populateCreditCardReportFilters('));
const creditCardSource = html.slice(html.indexOf('function creditCardOwnAmount('), html.indexOf('function gfStatusText('));

const fixed = (id, date, amount, split = null) => ({
  id, date, amount, split, type: amount > 0 ? '收入' : '費用',
  main: '固定支出', sub: '健身房', method: amount > 0 ? 'LinePay Money' : 'Sport 卡',
});

function renderFixed(records, prefix, items = [{name: '健身房'}], budget = {'fixed:健身房': -888}) {
  const body = {innerHTML: ''};
  const context = vm.createContext({
    loadFixed: () => items,
    loadMonthBudget: () => budget,
    fmt: String,
    document: {getElementById: () => body},
  });
  vm.runInContext(shareSource, context);
  vm.runInContext(fixedSource, context);
  context.renderFixedSection(records, prefix, context.reportAdjustedRecords(records));
  return {html: body.innerHTML, settlement: context.gfSettlement(records)};
}

test('女友跨月還健身房舊帳時，舊月份歸零且還款月不沖低新支出', () => {
  const records = [
    fixed('jul', '2026-07-10', -888, 0),
    fixed('aug', '2026-08-10', -888, 0),
    fixed('sep-repay', '2026-09-10', 888, 'repay'),
    fixed('sep', '2026-09-10', -888, 0),
    fixed('oct', '2026-10-10', -888, 0),
    fixed('oct-self', '2026-10-28', -888),
    fixed('nov-repay', '2026-11-02', 888, 'repay'),
    fixed('nov', '2026-11-10', -888, 0),
    fixed('nov-self', '2026-11-28', -888),
  ];
  const july = renderFixed(records, '2026-07');
  const august = renderFixed(records, '2026-08');
  const october = renderFixed(records, '2026-10');
  const november = renderFixed(records, '2026-11');

  assert.equal(july.settlement.byId.jul.paid, 888);
  assert.equal(august.settlement.byId.aug.paid, 888);
  assert.equal(november.settlement.byId.nov.remaining, 888);
  assert.doesNotMatch(july.html, /-888/);
  assert.doesNotMatch(august.html, /-888/);
  assert.match(july.html, /Sport 卡/);
  assert.match(october.html, /-1776/);
  assert.match(november.html, /-1776/);
  assert.match(november.html, /11\/28/);
  assert.doesNotMatch(november.html, /LinePay Money/);
});

test('自訂女友金額保持固定，待還與信用卡我的支出按金額計算', () => {
  const records = [
    {...fixed('gym', '2026-07-10', -110, 'amount'), gfAmount: 40},
    {...fixed('internet', '2026-07-11', -51, 'amount'), sub: '網路費', gfAmount: 1},
    fixed('gym-repay', '2026-09-10', 40, 'repay'),
  ];
  const context = vm.createContext({});
  vm.runInContext(shareSource, context);
  vm.runInContext(creditCardSource, context);
  const settlement = context.gfSettlement(records);
  const adjusted = context.reportAdjustedRecords(records);

  assert.equal(context.gfAmountError(-110, 'amount', 40), '');
  assert.match(context.gfAmountError(-110, 'amount', 111), /不可超過/);
  assert.equal(context.gfOwes(-110, 'amount', 40), 40);
  assert.equal(context.vicShare(-110, 'amount', 40), -70);
  assert.equal(context.gfOwes(-3, 1), 1);
  assert.equal(context.vicShare(-3, 1), -2);
  assert.equal(settlement.byId.gym.paid, 40);
  assert.equal(settlement.byId.internet.remaining, 1);
  assert.equal(context.creditCardOwnAmount(records[0]), 70);
  assert.equal(context.creditCardPendingAmount(records[1], records, settlement), 1);
  assert.equal(adjusted.find(r => r.id === 'gym').amount, -70);
  assert.equal(adjusted.some(r => r.id === 'gym-repay'), false);
});

test('浮動支出也使用還款分配後的金額', () => {
  const records = [
    {...fixed('old', '2026-07-10', -100, 0), main: '主食', sub: '晚餐'},
    {...fixed('repay', '2026-11-01', 100, 'repay'), main: '主食', sub: '晚餐'},
    {...fixed('current', '2026-11-28', -50), main: '主食', sub: '晚餐'},
  ];
  const body = {innerHTML: ''};
  const context = vm.createContext({
    loadCats: () => ({'主食': []}),
    loadMonthBudget: () => ({}),
    fmt: String,
    document: {getElementById: () => body},
  });
  vm.runInContext(shareSource, context);
  vm.runInContext(floatSource, context);
  context.renderFloatSection(context.reportAdjustedRecords(records), '2026-11');
  assert.match(body.innerHTML, /-50/);
  assert.doesNotMatch(body.innerHTML, />50<\/span>/);
});

test('其他固定項目分別抵銷，部分還款不影響未還與自己支付的項目', () => {
  const records = [
    {...fixed('rent', '2026-07-05', -100, 0), sub: '房租'},
    {...fixed('insurance', '2026-07-10', -101, 0), sub: '保險'},
    {...fixed('internet', '2026-07-20', -50), sub: '網路費'},
    {...fixed('rent-repay', '2026-09-01', 100, 'repay'), sub: '房租'},
    {...fixed('insurance-repay', '2026-09-03', 40, 'repay'), sub: '保險'},
    {...fixed('rent-self', '2026-09-10', -70), sub: '房租'},
  ];
  const items = ['房租', '保險', '網路費'].map(name => ({name}));
  const july = renderFixed(records, '2026-07', items, {'fixed:房租': -100});
  const september = renderFixed(records, '2026-09', items, {});

  assert.equal(july.settlement.byId.rent.remaining, 0);
  assert.equal(july.settlement.byId.insurance.remaining, 61);
  assert.match(july.html, /<td>房租<\/td>[\s\S]*?<td style="text-align:right"><\/td>/);
  assert.match(july.html, /<td>保險<\/td>[\s\S]*?-61/);
  assert.match(july.html, /<td>網路費<\/td>[\s\S]*?-50/);
  assert.match(july.html, /固定支出合計[\s\S]*?-111/);
  assert.match(september.html, /<td>房租<\/td>[\s\S]*?-70/);
  assert.doesNotMatch(september.html, /-170/);
});

test('固定與浮動支出圖表都只統計還款後的原月份餘額', () => {
  const records = [
    {...fixed('rent', '2026-07-05', -100, 0), sub: '房租'},
    {...fixed('internet', '2026-07-20', -50), sub: '網路費'},
    {...fixed('rent-repay', '2026-09-01', 100, 'repay'), sub: '房租'},
    {...fixed('food', '2026-07-21', -80, 0), main: '主食', sub: '晚餐'},
    {...fixed('food-repay', '2026-09-02', 30, 'repay'), main: '主食', sub: '晚餐'},
  ];
  const charts = [];
  const wraps = {'wrap-fixed': {innerHTML: ''}, 'wrap-float': {innerHTML: ''}};
  const context = vm.createContext({
    loadFixed: () => [{name: '房租', group: '居住'}, {name: '網路費', group: '通信'}],
    loadFixedGroups: () => ['居住', '通信', '其他'],
    loadCats: () => ({'主食': []}),
    fmt: String,
    fixedChart: null,
    floatPieChart: null,
    Chart: function(_canvas, config) { charts.push(config); },
    document: {getElementById: id => wraps[id] || {}},
  });
  vm.runInContext(shareSource, context);
  vm.runInContext(chartSource, context);
  const july = context.reportAdjustedRecords(records).filter(r => r.date.startsWith('2026-07'));
  context.renderFixedChart(july);
  context.renderFloatPieChart(july);
  assert.deepEqual(Array.from(charts[0].data.datasets[0].data), [50]);
  assert.deepEqual(Array.from(charts[1].data.datasets[0].data), [50]);
});

test('季月報表將不同項目的還款歸回原支出月份', () => {
  const records = [
    {...fixed('gym', '2026-07-10', -888, 0)},
    {...fixed('internet', '2026-07-20', -50), sub: '網路費'},
    {...fixed('gym-repay', '2026-09-01', 888, 'repay')},
    {...fixed('new-gym', '2026-09-10', -888)},
  ];
  const body = {innerHTML: ''};
  const context = vm.createContext({
    reportYear: 2026,
    loadRecords: () => records,
    loadFixed: () => [{name: '健身房'}, {name: '網路費'}],
    loadCats: () => ({}),
    loadIncome: () => [],
    loadMonthBudget: () => ({}),
    expenseBudgetValue: n => n,
    loanBudgetTotal: () => 0,
    fmtBudget: String,
    fmt: String,
    document: {getElementById: () => body},
  });
  vm.runInContext(shareSource, context);
  vm.runInContext(qmSource, context);
  context.renderQMReport();
  const julyRow = body.innerHTML.match(/<tr class=""><td>7月<\/td>(.*?)<\/tr>/)?.[1];
  const septemberRow = body.innerHTML.match(/<tr class=""><td>9月<\/td>(.*?)<\/tr>/)?.[1];
  assert.ok(julyRow);
  assert.ok(septemberRow);
  assert.match(julyRow, /-50/);
  assert.doesNotMatch(julyRow, /-938/);
  assert.match(septemberRow, /-888/);
  assert.doesNotMatch(septemberRow, />0<\/span>/);
});

test('年度與單月報表的固定項目明細使用相同的跨月還款歸屬', () => {
  const records = [
    {...fixed('gym', '2026-07-10', -888, 0)},
    {...fixed('internet', '2026-07-20', -50), sub: '網路費'},
    {...fixed('gym-repay', '2026-09-01', 888, 'repay')},
    {...fixed('new-gym', '2026-09-10', -888)},
  ];
  const elements = {
    'rep-year-label': {textContent: ''},
    'rep-copy-btn-wrap': {style: {}},
    'report-tbody': {innerHTML: ''},
  };
  const context = vm.createContext({
    repView: 'year',
    reportYear: 2026,
    reportMonth: 0,
    syncReportMonthButtons: () => {},
    loadRecords: () => records,
    loadFixed: () => [{name: '健身房'}, {name: '網路費'}],
    loadLoans: () => [],
    loadCats: () => ({}),
    loadIncome: () => [],
    loadMonthBudget: () => ({}),
    expenseBudgetValue: n => n,
    fmtBudget: String,
    fmt: String,
    document: {
      getElementById: id => elements[id],
      querySelector: () => ({innerHTML: ''}),
    },
  });
  vm.runInContext(shareSource, context);
  vm.runInContext(finReportSource, context);
  const row = label => elements['report-tbody'].innerHTML.match(new RegExp(`<tr class=""><td>${label}<\\/td>([\\s\\S]*?)<\\/tr>`))?.[1];

  context.renderFinReport();
  assert.match(row('健身房'), /-888/);
  assert.match(row('網路費'), /-50/);
  context.reportMonth = 7;
  context.renderFinReport();
  assert.doesNotMatch(row('健身房'), /-888/);
  assert.match(row('網路費'), /-50/);
  context.reportMonth = 9;
  context.renderFinReport();
  assert.match(row('健身房'), /-888/);
  assert.doesNotMatch(row('健身房'), /-1776/);
});

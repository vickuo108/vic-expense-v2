const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const sheetSource = html.slice(html.indexOf('function showGFDueSheet('), html.indexOf('function renderLoanTable('));
const navSource = html.slice(html.indexOf('function initStatNav('), html.indexOf('function openStatMonthPicker('));
const closeSource = html.slice(html.indexOf('function closeModal('), html.indexOf('function saveEdit('));

test('待還列項保留拆帳項目的記錄 ID，供編輯連結使用', () => {
  const nodes = {
    'mobal-sheet-title': {textContent: ''},
    'mobal-sheet-body': {innerHTML: ''},
    'mobal-sheet-overlay': {classList: {add: () => {}}},
  };
  const record = {id: 'line-1', bundleId: 'bundle-1', date: '2026-09-01',
    main: '主食', sub: '晚餐', method: '信用卡', note: ''};
  const context = vm.createContext({
    document: {getElementById: id => nodes[id]},
    statYear: 2026,
    statMonth: 9,
    loadRecords: () => [record],
    gfSettlement: () => ({items: [{record, status: 'due', due: 50, paid: 0, remaining: 50}]}),
    gfHasOutstanding: () => true,
    gfDueSummaryHTML: () => '',
    gfRecordTitle: r => `${r.main} / ${r.sub}`,
    gfShortDate: () => '9/1',
    gfStatusClass: () => 'gf-status-due',
    htmlEsc: s => String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c])),
    fmt: n => String(n),
  });
  vm.runInContext(sheetSource, context);
  context.showGFDueSheet();
  assert.match(nodes['mobal-sheet-body'].innerHTML, /<button type="button" class="gf-detail-item" data-record-id="line-1">/);
  assert.match(nodes['mobal-sheet-body'].innerHTML, /待還 \$50/);
});

test('待還列項編輯結束後返回明細，無效連結與一般編輯不會誤觸返回', () => {
  let onClick;
  let opened;
  let editOpen = false;
  let closed = false;
  let reopened = 0;
  const notices = [];
  const item = {dataset: {recordId: 'line-1'}};
  const nodes = {
    'stat-prev': {addEventListener: () => {}},
    'stat-next': {addEventListener: () => {}},
    'mobal-sheet-body': {addEventListener: (name, fn) => { if (name === 'click') onClick = fn; }, contains: row => row === item},
    'edit-overlay': {dataset: {}, classList: {contains: () => editOpen, remove: () => { editOpen = false; }}},
    'mobal-sheet-overlay': {classList: {remove: () => { closed = true; }}},
  };
  const context = vm.createContext({
    document: {getElementById: id => nodes[id]},
    currentEditId: 'line-1',
    openEdit: id => { opened = id; editOpen = true; },
    showGFDueSheet: () => { reopened++; },
    showToast: message => notices.push(message),
  });
  vm.runInContext(navSource, context);
  vm.runInContext(closeSource, context);
  context.initStatNav();
  onClick({target: {closest: () => item}});
  assert.equal(opened, 'line-1');
  assert.equal(closed, true);
  assert.equal(nodes['edit-overlay'].dataset.returnToGFDue, 'true');

  context.closeModal();
  assert.equal(reopened, 1);
  assert.equal(nodes['edit-overlay'].dataset.returnToGFDue, undefined);

  editOpen = false;
  closed = false;
  context.openEdit = () => {};
  onClick({target: {closest: () => item}});
  assert.equal(closed, false);
  assert.match(notices.at(-1), /找不到這筆記錄/);
  context.closeModal();
  assert.equal(reopened, 1);
});

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const shareSource = html.slice(html.indexOf('function gfShareRatio('), html.indexOf('function advanceRepayments('));
const addSource = html.slice(html.indexOf('function submitAdd('), html.indexOf('function resetAddForm('));
const editSource = html.slice(html.indexOf('function saveEdit('), html.indexOf('function deleteEdit('));

function formFields(prefix) {
  return {
    [`${prefix}-date`]: '2026-12-08',
    [`${prefix}-type`]: '費用',
    [`${prefix}-method`]: 'Sport 卡',
    [`${prefix}-main`]: '固定支出',
    [`${prefix}-sub`]: '健身房',
    [`${prefix}-amount`]: '-110',
    [`${prefix}-note`]: '',
    [`${prefix}-advance-for`]: '',
    [`${prefix}-advance-repayment-for`]: '',
    [`${prefix}-custom-amount`]: '40',
  };
}

function formContext(fields, records = []) {
  const notices = [];
  let statsRenders = 0;
  const context = vm.createContext({
    addSplit: 'amount',
    editSplit: 'amount',
    currentEditId: 'existing',
    document: {getElementById: id => ({value: fields[id] ?? ''})},
    requireValidDate: () => true,
    isBundleMode: () => false,
    parseAmt: value => Number(String(value).replaceAll(',', '')) || 0,
    genId: () => 'new',
    loadRecords: () => records,
    saveRecords: value => { records.splice(0, records.length, ...value); },
    isCCMethod: () => false,
    advanceRepayments: () => [],
    showToast: value => notices.push(value),
    resetAddForm: () => {},
    closeModal: () => {},
    renderRecords: () => {},
    renderStats: () => { statsRenders++; },
    updateHeaderSub: () => {},
    scheduleSyncToCloud: () => {},
  });
  vm.runInContext(shareSource, context);
  return {context, records, notices, get statsRenders() { return statsRenders; }};
}

test('新增單筆支出儲存自訂女友金額，超額則不記帳', () => {
  const fields = formFields('f');
  const {context, records, notices} = formContext(fields);
  vm.runInContext(addSource, context);
  fields['f-custom-amount'] = '111';
  context.submitAdd();
  assert.equal(records.length, 0);
  assert.match(notices.at(-1), /不可超過/);

  fields['f-custom-amount'] = '40';
  context.submitAdd();
  assert.equal(records.length, 1);
  assert.equal(records[0].split, 'amount');
  assert.equal(records[0].gfAmount, 40);
  assert.equal(records[0].amount, -110);
});

test('編輯自訂金額可更新，切回我全部時移除舊金額', () => {
  const fields = formFields('e');
  const original = {id: 'existing', date: '2026-12-08', type: '費用', method: 'Sport 卡',
    main: '固定支出', sub: '健身房', amount: -110, split: 'amount', gfAmount: 40};
  const form = formContext(fields, [original]);
  const {context, records, notices} = form;
  vm.runInContext(editSource, context);
  fields['e-custom-amount'] = '120';
  context.saveEdit();
  assert.equal(records[0].gfAmount, 40);
  assert.match(notices.at(-1), /不可超過/);

  fields['e-custom-amount'] = '50';
  context.saveEdit();
  assert.equal(records[0].gfAmount, 50);
  assert.equal(form.statsRenders, 1);

  context.editSplit = null;
  context.saveEdit();
  assert.equal(records[0].split, null);
  assert.equal('gfAmount' in records[0], false);
});

test('女友已還款時不能把分攤金額降到已還款以下', () => {
  const fields = formFields('e');
  const expense = {id: 'existing', date: '2026-12-08', type: '費用', method: 'Sport 卡',
    main: '固定支出', sub: '健身房', amount: -110, split: 'amount', gfAmount: 40};
  const repayment = {id: 'repayment', date: '2026-12-09', type: '收入', method: '現金',
    main: '固定支出', sub: '健身房', amount: 30, split: 'repay'};
  const {context, records, notices} = formContext(fields, [expense, repayment]);
  vm.runInContext(editSource, context);
  fields['e-custom-amount'] = '20';
  context.saveEdit();
  assert.equal(records[0].gfAmount, 40);
  assert.match(notices.at(-1), /先調整還款記錄/);

  fields['e-custom-amount'] = '30';
  context.saveEdit();
  assert.equal(records[0].gfAmount, 30);
});

test('編輯既有拆帳時自訂金額可更新，切換分攤方式後不保留舊金額', () => {
  const fields = formFields('e');
  const original = {id: 'existing', bundleId: 'bundle', bundleIndex: 0, date: '2026-12-08',
    type: '費用', method: 'Sport 卡', main: '主食', sub: '晚餐', amount: -110,
    split: 'amount', gfAmount: 40};
  const other = {id: 'other', bundleId: 'bundle', bundleIndex: 1, date: '2026-12-08',
    type: '費用', method: 'Sport 卡', main: '衣物', sub: '', amount: -50, split: null};
  const {context, records} = formContext(fields, [original, other]);
  vm.runInContext(editSource, context);
  context.isBundleMode = () => true;
  context.bundleAmountError = () => '';
  context.collectBundleLines = () => ({records: [
    {id: 'existing', main: '主食', sub: '晚餐', amount: -110, split: 'amount', gfAmount: 45},
    {id: 'other', main: '衣物', sub: '', amount: -50, split: null},
  ]});
  context.saveEdit();
  assert.equal(records.find(r => r.id === 'existing').gfAmount, 45);

  context.collectBundleLines = () => ({records: [
    {id: 'existing', main: '主食', sub: '晚餐', amount: -110, split: 1},
    {id: 'other', main: '衣物', sub: '', amount: -50, split: null},
  ]});
  context.saveEdit();
  const updated = records.find(r => r.id === 'existing');
  assert.equal(updated.split, 1);
  assert.equal('gfAmount' in updated, false);
});

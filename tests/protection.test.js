// 組別密碼逐列過濾的單元測試：node --test tests/protection.test.js
// 直接載入 gas/Code.js（頂層只有常數與函式定義，不會呼叫 GAS 服務）
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const code = fs.readFileSync(path.join(__dirname, '..', 'gas', 'Code.js'), 'utf8');
const sandbox = { Utilities: { getUuid: () => '12345678-1234-1234-1234-123456789abc' } };
vm.createContext(sandbox);
vm.runInContext(code + '\n;globalThis.__exports = { filterProtectedRows, generateCategoryPassword };', sandbox);
const { filterProtectedRows, generateCategoryPassword } = sandbox.__exports;

const activity = { groupField: '大組', subgroupField: '小組' };
const rows = [
  { 大組: '餐飲組', 小組: '早餐組', 姓名: '甲' },
  { 大組: '餐飲組', 小組: '午餐組', 姓名: '乙' },
  { 大組: '住宿組', 小組: '男寮組', 姓名: '丙' },
  { 大組: '交通組', 小組: '', 姓名: '丁' },
];
const prot = { 餐飲組: 'food-pwd', 男寮組: 'dorm-pwd' };
// Array.from 把 vm 內的陣列轉回主程式的陣列，deepStrictEqual 才比得過
const names = r => Array.from(r.rows, x => x.姓名);

test('無密碼查全部：鎖定的列被隱藏（舊版繞過路徑）', () => {
  const r = filterProtectedRows(rows, activity, prot, '', false);
  assert.deepStrictEqual(names(r), ['丁']);
  assert.strictEqual(r.lockedRows, 3);
});

test('大組密碼可看全組，但看不到其他鎖定小組', () => {
  const r = filterProtectedRows(rows, activity, prot, 'food-pwd', false);
  assert.deepStrictEqual(names(r), ['甲', '乙', '丁']);
  assert.strictEqual(r.lockedRows, 1);
});

test('小組密碼只解鎖自己小組', () => {
  const r = filterProtectedRows(rows, activity, prot, 'dorm-pwd', false);
  assert.deepStrictEqual(names(r), ['丙', '丁']);
  assert.strictEqual(r.lockedRows, 2);
});

test('錯誤密碼等同無密碼', () => {
  const r = filterProtectedRows(rows, activity, prot, 'wrong', false);
  assert.deepStrictEqual(names(r), ['丁']);
});

test('管理員不受組別密碼限制', () => {
  const r = filterProtectedRows(rows, activity, prot, '', true);
  assert.strictEqual(r.rows.length, 4);
  assert.strictEqual(r.lockedRows, 0);
});

test('未設定任何組別密碼時全部顯示', () => {
  const r = filterProtectedRows(rows, activity, {}, '', false);
  assert.strictEqual(r.rows.length, 4);
});

test('小組密碼在大組有鎖時仍可看自己小組', () => {
  const r = filterProtectedRows(rows, activity, { 餐飲組: 'food-pwd', 早餐組: 'bf-pwd' }, 'bf-pwd', false);
  assert.deepStrictEqual(names(r), ['甲', '丙', '丁']);
});

test('新產生的組別密碼為 8 碼且避開易混淆字元', () => {
  const pwd = generateCategoryPassword();
  assert.strictEqual(pwd.length, 8);
  assert.match(pwd, /^[ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789]+$/);
});

/* ===== 分享連結秘密參數（fragment） ===== */
const appCode = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');
const appSandbox = { document: { addEventListener: () => {} }, URLSearchParams, URL };
vm.createContext(appSandbox);
vm.runInContext(appCode + '\n;globalThis.__app = { readLinkSecrets, shareUrl };', appSandbox);
const { readLinkSecrets, shareUrl } = appSandbox.__app;

test('秘密參數優先讀 fragment', () => {
  const s = readLinkSecrets('?act=a1&pwd=old', '#pwd=new&key=k1&unitToken=t1');
  assert.strictEqual(s.pwd, 'new');
  assert.strictEqual(s.key, 'k1');
  assert.strictEqual(s.unitToken, 't1');
});

test('舊版 ?pwd= 連結仍相容', () => {
  const s = readLinkSecrets('?act=a1&pwd=legacy&key=k0', '');
  assert.strictEqual(s.pwd, 'legacy');
  assert.strictEqual(s.key, 'k0');
  assert.strictEqual(s.unitToken, '');
});

test('shareUrl 把秘密放 fragment、一般參數放 query', () => {
  const url = shareUrl('index.html', { act: 'a1', group: '餐飲組', subgroup: '' }, { pwd: 'p 1', key: '' });
  assert.ok(url.startsWith('index.html?'));
  const [beforeHash, hash] = url.split('#');
  assert.ok(!beforeHash.includes('pwd'));
  assert.strictEqual(new URLSearchParams(hash).get('pwd'), 'p 1');
  assert.strictEqual(new URLSearchParams(beforeHash.split('?')[1]).get('group'), '餐飲組');
});

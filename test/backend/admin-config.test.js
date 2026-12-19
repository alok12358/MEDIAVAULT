const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {resolve} = require('node:path');
const {runInNewContext} = require('node:vm');
function config(env) {
  const module = {exports:{}};
  runInNewContext(readFileSync(resolve(__dirname,'../../backend/config/index.js'),'utf8'), {
    module, process: {env}, __dirname: resolve(__dirname,'../../backend/config'),
    require: id => id === 'dotenv' ? {config(){}} : require(id)
  });
  return module.exports;
}
test('admin is disabled with missing or shared secrets', () => {
  const empty = config({});
  assert.equal(empty.ADMIN_ENABLED,false);
  assert.notEqual(empty.JWT_SECRET,empty.ADMIN_JWT_SECRET);
  const shared='x'.repeat(48);
  assert.equal(config({JWT_SECRET:shared,ADMIN_JWT_SECRET:shared,ADMIN_USERNAME:'operator',ADMIN_PASSWORD:'fixture-password'}).ADMIN_ENABLED,false);
});
test('admin can be enabled with independent strong settings', () => {
  assert.equal(config({JWT_SECRET:'u'.repeat(48),ADMIN_JWT_SECRET:'a'.repeat(48),ADMIN_USERNAME:'operator',ADMIN_PASSWORD:'fixture-password'}).ADMIN_ENABLED,true);
});

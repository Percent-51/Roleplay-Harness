const assert = require('node:assert/strict');

console.log(`NODE_VERSION ${process.version} platform=${process.platform} arch=${process.arch} pid=${process.pid}`);
const { DatabaseSync } = require('node:sqlite');
const { crc32 } = require('node:zlib');
assert.ok(Number(process.versions.node.split('.')[0]) >= 22);
assert.equal(typeof DatabaseSync, 'function');
assert.equal(typeof crc32, 'function');
assert.equal(crc32(Buffer.from('123456789')), 0xcbf43926);
console.log('BUILTINS node:sqlite=ok node:zlib.crc32=ok crc32=cbf43926');

const file = process.argv[2];
const mode = process.argv[3];
const expected = 'android-node-proof-20261130';
assert.ok(file && ['write', 'read'].includes(mode));
const db = new DatabaseSync(file, mode === 'read' ? { readOnly: true } : {});
if (mode === 'write') {
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; CREATE TABLE proof(value TEXT); BEGIN IMMEDIATE;');
  db.prepare('INSERT INTO proof(value) VALUES (?)').run(expected);
  db.exec('COMMIT;');
}
const rows = db.prepare('SELECT value FROM proof').all();
assert.equal(rows.length, 1);
assert.equal(rows[0].value, expected);
db.close();
console.log(`SQLITE_CLOSED mode=${mode} readOnly=${mode === 'read'} count=${rows.length} value=${rows[0].value}`);
console.log(JSON.stringify({ version: process.version, platform: process.platform,
  arch: process.arch, mode, sqlite: 'ok', crc32: 'cbf43926', pid: process.pid }));

import test from 'node:test';
import assert from 'node:assert/strict';
import { toCsv } from '../src/lib/csv.js';

const cols = [{ label: 'Name', key: 'name' }, { label: 'Value', key: 'v' }];

test('quotes commas, quotes and newlines', () => {
  const out = toCsv([{ name: 'A, B', v: 'say "hi"' }, { name: 'x\ny', v: 1 }], cols);
  assert.equal(out, 'Name,Value\r\n"A, B","say ""hi"""\r\n"x\ny",1');
});
test('neutralises spreadsheet formulas in text but keeps negative numbers', () => {
  const out = toCsv([{ name: '=SUM(A1:A9)', v: -5 }, { name: '@cmd', v: '+1' }], cols).split('\r\n');
  assert.equal(out[1], "'=SUM(A1:A9),-5");
  assert.equal(out[2], "'@cmd,'+1");
});
test('supports computed columns and empty values', () => {
  const out = toCsv([{ a: 2 }], [{ label: 'Double', value: (r) => r.a * 2 }, { label: 'Missing', key: 'nope' }]);
  assert.equal(out, 'Double,Missing\r\n4,');
});

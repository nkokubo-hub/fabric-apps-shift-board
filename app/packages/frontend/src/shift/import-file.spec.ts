import { describe, expect, it } from 'vitest';

import fixture from '@/test/fixtures/kyoto-umeda.json';

import { importCounts, parseImportFile } from './import-file';

describe('parseImportFile', () => {
  it('accepts the notebook output', () => {
    const f = parseImportFile(JSON.stringify(fixture));
    expect(importCounts(f)).toEqual({ 店舗: 2, 従業員: 30, 必要人数: 194, シフト: 114, 勤務条件: 30, シフトの型: 6, 確定済みの月: 2 });
  });
  it('rejects a file without asOfDate', () => {
    const bad: Record<string, unknown> = structuredClone(fixture);
    delete bad.asOfDate;
    expect(() => parseImportFile(JSON.stringify(bad))).toThrow('asOfDate');
  });
  it('rejects a malformed confirmed month', () => {
    const bad = { ...structuredClone(fixture), confirmedMonths: ['2026-1'] };
    expect(() => parseImportFile(JSON.stringify(bad))).toThrow('confirmedMonths');
  });
  it('rejects non-JSON with a readable message', () => {
    expect(() => parseImportFile('nope')).toThrow('JSON として読めません');
  });
  it('rejects a shift that names an unknown employee', () => {
    const bad = structuredClone(fixture);
    bad.shifts[0].employeeCode = 'E99999';
    expect(() => parseImportFile(JSON.stringify(bad))).toThrow('E99999');
  });
});

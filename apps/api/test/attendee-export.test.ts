import { describe, expect, it } from 'vitest';
import { attendeeCsv, MAX_EXPORT_BYTES } from '../src/registrations/export';
describe('attendee CSV boundary', () => {
  it('quotes delimiters and newlines, preserves Arabic and neutralizes spreadsheet formulas', () => {
    expect(
      attendeeCsv([
        ['الاسم', 'a,"b"\nc'],
        ['  =1+2', '+SUM(A1)', '@A1', '-2', 42, null],
      ]),
    ).toBe('\uFEFF"الاسم","a,""b""\nc"\r\n"\'  =1+2","\'+SUM(A1)","\'@A1","\'-2","42",""\r\n');
  });
  it('bounds UTF-8 bytes rather than character count and refuses partial oversized exports', () => {
    expect(() => attendeeCsv([['أ'.repeat(MAX_EXPORT_BYTES / 2)]])).toThrow('Export is too large');
  });
});

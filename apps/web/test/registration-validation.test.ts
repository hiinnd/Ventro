import { describe, expect, it } from 'vitest';
import {
  evaluateRegistrationAnswers,
  registrationSchemaIssue,
  type RegistrationFieldDefinition,
} from '@ventro/types';

const field = (
  key: string,
  type = 'TEXT',
  patch: Partial<RegistrationFieldDefinition> = {},
): RegistrationFieldDefinition => ({ key, type, label: key, required: true, ...patch });
describe('registration validation shared by the API and the existing form UI', () => {
  it('rejects circular, unknown, malformed and wrongly typed visibility dependencies', () => {
    const parent = field('parent', 'SELECT', { options: ['Yes', 'No'] });
    for (const rule of [
      { field: 'missing', equals: 'Yes' },
      { field: 'child', equals: 'Yes' },
      { field: 'parent', equals: true },
      { field: 'parent', equals: 'Other' },
      { field: 'parent', equals: 'Yes', extra: true },
    ]) {
      expect(
        registrationSchemaIssue([parent, field('child', 'TEXT', { visibilityRule: rule })]),
      ).toBeDefined();
    }
    expect(
      registrationSchemaIssue([
        field('a', 'TEXT', { visibilityRule: { field: 'b', equals: 'value' } }),
        field('b', 'TEXT', { visibilityRule: { field: 'a', equals: 'value' } }),
      ]),
    ).toBeDefined();
    expect(
      registrationSchemaIssue([
        parent,
        field('child', 'TEXT', { visibilityRule: { field: 'parent', equals: 'Yes' } }),
      ]),
    ).toBeUndefined();
  });
  it('rejects blank or duplicate options, invalid labels and reserved or duplicate keys', () => {
    for (const options of [[], [' '], ['Yes', 'Yes'], ['Yes', ' Yes '], ['Yes', 1]])
      expect(registrationSchemaIssue([field('x', 'SELECT', { options })])).toBeDefined();
    expect(registrationSchemaIssue([field('x', 'TEXT', { label: ' ' })])).toBeDefined();
    expect(registrationSchemaIssue([field('constructor')])).toBeDefined();
    expect(registrationSchemaIssue([field('x'), field('x')])).toBeDefined();
    expect(registrationSchemaIssue([])).toBeUndefined();
  });
  it('ignores hidden stale answers as rule inputs and evaluates dependencies independently of display order', () => {
    const fields = [
      field('third', 'TEXT', { visibilityRule: { field: 'second', equals: 'trigger' } }),
      field('second', 'TEXT', { visibilityRule: { field: 'first', equals: 'Yes' } }),
      field('first', 'SELECT', { options: ['Yes', 'No'] }),
    ];
    const hidden = evaluateRegistrationAnswers(fields, {
      first: 'No',
      second: 'trigger',
      third: 'forged',
    });
    expect([...hidden.visible]).toEqual(['first']);
    expect(hidden.values).toEqual({ first: 'No' });
    expect(hidden.errors).toEqual({});
    expect(
      evaluateRegistrationAnswers(fields, { first: 'Yes', second: 'trigger' }).errors.third,
    ).toBe('required');
    expect(
      evaluateRegistrationAnswers(fields, { first: 'Yes', second: 'trigger', third: 'complete' })
        .values.third,
    ).toBe('complete');
    expect(
      evaluateRegistrationAnswers(fields, { first: 'Bad', second: 'trigger' }).errors.first,
    ).toBe('choice');
    expect(
      evaluateRegistrationAnswers(fields, { first: 'No', unknown: 'data' }).errors.unknown,
    ).toBe('unknown');
  });
  it('accepts unchecked optional consent, rejects empty required numbers and preserves numeric zero', () => {
    const fields = [field('consent', 'CONSENT', { required: false }), field('number', 'NUMBER')];
    expect(evaluateRegistrationAnswers(fields, { consent: false, number: 0 })).toMatchObject({
      values: { consent: false, number: 0 },
      errors: {},
    });
    expect(evaluateRegistrationAnswers(fields, { number: '' }).errors.number).toBe('required');
    expect(evaluateRegistrationAnswers(fields, { number: '0' }).errors.number).toBe('number');
    expect(evaluateRegistrationAnswers(fields, { number: Infinity }).errors.number).toBe('number');
    expect(evaluateRegistrationAnswers([field('text')], { text: '   ' }).errors.text).toBe(
      'required',
    );
  });
  it('validates real dates, phone values and checkbox membership rather than arbitrary strings', () => {
    expect(
      evaluateRegistrationAnswers([field('email', 'EMAIL')], { email: 'bad..dot@example..test' })
        .errors.email,
    ).toBe('email');
    const fields = [
      field('date', 'DATE'),
      field('phone', 'PHONE'),
      field('choices', 'CHECKBOX', { options: ['A', 'B'] }),
    ];
    expect(
      evaluateRegistrationAnswers(fields, {
        date: '2028-02-29',
        phone: '+٩٦٢ ٧٩٠٠٠٠٠٠٠',
        choices: ['A', 'B'],
      }),
    ).toMatchObject({
      values: { date: '2028-02-29', phone: '+962 790000000', choices: ['A', 'B'] },
      errors: {},
    });
    const invalid = evaluateRegistrationAnswers(fields, {
      date: '2027-02-29',
      phone: 'not a phone',
      choices: ['A', 'A'],
    });
    expect(invalid.errors).toEqual({ date: 'date', phone: 'phone', choices: 'choice' });
  });
});

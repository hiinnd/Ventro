import { z } from 'zod';

const email = z.email();
export interface RegistrationFieldDefinition {
  key: string;
  type: string;
  label?: string;
  required: boolean;
  options?: unknown;
  visibilityRule?: unknown;
}
type Rule = { field: string; equals: string | boolean | number };
const kinds = new Set([
  'TEXT',
  'TEXTAREA',
  'EMAIL',
  'PHONE',
  'NUMBER',
  'SELECT',
  'RADIO',
  'CHECKBOX',
  'DATE',
  'CONSENT',
]);
const choices = new Set(['SELECT', 'RADIO', 'CHECKBOX']);
const own = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key);
const optionsOf = (field: RegistrationFieldDefinition): string[] =>
  Array.isArray(field.options)
    ? field.options.filter((x): x is string => typeof x === 'string').map((x) => x.trim())
    : [];

function date(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00.000Z');
  return !Number.isNaN(+parsed) && parsed.toISOString().slice(0, 10) === value;
}
function valueOf(
  field: RegistrationFieldDefinition,
  raw: unknown,
): { value?: string | number | boolean | string[]; error?: string } {
  const absent =
    raw === undefined ||
    raw === null ||
    (typeof raw === 'string' && !raw.trim()) ||
    (Array.isArray(raw) && !raw.length);
  if (absent)
    return field.required
      ? { error: 'required' }
      : field.type === 'CONSENT'
        ? { value: false }
        : {};
  if (field.type === 'NUMBER')
    return typeof raw === 'number' && Number.isFinite(raw) ? { value: raw } : { error: 'number' };
  if (field.type === 'CONSENT')
    return typeof raw === 'boolean' && (!field.required || raw)
      ? { value: raw }
      : { error: 'consent' };
  if (field.type === 'CHECKBOX') {
    const options = optionsOf(field);
    return Array.isArray(raw) &&
      raw.every((x) => typeof x === 'string' && options.includes(x)) &&
      new Set(raw).size === raw.length
      ? { value: raw as string[] }
      : { error: 'choice' };
  }
  if (typeof raw !== 'string' || raw.length > 4000) return { error: 'text' };
  let value = raw.trim();
  if ((field.type === 'SELECT' || field.type === 'RADIO') && !optionsOf(field).includes(value))
    return { error: 'choice' };
  if (field.type === 'EMAIL' && (!email.safeParse(value).success || value.length > 254))
    return { error: 'email' };
  if (field.type === 'DATE' && !date(value)) return { error: 'date' };
  if (field.type === 'PHONE') {
    value = value
      .replace(/[٠-٩]/g, (x) => String(x.charCodeAt(0) - 0x660))
      .replace(/[۰-۹]/g, (x) => String(x.charCodeAt(0) - 0x6f0));
    const digits = value.replace(/\D/g, '');
    if (
      !/^\+?[0-9 ()-]+$/.test(value) ||
      digits.length < 7 ||
      digits.length > 15 ||
      value.length > 40
    )
      return { error: 'phone' };
  }
  return { value };
}

/** Validate rule shape, target types and the complete dependency graph before publication or use. */
export function registrationSchemaIssue(
  fields: readonly RegistrationFieldDefinition[],
): string | undefined {
  if (fields.length > 100) return 'Too many fields';
  const byKey = new Map(fields.map((f) => [f.key, f]));
  if (byKey.size !== fields.length) return 'Field keys must be unique';
  for (const field of fields) {
    if (
      !/^[a-z][a-z0-9_]{0,63}$/.test(field.key) ||
      ['constructor', 'prototype'].includes(field.key) ||
      !kinds.has(field.type) ||
      !field.label?.trim() ||
      field.label.length > 180 ||
      typeof field.required !== 'boolean'
    )
      return 'Invalid field definition';
    if (choices.has(field.type)) {
      const options = optionsOf(field);
      if (
        !Array.isArray(field.options) ||
        options.length !== field.options.length ||
        !options.length ||
        options.length > 100 ||
        options.some((x) => !x || x.length > 120) ||
        new Set(options).size !== options.length
      )
        return 'Choice fields need unique nonempty options';
    }
    const raw = field.visibilityRule;
    if (raw === undefined || raw === null) continue;
    if (
      typeof raw !== 'object' ||
      Array.isArray(raw) ||
      Object.keys(raw).some((key) => key !== 'field' && key !== 'equals') ||
      !own(raw, 'field') ||
      !own(raw, 'equals')
    )
      return 'Invalid visibility rule';
    const rule = raw as Rule;
    const parent = typeof rule.field === 'string' ? byKey.get(rule.field) : undefined;
    if (!parent || parent.key === field.key) return 'Visibility rule references an invalid field';
    const expected =
      parent.type === 'CONSENT' ? 'boolean' : parent.type === 'NUMBER' ? 'number' : 'string';
    if (
      typeof rule.equals !== expected ||
      (typeof rule.equals === 'number' && !Number.isFinite(rule.equals))
    )
      return 'Visibility value has the wrong type';
    const sample = valueOf(
      { ...parent, required: false },
      parent.type === 'CHECKBOX' ? [rule.equals] : rule.equals,
    );
    if (sample.error || sample.value === undefined || rule.equals === '')
      return 'Invalid visibility value';
  }
  const visiting = new Set<string>(),
    done = new Set<string>();
  const visit = (key: string): boolean => {
    if (visiting.has(key)) return false;
    if (done.has(key)) return true;
    visiting.add(key);
    const rule = byKey.get(key)?.visibilityRule as Rule | undefined;
    if (rule && !visit(rule.field)) return false;
    visiting.delete(key);
    done.add(key);
    return true;
  };
  return fields.every((f) => visit(f.key)) ? undefined : 'Visibility rules must not contain cycles';
}

/** Hidden, invalid and unknown answers never become inputs to another field's visibility rule. */
export function evaluateRegistrationAnswers(
  fields: readonly RegistrationFieldDefinition[],
  answers: Record<string, unknown>,
) {
  const values: Record<string, string | number | boolean | string[]> = Object.create(null);
  const errors: Record<string, string> = Object.create(null);
  const visible = new Set<string>(),
    visited = new Set<string>(),
    visiting = new Set<string>();
  const byKey = new Map(fields.map((f) => [f.key, f]));
  for (const key of Object.keys(answers)) if (!byKey.has(key)) errors[key] = 'unknown';
  const visit = (field: RegistrationFieldDefinition): void => {
    if (visited.has(field.key) || visiting.has(field.key)) return;
    visiting.add(field.key);
    const rule = field.visibilityRule as Rule | undefined;
    let shown = true;
    if (rule) {
      const parent = byKey.get(rule.field);
      if (parent) visit(parent);
      const value = values[rule.field];
      const expected = typeof rule.equals === 'string' ? rule.equals.trim() : rule.equals;
      shown =
        !!parent &&
        visible.has(parent.key) &&
        !errors[parent.key] &&
        (Array.isArray(value) ? value.includes(String(expected)) : value === expected);
    }
    if (shown) {
      visible.add(field.key);
      const result = valueOf(field, own(answers, field.key) ? answers[field.key] : undefined);
      if (result.error) errors[field.key] = result.error;
      else if (result.value !== undefined) values[field.key] = result.value;
    }
    visiting.delete(field.key);
    visited.add(field.key);
  };
  fields.forEach(visit);
  return { values, errors, visible };
}

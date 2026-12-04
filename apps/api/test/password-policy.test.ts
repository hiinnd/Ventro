import { createRequire } from 'node:module';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { isValidNewPassword } from '@ventro/types';
const compiled = createRequire(import.meta.url);
const { RegisterDto, ResetPasswordDto, LoginDto } = compiled(
  '../dist/auth/auth.dto.js',
) as typeof import('../dist/auth/auth.dto.js');

describe('new password policy and legacy login compatibility', () => {
  it.each(['Abcde1!2', 'Abcdefgh1!23', 'abcdef1!', 'فعالية١!', 'Abcde1!😊'])(
    'accepts letters, digits and symbols within 8–12 characters: %s',
    (password) => {
      expect(isValidNewPassword(password)).toBe(true);
      expect(
        validateSync(
          plainToInstance(RegisterDto, {
            name: 'Policy user',
            email: 'policy@example.test',
            password,
          }),
        ),
      ).toEqual([]);
      expect(
        validateSync(plainToInstance(ResetPasswordDto, { token: 'a'.repeat(64), password })),
      ).toEqual([]);
    },
  );
  it.each([
    'Abcd1!2',
    'Abcdefghi1!23',
    'abcdefgh1',
    'abcdefgh!',
    '1234567!',
    'Abcd 1!2',
    'Abcd\n1!2',
    'Abcd1!2\u200f',
  ])('rejects invalid creation/reset credentials server-side: %s', (password) => {
    expect(isValidNewPassword(password)).toBe(false);
    for (const input of [
      plainToInstance(RegisterDto, { name: 'Policy user', email: 'policy@example.test', password }),
      plainToInstance(ResetPasswordDto, { token: 'a'.repeat(64), password }),
    ])
      expect(validateSync(input).some((error) => error.property === 'password')).toBe(true);
  });
  it('keeps existing long credentials eligible for login without applying the new composition rule', () => {
    expect(
      validateSync(
        plainToInstance(LoginDto, {
          email: 'legacy@example.test',
          password: 'Existing long passphrase 2026',
        }),
      ),
    ).toEqual([]);
  });
});

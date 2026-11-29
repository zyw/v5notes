import { describe, expect, it } from 'vitest'
import {
  evaluatePasswordRules,
  fieldErrorText,
  validateEmail,
  validateEmailCode,
  validateLoginAccount,
  validatePassword,
} from './authValidation'

describe('authValidation', () => {
  it('validates login account (username or email)', () => {
    expect(validateLoginAccount('zyw')).toBeNull()
    expect(validateLoginAccount('alice@example.com')).toBeNull()
    expect(validateLoginAccount('   ')).toBe('accountRequired')
    expect(validateLoginAccount('bad@')).toBe('emailInvalid')
  })

  it('validates registration email', () => {
    expect(validateEmail('alice@example.com')).toBeNull()
    expect(validateEmail('  alice@example.com  ')).toBeNull()
    expect(validateEmail('')).toBe('emailRequired')
    expect(validateEmail('not-an-email')).toBe('emailInvalid')
    expect(validateEmail(`${'a'.repeat(42)}@test.com`)).toBe('emailInvalid')
  })

  it('validates registration password strength and login non-empty check', () => {
    expect(validatePassword('', 'login')).toBe('passwordRequired')
    expect(validatePassword('1234', 'login')).toBeNull()

    expect(validatePassword('Abcd123#', 'register')).toBeNull()
    expect(validatePassword('Xy9$zzzz', 'register')).toBeNull()
    expect(validatePassword('abcdefgh', 'register')).toBe('passwordInvalid')
    expect(validatePassword('Abcdefgh', 'register')).toBe('passwordInvalid')
    expect(validatePassword('Abcd1234', 'register')).toBe('passwordInvalid')
    expect(validatePassword('Abcd123!', 'register')).toBe('passwordInvalid')
    expect(validatePassword('Ab1#', 'register')).toBe('passwordInvalid')
  })

  it('validates 6-digit email verification code', () => {
    expect(validateEmailCode('482910')).toBeNull()
    expect(validateEmailCode(' 001122 ')).toBeNull()
    expect(validateEmailCode('')).toBe('emailCodeRequired')
    expect(validateEmailCode('1234')).toBe('emailCodeInvalid')
    expect(validateEmailCode('12a456')).toBe('emailCodeInvalid')
  })

  it('evaluates live password rule pills and detects disallowed characters', () => {
    expect(evaluatePasswordRules('')).toEqual({
      length: false,
      case: false,
      digit: false,
      hasIllegal: false,
      special: false,
    })

    expect(evaluatePasswordRules('Abcd123#')).toEqual({
      length: true,
      case: true,
      digit: true,
      hasIllegal: false,
      special: true,
    })

    expect(evaluatePasswordRules('Abcd123!')).toEqual({
      length: true,
      case: true,
      digit: true,
      hasIllegal: true,
      special: false,
    })
  })

  it('maps error keys to readable Chinese prompts', () => {
    expect(fieldErrorText('emailRequired')).toBe('请输入邮箱')
    expect(fieldErrorText('emailCodeInvalid')).toBe('验证码为 6 位数字')
    expect(fieldErrorText(null)).toBe('')
  })
})

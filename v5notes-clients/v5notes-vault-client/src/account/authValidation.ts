export const PASSWORD_PATTERN = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[#$*@&])[A-Za-z\d#$*@&]{8,30}$/
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
/** 后端邮件验证码为 6 位数字 */
export const EMAIL_CODE_PATTERN = /^\d{6}$/

export type AuthFieldErrorKey =
  | 'accountRequired'
  | 'emailRequired'
  | 'emailInvalid'
  | 'passwordRequired'
  | 'passwordInvalid'
  | 'emailCodeRequired'
  | 'emailCodeInvalid'

export interface PasswordRuleStatus {
  length: boolean
  case: boolean
  digit: boolean
  special: boolean
  hasIllegal: boolean
}

const MESSAGES: Record<AuthFieldErrorKey, string> = {
  accountRequired: '请输入账号',
  emailRequired: '请输入邮箱',
  emailInvalid: '邮箱格式不正确',
  passwordRequired: '请输入密码',
  passwordInvalid: '密码须含大小写字母、数字与特殊字符 #$*@&，长度 8–30',
  emailCodeRequired: '请输入验证码',
  emailCodeInvalid: '验证码为 6 位数字',
}

export function fieldErrorText(key: AuthFieldErrorKey | null | undefined): string {
  return key ? MESSAGES[key] : ''
}

export function validateLoginAccount(value: string): AuthFieldErrorKey | null {
  const trimmed = value.trim()
  if (!trimmed) return 'accountRequired'
  if (trimmed.includes('@') && (!EMAIL_PATTERN.test(trimmed) || trimmed.length > 50)) return 'emailInvalid'
  return null
}

export function validateEmail(value: string): AuthFieldErrorKey | null {
  const trimmed = value.trim()
  if (!trimmed) return 'emailRequired'
  if (!EMAIL_PATTERN.test(trimmed) || trimmed.length > 50) return 'emailInvalid'
  return null
}

export function validatePassword(value: string, mode: 'login' | 'register'): AuthFieldErrorKey | null {
  if (!value) return 'passwordRequired'
  if (mode === 'register' && !PASSWORD_PATTERN.test(value)) return 'passwordInvalid'
  return null
}

export function validateEmailCode(value: string): AuthFieldErrorKey | null {
  const trimmed = value.trim()
  if (!trimmed) return 'emailCodeRequired'
  if (!EMAIL_CODE_PATTERN.test(trimmed)) return 'emailCodeInvalid'
  return null
}

export function evaluatePasswordRules(value: string): PasswordRuleStatus {
  const hasIllegal = value.length > 0 && /[^A-Za-z\d#$*@&]/.test(value)
  return {
    length: value.length >= 8 && value.length <= 30,
    case: /[a-z]/.test(value) && /[A-Z]/.test(value),
    digit: /\d/.test(value),
    hasIllegal,
    special: /[#$*@&]/.test(value) && !hasIllegal,
  }
}

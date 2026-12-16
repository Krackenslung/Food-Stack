/**
 * What counts as a usable phone number and delivery address at checkout. Mirrors
 * backend/Services/contact_rules.py (the server decides); the mock API uses it too.
 */
const PHONE_CHARS = /^\+?[0-9\s().-]+$/
const PHONE_MIN_DIGITS = 10
const PHONE_MAX_DIGITS = 15

const ADDRESS_MIN_LENGTH = 8
/** A house number, or the usual Mexican ways to say there is none ("s/n", "sin número"). */
const STREET_NUMBER = /[0-9]|\bs\s?\/\s?n\b|\bsin n[uú]mero(?!\p{L})/iu

export function isValidPhone(value: string): boolean {
  const phone = value.trim()
  if (!PHONE_CHARS.test(phone)) return false
  const digits = phone.replace(/[^0-9]/g, '')
  if (digits.length < PHONE_MIN_DIGITS || digits.length > PHONE_MAX_DIGITS) return false
  return new Set(digits).size > 1 // 0000000000
}

export function isValidAddress(value: string): boolean {
  const address = value.trim()
  return (
    address.length >= ADDRESS_MIN_LENGTH &&
    address.split(/\s+/).length >= 2 &&
    /\p{L}/u.test(address) &&
    STREET_NUMBER.test(address)
  )
}

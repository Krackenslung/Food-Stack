import { describe, expect, it } from 'vitest'
import { isValidAddress, isValidPhone } from './contact'

// Same cases as tests/test_contact_rules.py: the server and the form must agree.
describe('contact rules', () => {
  it.each(['6641234567', '+52 664 123 4567', '(619) 555-0148', '664.123.4567', ' 5551234567 '])(
    'accepts the phone %s',
    (phone) => expect(isValidPhone(phone)).toBe(true),
  )

  it.each([
    '',
    'x',
    '123',
    '0000000000',
    '664123456',
    '1'.repeat(16),
    '664-ABC-4567',
    '++6641234567',
  ])('refuses the phone "%s"', (phone) => expect(isValidPhone(phone)).toBe(false))

  it.each([
    'Calle 5 #10',
    'Av. Revolución 1234, Zona Centro',
    'Calle Olmo s/n',
    'Calle Olmo sin número',
  ])('accepts the address %s', (address) => expect(isValidAddress(address)).toBe(true))

  it.each(['', 'x', 'casa', '1234567890', 'mi casa azul', 'a 1'])(
    'refuses the address "%s"',
    (address) => expect(isValidAddress(address)).toBe(false),
  )
})

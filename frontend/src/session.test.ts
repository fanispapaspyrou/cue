import { expect, it } from 'vitest'
import { auebEmail } from './session'

it('accepts AUEB addresses only', () => {
  expect(auebEmail(' P3000000@AUEB.gr ')).toBe('p3000000@aueb.gr')
  expect(auebEmail('someone@dmst.aueb.gr')).toBe('someone@dmst.aueb.gr')
  for (const bad of ['', 'aueb.gr', '@aueb.gr', 'a@gmail.com', 'a@notaueb.gr', 'a@aueb.gr.evil.com', 'a b@aueb.gr', 'a@b@aueb.gr'])
    expect(auebEmail(bad)).toBeNull()
})

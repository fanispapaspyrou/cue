import { expect, it } from 'vitest'
import { auebEmail, safeRedirectPath } from './session'

it('accepts @aueb.gr addresses only', () => {
  expect(auebEmail(' P3000000@AUEB.gr ')).toBe('p3000000@aueb.gr')
  expect(auebEmail('student@aueb.gr')).toBe('student@aueb.gr')
  for (const bad of [
    '',
    'aueb.gr',
    '@aueb.gr',
    'a@gmail.com',
    'a@notaueb.gr',
    'someone@dmst.aueb.gr',
    'a@aueb.gr.evil.com',
    'a b@aueb.gr',
    'a@b@aueb.gr',
  ])
    expect(auebEmail(bad)).toBeNull()
})

it('only allows relative same-origin redirect paths', () => {
  expect(safeRedirectPath('/projects/db-shop')).toBe('/projects/db-shop')
  expect(safeRedirectPath('/calendar?month=2026-12')).toBe('/calendar?month=2026-12')
  for (const bad of [undefined, '', 'https://evil.example', '//evil.example', 'projects'])
    expect(safeRedirectPath(bad)).toBe('/')
})

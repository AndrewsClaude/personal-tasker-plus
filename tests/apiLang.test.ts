import { expect, test } from 'bun:test'
import { API_STR, parseApiLang } from '../src/shared/apiErrors'

test('english api dictionary mirrors every russian key', () => {
  expect(Object.keys(API_STR.en).sort()).toEqual(
    Object.keys(API_STR.ru).sort(),
  )
  for (const key of Object.keys(API_STR.ru) as (keyof typeof API_STR.ru)[]) {
    expect(typeof API_STR.en[key]).toBe('string')
    expect(API_STR.en[key].length).toBeGreaterThan(0)
  }
})

test('Accept-Language negotiates english, everything else is russian', () => {
  expect(parseApiLang('en-US,en;q=0.9')).toBe('en')
  expect(parseApiLang('en')).toBe('en')
  expect(parseApiLang('EN-gb')).toBe('en')
  expect(parseApiLang('ru-RU,ru;q=0.9')).toBe('ru')
  expect(parseApiLang('de-DE,de;q=0.9')).toBe('ru')
  expect(parseApiLang('')).toBe('ru')
  expect(parseApiLang(null)).toBe('ru')
  expect(parseApiLang(undefined)).toBe('ru')
})

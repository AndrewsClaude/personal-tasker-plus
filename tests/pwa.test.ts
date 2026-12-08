import { describe, expect, test } from 'bun:test'
import { parseInitialTab } from '../src/client/pwa'

describe('parseInitialTab', () => {
  test('returns the requested tab', () => {
    expect(parseInitialTab('?tab=tasks')).toBe('tasks')
    expect(parseInitialTab('?tab=planner')).toBe('planner')
    expect(parseInitialTab('?tab=settings')).toBe('settings')
    expect(parseInitialTab('?tab=home')).toBe('home')
  })

  test('ignores extra params', () => {
    expect(parseInitialTab('?a=1&tab=tasks&b=2')).toBe('tasks')
  })

  test('returns null without or with unknown tab', () => {
    expect(parseInitialTab('')).toBeNull()
    expect(parseInitialTab('?tab=bogus')).toBeNull()
    expect(parseInitialTab('?tab=')).toBeNull()
  })
})

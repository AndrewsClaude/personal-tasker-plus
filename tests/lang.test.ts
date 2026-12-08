import { expect, test } from 'bun:test'
import {
  STR,
  daysWord,
  fmtDate,
  greeting,
  tasksWord,
} from '../src/client/lang'

test('english dictionary mirrors every russian key', () => {
  expect(Object.keys(STR.en).sort()).toEqual(Object.keys(STR.ru).sort())
  for (const group of ['kind', 'prio', 'effort', 'recur', 'cat'] as const) {
    expect(Object.keys(STR.en[group]).sort()).toEqual(
      Object.keys(STR.ru[group]).sort(),
    )
  }
  expect(STR.en.badges).toHaveLength(STR.ru.badges.length)
  expect(STR.en.badges.every((b) => b.name && b.desc)).toBe(true)
})

test('russian plurals follow the 1/2-4/5+ rule with teens exception', () => {
  expect([1, 21, 101].map((n) => tasksWord(n, 'ru'))).toEqual([
    'задача',
    'задача',
    'задача',
  ])
  expect([2, 3, 4, 22].map((n) => tasksWord(n, 'ru'))).toEqual([
    'задачи',
    'задачи',
    'задачи',
    'задачи',
  ])
  expect([0, 5, 11, 14, 25].map((n) => tasksWord(n, 'ru'))).toEqual([
    'задач',
    'задач',
    'задач',
    'задач',
    'задач',
  ])
  expect(tasksWord(1, 'en')).toBe('task')
  expect(tasksWord(7, 'en')).toBe('tasks')
  expect(daysWord(1, 'ru')).toBe('день')
  expect(daysWord(3, 'ru')).toBe('дня')
  expect(daysWord(5, 'ru')).toBe('дней')
  expect(daysWord(1, 'en')).toBe('day')
  expect(daysWord(2, 'en')).toBe('days')
})

test('dates format per locale', () => {
  expect(fmtDate('2026-12-07', 'ru')).toBe('07.12.2026')
  expect(fmtDate('2026-12-07', 'en')).toBe('12/07/2026')
})

test('greeting follows the time of day in both languages', () => {
  const at = (h: number) => new Date(2026, 11, 7, h, 0, 0)
  expect(greeting(at(6), 'ru')).toBe(STR.ru.greetMorning)
  expect(greeting(at(13), 'ru')).toBe(STR.ru.greetDay)
  expect(greeting(at(20), 'ru')).toBe(STR.ru.greetEvening)
  expect(greeting(at(0), 'ru')).toBe(STR.ru.greetNight)
  expect(greeting(at(6), 'en')).toBe(STR.en.greetMorning)
  expect(greeting(at(23), 'en')).toBe(STR.en.greetNight)
})

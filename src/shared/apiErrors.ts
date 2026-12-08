export type ApiLang = 'ru' | 'en'

const ru = {
  tooLarge: 'Запрос слишком большой.',
  needAuth: 'Войдите, чтобы видеть задачи.',
  csrf: 'Междоменный запрос отклонён.',
  noDb: 'Приложение ещё настраивается. Попробуйте позже.',
  badTask: 'Некорректные данные задачи.',
  badTitle: 'Название от 1 до 200 символов.',
  badDesc: 'Описание до 2000 символов.',
  badKind: 'Некорректный тип задачи.',
  badSubtask: 'Некорректная подзадача.',
  badDate: 'Дата в формате ГГГГ-ММ-ДД.',
  badTime: 'Время в формате ЧЧ:ММ.',
  badPriority: 'Некорректный приоритет.',
  badEffort: 'Некорректная оценка усилий.',
  badCategory: 'Некорректная категория.',
  badTags: 'Теги: до 10 штук, каждый до 30 символов.',
  badNotes: 'Заметки до 5000 символов.',
  badRecurrence: 'Некорректное повторение.',
  badPushSub: 'Некорректная push-подписка.',
  noPush: 'Push-уведомления не настроены на сервере.',
  pushTestTitle: 'Тестовое уведомление',
  pushTestBody: 'Уведомления работают ✓',
  notFound: 'Задача не найдена.',
  noParent: 'Родительская задача не найдена.',
  serverError: 'Что-то пошло не так. Попробуйте ещё раз.',
}

export type ApiStrings = typeof ru

const en: ApiStrings = {
  tooLarge: 'Request too large.',
  needAuth: 'Sign in to view tasks.',
  csrf: 'Cross-origin request rejected.',
  noDb: 'The app is still being set up. Try again later.',
  badTask: 'Invalid task data.',
  badTitle: 'Title must be 1–200 characters.',
  badDesc: 'Description up to 2000 characters.',
  badKind: 'Invalid task kind.',
  badSubtask: 'Invalid subtask.',
  badDate: 'Date as YYYY-MM-DD.',
  badTime: 'Time as HH:MM.',
  badPriority: 'Invalid priority.',
  badEffort: 'Invalid effort value.',
  badCategory: 'Invalid category.',
  badTags: 'Tags: up to 10, each up to 30 characters.',
  badNotes: 'Notes up to 5000 characters.',
  badRecurrence: 'Invalid recurrence.',
  badPushSub: 'Invalid push subscription.',
  noPush: 'Push notifications are not configured on the server.',
  pushTestTitle: 'Test notification',
  pushTestBody: 'Notifications are working ✓',
  notFound: 'Task not found.',
  noParent: 'Parent task not found.',
  serverError: 'Something went wrong. Try again.',
}

export const API_STR: Record<ApiLang, ApiStrings> = { ru, en }

/** UI language from an Accept-Language header; defaults to Russian. */
export function parseApiLang(header: string | null | undefined): ApiLang {
  if (!header) return 'ru'
  return header.split(',')[0].trim().toLowerCase().startsWith('en')
    ? 'en'
    : 'ru'
}

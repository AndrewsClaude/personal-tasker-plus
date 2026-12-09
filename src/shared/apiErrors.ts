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
  badAmount: 'Сумма должна быть больше нуля.',
  badCurrency: 'Валюта: RUB, EUR или USD.',
  badTxnType: 'Тип записи: доход или расход.',
  badFinanceCategory: 'Некорректная категория.',
  badComment: 'Комментарий до 500 символов.',
  badGoalType: 'Тип цели: накопление или лимит.',
  badTarget: 'Целевая сумма должна быть больше нуля.',
  badWallet: 'Некорректная сумма кошелька.',
  badFxRate: 'Курс — число больше нуля.',
  noFxRates: 'Сначала задайте курсы валют.',
  badConvert: 'Конвертация: разные валюты RUB, EUR или USD.',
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
  badAmount: 'Amount must be greater than zero.',
  badCurrency: 'Currency: RUB, EUR or USD.',
  badTxnType: 'Entry type: income or expense.',
  badFinanceCategory: 'Invalid category.',
  badComment: 'Comment up to 500 characters.',
  badGoalType: 'Goal type: saving or limit.',
  badTarget: 'Target amount must be greater than zero.',
  badWallet: 'Invalid wallet amount.',
  badFxRate: 'Rate must be a number above zero.',
  noFxRates: 'Set the exchange rates first.',
  badConvert: 'Convert needs two different currencies: RUB, EUR or USD.',
}

export const API_STR: Record<ApiLang, ApiStrings> = { ru, en }

/** UI language from an Accept-Language header; defaults to Russian. */
export function parseApiLang(header: string | null | undefined): ApiLang {
  if (!header) return 'ru'
  return header.split(',')[0].trim().toLowerCase().startsWith('en')
    ? 'en'
    : 'ru'
}

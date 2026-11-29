# AS-IS: сверка ТЗ от 29.11.2026 с кодом

Дата сверки: 29.11.2026, ветка `feat/mila-platform`. Статусы: VERIFIED (есть код и тест), PARTIAL, MISSING, DEFERRED. Здесь «VERIFIED» значит только то, что я нашёл в коде и тестах. Пункты, которые я целиком не перепроверял, помечены PARTIAL или MISSING.

| ID | Статус | Где в коде / тест | Что не доделано | Риск |
|---|---|---|---|---|
| P0-01 очередь сообщений и MockTransport | PARTIAL → сделано в этом этапе | `lifecycle.ts`, `lifecycle-templates.ts`, `delivery.ts`, `suppression.ts`; новое `transport.ts`; `tests/lifecycle.test.ts` | Было: имитация уже была, но флаг `LIFECYCLE_SEND=1` вёл в ветку реальной отправки. Теперь живой отправки в коде нет, только `MockTransport` (`simulated`). Состояния `draft→approved→scheduled` как отдельные стадии не введены | средний |
| P0-02 автозапуск без отправки | PARTIAL | `api/v1/cron/tick`, `jobs.ts` (уникальные run_key, 3 попытки, backoff), `tests/jobs.test.ts` | Нет cron в `wrangler.jsonc`; нет блока «зависшие и проваленные задачи» на «Обзоре»; нет runbook | средний |
| P0-03 2FA и роли | MISSING (роли VERIFIED) | `auth.ts` (3 отдельные сессии), `tests/auth.test.ts`, `login-throttle.ts` | TOTP, recovery-коды, журнал 2FA; проверка CSRF и экспортов по списку ТЗ | высокий |
| P0-04 backup и восстановление | MISSING | миграции через GitHub Actions | Runbook, пробное восстановление во временную D1, отчёт | высокий |
| P0-05 слияние дублей | MISSING | | Экран слияния, перелинковка, журнал | средний |
| P0-05 версии согласий | PARTIAL | `consents` (purpose, channel, policy_version, granted_at, withdrawn_at) | Нет текста согласия, источника и доказательства; отдельная история для отзывов | средний |
| P0-05 жалоба блокирует продажи | VERIFIED | `lifecycle.ts` (открытая жалоба: follow-up и повторный визит ждут), тесты lifecycle и client-model | Видимость причины мастеру | низкий |
| P0-05 отписка, частота | PARTIAL | `suppression.ts`, `tests/p0-kit.test.ts` | Ссылка отписки и ограничение частоты по настройке мастера | средний |
| P1-01 буфер до/после | PARTIAL | `service_rules.buffer_before_min`, `buffer_min` услуги | Единый экран, ручные записи, snapshot условий в записи | средний |
| P1-01 пакеты услуг | MISSING | | Запись на несколько услуг | средний |
| P1-02 очередь на перерыв | PARTIAL | `master-state.ts`, `master-replies.ts` | Групповой список «разобрать / отложить / решено» | низкий |
| P1-02 вечерняя сводка | VERIFIED | `brief.ts`, `jobs.ts` | Показать время обновления | низкий |
| P1-03 сценарии и aftercare | PARTIAL | `playbooks.json` (30), `/owner/scripts`, `tests/playbooks.test.ts` | Workflow «черновик → утверждение → версия», тесты 30 ситуаций на 3 языках | средний |
| P1-04 срок бонусов | MISSING | `loyalty_ledger` без срока | `expires_at`, правило 1,5 × интервала, идемпотентное истечение | средний |
| P1-04 VIP калькулятор | MISSING | ручной резерв есть | what-if калькулятор | низкий |
| P1-05 редактор контента | MISSING | `/owner/library` только просмотр | Жизненный цикл и редактор | средний |
| P1-06 SEO и AI-доступность | PARTIAL | `robots.ts`, `sitemap.ts`, `seo.ts`, `SITE_INDEXABLE` | Проверка hreflang и исключений, structured data из утверждённых фактов, публичный каталог услуг | средний |
| P1-07 кампании | MISSING | | Конструктор, драфты по событиям, отчёт симуляции | средний |
| P1-08 аналитика | PARTIAL | `/owner/summary` | Воронка, заполненность, no-show, честные «нет данных» | низкий |
| P2-01 новый салон | PARTIAL | `tenants`, `tenant_profile`, изоляция в тестах | Мастер создания салона в `/platform`, публичный сайт по hostname | средний |
| P2-02 тикеты | MISSING | | Все | низкий |
| P2-03 голосовые команды | PARTIAL | `VoiceField`, `SpeakButton` | Разбор → предпросмотр → подтверждение → выполнение | низкий |

## Что сделано в этом этапе

См. `TEST_REPORT.md` и `ACCEPTANCE_RESULTS.csv`. Остальное в плане `IMPLEMENTATION_PLAN.md`.

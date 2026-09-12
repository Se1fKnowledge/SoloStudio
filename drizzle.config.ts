import { defineConfig } from 'drizzle-kit';

/**
 * Настройки drizzle-kit — генератора миграций.
 *
 * Миграции лежат рядом со схемой, в electron/db/migrations, и попадают в
 * сборку приложения: при запуске они применяются к базе пользователя.
 * Правила проекта (раздел 7 чек-листа) требуют миграцию на каждое изменение
 * схемы, а не ручной ALTER.
 *
 * Файл базы данных здесь не указан намеренно: приложение открывает её в
 * системной папке пользовательских данных, а её путь зависит от ОС.
 * Генератору достаточно схемы.
 */
export default defineConfig({
  dialect: 'sqlite',
  schema: './electron/db/schema.ts',
  out: './electron/db/migrations',
  strict: true,
  verbose: true
});

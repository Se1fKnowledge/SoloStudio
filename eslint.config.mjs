import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import reactHooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  {
    ignores: [
      'out/**',
      'release/**',
      'node_modules/**',
      // Прежний прототип оставлен как справочник поведения и намеренно
      // не приводится к новым правилам.
      'legacy/**',
      'docs/**'
    ]
  },

  js.configs.recommended,
  tseslint.configs.recommended,

  // Интерфейс: браузерное окружение плюс правила хуков React.
  // Берём набор из пространства configs.flat: одноимённый конфиг верхнего
  // уровня остался в старом формате eslintrc и во flat config не работает.
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: { globals: globals.browser },
    ...reactHooks.configs.flat['recommended-latest']
  },

  // Главный процесс, preload и служебные скрипты: окружение Node.
  {
    files: ['electron/**/*.ts', 'scripts/**/*.mjs', 'electron.vite.config.ts'],
    languageOptions: { globals: globals.node }
  }
);

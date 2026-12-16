import { resolve } from 'node:path';
import { defineConfig, externalizeDepsPlugin } from 'electron-vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Раскладка папок согласована в SoloStudio_AI_Agent_Prompt.md, раздел 3:
// electron/ — главный процесс и preload, src/ — renderer (React).
// Имена выходных файлов заданы через rollupOptions.input, чтобы получить
// out/main/index.js — ровно то, что указано в package.json → "main".
export default defineConfig({
  main: {
    // externalizeDepsPlugin не даёт бандлить зависимости из "dependencies":
    // better-sqlite3 — нативный модуль, его нельзя прогонять через vite.
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: resolve(__dirname, 'out/main'),
      rollupOptions: {
        input: { index: resolve(__dirname, 'electron/main.ts') }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      outDir: resolve(__dirname, 'out/preload'),
      rollupOptions: {
        input: { index: resolve(__dirname, 'electron/preload.ts') }
      }
    }
  },
  renderer: {
    root: resolve(__dirname, 'src'),
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': resolve(__dirname, 'src'),
        // Тот же алиас объявлен в tsconfig.web.json; здесь он нужен сборщику.
        '@shared': resolve(__dirname, 'src/shared')
      }
    },
    build: {
      outDir: resolve(__dirname, 'out/renderer'),
      // electron-vite не минифицирует renderer по умолчанию: без этой строки
      // в установщик уезжает React в неминифицированном виде (629 КБ против
      // ~180 КБ). Главный процесс и preload намеренно оставляем читаемыми —
      // они крошечные, а разбирать их стектрейсы проще без минификации.
      minify: 'esbuild',
      rollupOptions: {
        input: { index: resolve(__dirname, 'src/index.html') },
        output: { manualChunks: { calendar: ['@js-temporal/polyfill'] } }
      }
    }
  }
});

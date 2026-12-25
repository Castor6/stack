import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

export default defineConfig({
  root: 'client',
  plugins: [
    vue(),
    {
      name: 'stack-startup',
      apply: 'build',
      // Fetch the application CSS immediately without blocking the inline startup screen.
      transformIndexHtml: {
        order: 'post',
        handler: (html) =>
          html.replaceAll('<link rel="stylesheet"', '<link rel="preload" as="style" data-app-style'),
      },
    },
  ],
  build: {
    outDir: '../dist/client',
    emptyOutDir: true,
    target: ['chrome109', 'safari16.4', 'firefox115'],
  },
  worker: { format: 'es' },
  server: {
    host: '127.0.0.1',
    proxy: { '/api': 'http://127.0.0.1:3210' },
    fs: { allow: ['client', 'shared', 'node_modules'] },
  },
})

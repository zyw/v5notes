import { defineConfig } from 'vite'

export default defineConfig({
  server: {
    proxy: {
      '/public/v1': {
        target: 'http://127.0.0.1:8080',
        changeOrigin: true,
      },
    },
  },
  appType: 'spa',
})

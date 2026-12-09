import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'react-vendor',
              test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
            },
            {
              name: 'router-state-vendor',
              test: /[\\/]node_modules[\\/](react-router|@reduxjs\/toolkit|react-redux|redux|redux-thunk|immer|reselect)[\\/]/,
            },
            {
              name: 'net-sanitize-vendor',
              test: /[\\/]node_modules[\\/](axios|dompurify)[\\/]/,
            },
          ],
        },
      },
    },
  },
  server: {
    port: 5173,
    warmup: {
      clientFiles: [
        './src/pages/Landing/index.jsx',
        './src/pages/Auth/Signup.jsx',
        './src/pages/Auth/Login.jsx',
        './src/components/layout/AuthLayout.jsx',
        './src/pages/Dashboard/index.jsx',
        './src/components/layout/Sidebar.jsx',
      ],
    },
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:5000',
        changeOrigin: true,
      },
    },
  },
  preview: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:5000',
        changeOrigin: true,
      },
    },
  },
})

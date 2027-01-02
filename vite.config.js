import process from 'node:process'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

function inlineEntryCss() {
  return {
    name: 'inline-entry-css',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const htmlAsset = bundle['index.html']
      if (!htmlAsset || htmlAsset.type !== 'asset' || typeof htmlAsset.source !== 'string') return

      let html = htmlAsset.source
      html = html.replace(
        /<link\s+rel="stylesheet"[^>]*href="\/(assets\/index-[^"]+\.css)"[^>]*>\s*/g,
        (match, assetKey) => {
          const cssAsset = bundle[assetKey]
          if (!cssAsset || cssAsset.type !== 'asset') return match
          const cssSource = typeof cssAsset.source === 'string'
            ? cssAsset.source
            : new TextDecoder().decode(cssAsset.source)
          // Keep the emitted CSS asset in the bundle so Vite's __vite__mapDeps
          // preload references for lazy routes never 404 with text/plain.
          return `<style>${cssSource}</style>\n  `
        },
      )
      htmlAsset.source = html
    },
  }
}

// https://vite.dev/config/
export default defineConfig(({ command }) => {
  // Some build environments (for example Vercel) set NODE_ENV=development.
  // Vite then uses the development React runtime and keeps import.meta.env.DEV
  // true. Set it in the Vite config for builds only, as Vite recommends;
  // the dev server keeps development mode and HMR.
  if (command === 'build') {
    process.env.NODE_ENV = 'production'
  }

  return {
    plugins: [react(), inlineEntryCss()],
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
                name: 'net-vendor',
                test: /[\\/]node_modules[\\/]axios[\\/]/,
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
  }
})

import React from 'react'
import ReactDOM from 'react-dom/client'
import { Provider } from 'react-redux'
import { store } from './redux/store'
import App from './App'
import './index.css'

if (typeof document !== 'undefined') {
  const fontLink = document.getElementById('ws-google-fonts')
  if (fontLink) {
    fontLink.rel = 'stylesheet'
  }
}

window.addEventListener('vite:preloadError', () => {
  try {
    const lastReload = Number(sessionStorage.getItem('ws_chunk_reload_ts') || 0)
    if (!lastReload || Date.now() - lastReload > 15000) {
      sessionStorage.setItem('ws_chunk_reload_ts', String(Date.now()))
      window.location.reload()
    }
  } catch {
    window.location.reload()
  }
})

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Provider store={store}>
      <App />
    </Provider>
  </React.StrictMode>
)

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import './styles.css'

const container = document.getElementById('root')
if (!container) {
  throw new Error('Root container missing')
}

const root = createRoot(container)
const previewView = new URLSearchParams(window.location.search).get('preview')
const normalizedPath = window.location.pathname.replace(/\/+$/, '')
const standaloneSimPay = normalizedPath === '/sim-pay'

if (standaloneSimPay) {
  void import('./screens/SimPayPage').then(({ SimPayPage }) => {
    root.render(
      <StrictMode>
        <SimPayPage />
      </StrictMode>,
    )
  })
} else if (import.meta.env.DEV && previewView !== null) {
  const initialView = previewView.startsWith('/') ? previewView : '/'
  if (!window.location.hash) {
    window.location.hash = '#/' + initialView.replace(/^\//, '')
  }
  void import('./screens/PreviewHarness').then(({ PreviewHarness }) => {
    root.render(
      <StrictMode>
        <PreviewHarness />
      </StrictMode>,
    )
  })
} else {
  void import('./App').then(({ App }) => {
    root.render(
      <StrictMode>
        <App />
      </StrictMode>,
    )
  })
}

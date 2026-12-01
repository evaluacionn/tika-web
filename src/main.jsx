import React from 'react'
import ReactDOM from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import App from './App.jsx'
import { processAuthRedirect } from './lib/authRedirect.js'
import './index.css'

const root = ReactDOM.createRoot(document.getElementById('root'))

// Exchange a Supabase Auth ?code=... (email confirmation / password reset)
// and set the target #/route BEFORE HashRouter reads the URL.
processAuthRedirect()
  .catch(() => null)
  .finally(() => {
    root.render(
      <React.StrictMode>
        <HashRouter>
          <App />
        </HashRouter>
      </React.StrictMode>
    )
  })

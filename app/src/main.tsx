import { createRoot } from 'react-dom/client'
import { App } from './App'
import { Gate } from './Gate'
import './style.css'

createRoot(document.getElementById('root')!).render(
  <Gate>
    <App />
  </Gate>,
)

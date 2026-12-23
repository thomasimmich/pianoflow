import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, HashRouter, Route, Routes } from 'react-router-dom'
import { ONLINE } from './api.ts'
import { Library } from './pages/Library.tsx'
import { Practice } from './pages/Practice.tsx'
import { Review } from './pages/Review.tsx'
import './styles.css'

// A static host only knows index.html, so the page address goes after a #.
const Router = ONLINE ? HashRouter : BrowserRouter

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Router>
      <Routes>
        {!ONLINE && <Route path="/songs/:id/review" element={<Review />} />}
        <Route path="/songs/:id" element={<Practice />} />
        <Route path="*" element={<Library />} />
      </Routes>
    </Router>
  </StrictMode>,
)

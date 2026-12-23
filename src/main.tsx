import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { Library } from './pages/Library.tsx'
import { Practice } from './pages/Practice.tsx'
import { Review } from './pages/Review.tsx'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/songs/:id/review" element={<Review />} />
        <Route path="/songs/:id" element={<Practice />} />
        <Route path="*" element={<Library />} />
      </Routes>
    </BrowserRouter>
  </StrictMode>,
)

import { StrictMode, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from './context/AuthContext';
import '@fontsource-variable/newsreader/opsz.css';
import '@fontsource-variable/newsreader/opsz-italic.css';
import '@fontsource-variable/schibsted-grotesk/wght.css';
import '@fontsource-variable/caveat/wght.css';
import './index.css';
import App from './App';

function BootReady() {
  useLayoutEffect(() => {
    document.documentElement.removeAttribute('data-booting');
  }, []);
  return null;
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <BootReady />
        <App />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>
);

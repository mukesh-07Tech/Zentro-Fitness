import React from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import './styles/forge.css';
import './styles/portal.css';
import App from './App.jsx';
import { AuthProvider } from './contexts/AuthContext.jsx';
import { TenantProvider } from './contexts/TenantContext.jsx';
import { ToastProvider } from './components/ui.jsx';

createRoot(document.getElementById('root')).render(
  <HashRouter>
    <ToastProvider>
      <AuthProvider>
        <TenantProvider>
          <App />
        </TenantProvider>
      </AuthProvider>
    </ToastProvider>
  </HashRouter>,
);

if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => {});

// frontend/src/index.js
import React from 'react';
import ReactDOM from 'react-dom/client';
import { ThemeProvider } from '@cloistr/ui';
import './lib/install'; // listens from the start: the browser offers installing only once
import { moveOldFilters } from './lib/filterAddress';
import App from './App';
import './App.css';

moveOldFilters();

const root = ReactDOM.createRoot(document.getElementById('root'));

root.render(
  <React.StrictMode>
    <ThemeProvider>
      <App />
    </ThemeProvider>
  </React.StrictMode>
);
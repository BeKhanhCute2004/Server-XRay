import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Guard } from './Guard';
import Start from './Start';
import './style.css';

createRoot(document.getElementById('root')!).render(<StrictMode><Guard whole><Start /></Guard></StrictMode>);

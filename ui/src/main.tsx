import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Guard } from './Guard';
import Shell from './Shell';
import './fonts.css';
import './style.css';

// Names are printed on the scene from a canvas, which takes whatever font there is at that moment.
void Promise.race([Promise.all(['500 16px "IBM Plex Sans Condensed"', '400 16px "IBM Plex Sans"'].map(f => document.fonts.load(f, 'aĐạ'))), new Promise(r => setTimeout(r, 1500))]).then(() =>
  createRoot(document.getElementById('root')!).render(<StrictMode><Guard whole><Shell /></Guard></StrictMode>));

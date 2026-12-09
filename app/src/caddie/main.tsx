import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import CaddieLab from './CaddieLab';
import { resolveTheme, THEME_KEY } from '../theme';
import '../styles/tokens.css';
import '../styles/base.css';
import '../styles/ds.css';
import './caddie.css';

document.documentElement.dataset.theme = resolveTheme(
  localStorage.getItem(THEME_KEY),
  matchMedia('(prefers-color-scheme: dark)').matches,
);
const root = document.getElementById('root');
if (root)
  createRoot(root).render(
    <StrictMode>
      <CaddieLab />
    </StrictMode>,
  );

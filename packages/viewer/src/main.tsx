import './styles.css';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { loadEmbeddedData } from './data.js';

const root = document.getElementById('root');
if (root === null) throw new Error('Missing #root element');
createRoot(root).render(<App data={loadEmbeddedData()} {...(window.__USERTWIN_ASSETS__ ? { assets: window.__USERTWIN_ASSETS__ } : {})} />);

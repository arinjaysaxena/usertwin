import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { loadEmbeddedData } from './data.js';

const root = document.getElementById('root');
if (root === null) throw new Error('Missing #root element');
createRoot(root).render(<App data={loadEmbeddedData()} />);

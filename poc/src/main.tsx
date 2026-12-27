import 'virtual:polyfills';
import { createRoot } from 'react-dom/client';
import '../../app/src/styles/tokens.css';
import '../../app/src/styles/base.css';
import './poc.css';
import { App } from './App';

const container = document.getElementById('root');
if (container) createRoot(container).render(<App />);

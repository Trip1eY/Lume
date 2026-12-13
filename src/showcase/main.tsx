import { createRoot } from 'react-dom/client';
import App from '../App';
import '../styles.css';
import { showcase } from './Showcase';
import './showcase.css';

createRoot(document.getElementById('root')!).render(<App showcase={showcase} />);

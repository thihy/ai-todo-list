import React from 'react';
import { createRoot } from 'react-dom/client';
import { PetApp } from '@ai-todo/plugin-pet/renderer';
import '@ai-todo/plugin-pet/styles.css';
import { Companion } from './Companion';
createRoot(document.getElementById('root')!).render(
  <React.StrictMode><PetApp Companion={Companion} /></React.StrictMode>,
);

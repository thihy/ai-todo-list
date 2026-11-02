import React from 'react';
import { createRoot } from 'react-dom/client';
import { PetApp } from './PetApp';
import './pet.css';
createRoot(document.getElementById('root')!).render(<React.StrictMode><PetApp /></React.StrictMode>);

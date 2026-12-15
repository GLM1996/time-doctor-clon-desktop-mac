import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import './App.css';
import ActivityBar from './components/ActivityBar.jsx';
import InactivityAlert from './components/InactivityAlert.jsx';

const params = new URLSearchParams(window.location.search);
const RootView = params.get('inactivityAlert') === '1' ? InactivityAlert : params.get('activityBar') === '1' ? ActivityBar : App;

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <RootView />
  </React.StrictMode>
);
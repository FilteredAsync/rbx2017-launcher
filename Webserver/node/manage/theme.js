'use strict';

// Light or dark, set on <html data-theme> before anything is drawn (this file
// is not deferred, so the page never flashes the wrong one). It follows the
// system until someone picks one in the top bar.

const THEMES = ['system', 'light', 'dark'];
const systemDark = window.matchMedia('(prefers-color-scheme: dark)');

function themeChoice() {
  let saved = null;
  try { saved = localStorage.getItem('manageTheme'); } catch (error) { /* private window */ }
  return THEMES.includes(saved) ? saved : 'system';
}

function applyTheme() {
  const choice = themeChoice();
  document.documentElement.dataset.theme = choice === 'system' ? (systemDark.matches ? 'dark' : 'light') : choice;
}

function setTheme(choice) {
  try {
    if (choice === 'system') localStorage.removeItem('manageTheme');
    else localStorage.setItem('manageTheme', choice);
  } catch (error) { /* private window: until the page is closed */ }
  applyTheme();
  if (choice !== 'system') document.documentElement.dataset.theme = choice;
}

applyTheme();
systemDark.addEventListener('change', applyTheme);

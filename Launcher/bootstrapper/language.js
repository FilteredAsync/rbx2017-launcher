'use strict';

// The language picked in the launcher (options.js), for i18n.js, which comes next.
try {
  const picked = location.hash.slice(1);
  if (picked) localStorage.setItem('rbx2017.language', picked);
  else localStorage.removeItem('rbx2017.language');
} catch (error) { /* no storage: this PC's language */ }

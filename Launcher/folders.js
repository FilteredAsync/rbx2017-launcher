'use strict';

// One of the player's own folders ('desktop', 'documents'), or '' when Windows
// cannot name it: moved to a drive or a OneDrive that is gone. Electron's
// getPath throws then, and at the start that kept the launcher from opening.
module.exports = function folderOf(app, name) {
  try {
    return app.getPath(name);
  } catch (error) {
    return '';
  }
};

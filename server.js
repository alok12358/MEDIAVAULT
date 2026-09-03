// ═══════════════════════════════════════════════════════════════
// Root entry point for Azure App Service & cloud platforms
// Auto-installs missing dependencies if deployed without node_modules
// ═══════════════════════════════════════════════════════════════

try {
  require('express');
} catch (e) {
  console.log('[Azure Boot] node_modules missing. Auto-installing dependencies on Azure container...');
  const { execSync } = require('child_process');
  try {
    execSync('npm install --omit=dev --no-audit --no-fund', { stdio: 'inherit', cwd: __dirname });
    console.log('[Azure Boot] Dependencies installed successfully!');
  } catch (err) {
    console.error('[Azure Boot] Failed to auto-install dependencies:', err.message);
  }
}

require('./backend/server.js');

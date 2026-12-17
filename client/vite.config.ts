import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

import { connectorArchive } from './connector-archive.mjs';

const downloads = { 'llm-meter-connector.zip': 'connector', 'llm-meter-plugin.zip': 'native-plugin' };
export default defineConfig({
  plugins: [react(), {
    name: 'browser-connector-download',
    generateBundle() {
      for (const [fileName, folder] of Object.entries(downloads))
        this.emitFile({ type: 'asset', fileName, source: connectorArchive(folder) });
    },
    configureServer(server) {
      for (const [fileName, folder] of Object.entries(downloads)) server.middlewares.use('/' + fileName, (_req, res) => {
        res.setHeader('Content-Type', 'application/zip');
        res.end(Buffer.from(connectorArchive(folder)));
      });
    },
  }],
  envDir: '../',
  server: {
    port: 5173,
    proxy: {
      '/mcp': 'http://localhost:3000',
      '/api': 'http://localhost:3000',
      '/generate': 'http://localhost:3000',
      '/usage': 'http://localhost:3000',
      '/checkout': 'http://localhost:3000',
      '/webhooks': 'http://localhost:3000',
    },
  },
});

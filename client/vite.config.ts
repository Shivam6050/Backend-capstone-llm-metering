import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

import { connectorArchive } from './connector-archive.mjs';

export default defineConfig({
  plugins: [react(), {
    name: 'browser-connector-download',
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'llm-meter-connector.zip', source: connectorArchive() });
    },
    configureServer(server) {
      server.middlewares.use('/llm-meter-connector.zip', (_req, res) => {
        res.setHeader('Content-Type', 'application/zip');
        res.end(Buffer.from(connectorArchive()));
      });
    },
  }],
  envDir: '../',
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:3000',
      '/generate': 'http://localhost:3000',
      '/usage': 'http://localhost:3000',
      '/checkout': 'http://localhost:3000',
      '/webhooks': 'http://localhost:3000',
    },
  },
});

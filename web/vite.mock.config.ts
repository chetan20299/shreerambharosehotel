// Screen-audit build: same app, but the backend is the in-browser mock (e2e/mock/mockBackend.ts). Never deployed.
//   npx vite --config vite.mock.config.ts --port 5179
import { fileURLToPath } from 'node:url';
import { defineConfig, mergeConfig, type Plugin } from 'vite';
import base from './vite.config';

const mock = fileURLToPath(new URL('./e2e/mock/mockBackend.ts', import.meta.url));
const swapBackend: Plugin = {
  name: 'swap-backend-for-mock', enforce: 'pre',
  resolveId(source) { return source.endsWith('/firebaseBackend') || source === './firebaseBackend' ? mock : null; },
};
export default mergeConfig(base, defineConfig({ plugins: [swapBackend], server: { proxy: {} } }));

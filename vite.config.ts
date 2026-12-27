import { defineConfig } from 'vite';

export default defineConfig({
  // 相对资源路径：构建产物可从任意目录访问
  base: './',
  server: {
    port: 5173,
    // Windows 编辑器临时目录与验收截图不参与热更新，避免 chokidar watch EBUSY。
    watch: {
      ignored: ['**/.*/**', 'artifacts/**'],
    },
    // 浏览器直连 JPL 受限（CORS/网络）时的本地代理回退路径
    proxy: {
      '/horizons': {
        target: 'https://ssd.jpl.nasa.gov',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/horizons/, '/api/horizons.api'),
        timeout: 20000,
      },
    },
  },
  build: {
    chunkSizeWarningLimit: 1500,
  },
});

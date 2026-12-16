import { defineConfig, loadEnv } from 'vite';

// GitHub Pages serves project sites from /<repo>/. The workflow sets BASE_PATH.
// The Content-Security-Policy is injected at build time so connect-src is limited
// to the one Worker origin (the dev server needs inline scripts, so it is build-only).
export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), 'VITE_'), ...process.env };
  let api = '';
  try { api = env.VITE_API_BASE ? new URL(env.VITE_API_BASE).origin : ''; } catch { /* ignore */ }
  const csp = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src ${api || "'none'"}`,
    "base-uri 'none'",
    "form-action 'none'",
    "manifest-src 'self'",
    "worker-src 'self'",
  ].join('; ');
  return {
    base: process.env.BASE_PATH || '/',
    build: { outDir: 'dist', sourcemap: false },
    plugins: [{
      name: 'csp',
      apply: 'build',
      transformIndexHtml: (html) => html.replace('<!--CSP-->', `<meta http-equiv="Content-Security-Policy" content="${csp}" />`),
    }],
  };
});

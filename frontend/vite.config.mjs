import { cloistrViteConfig, buildVersionPlugin } from '@cloistr/vite-config';

export default cloistrViteConfig({
  // Writes /version.json (commit, ref, pipeline, builtAt) so a deploy can be
  // proven by the commit it serves. The factory does not add it on its own.
  plugins: [buildVersionPlugin()],
  // The same commit inside the page, so an open tab can tell that a newer one is live.
  define: { __BUILD_COMMIT__: JSON.stringify(process.env.CI_COMMIT_SHA || '') },
  server: {
    port: 3000,
  },
  esbuild: {
    loader: 'jsx',
    include: /src\/.*\.js$/,
    exclude: [],
  },
  optimizeDeps: {
    esbuildOptions: {
      loader: {
        '.js': 'jsx',
      },
    },
  },
});

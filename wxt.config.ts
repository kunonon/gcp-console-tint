import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'wxt';

export default defineConfig({
  srcDir: 'src',
  entrypointsDir: 'adapter/in/entrypoints',
  modules: ['@wxt-dev/module-react'],
  webExt: {
    disabled: true,
  },
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: ({ browser }) => ({
    name: 'GCP Console Tint',
    action: {},
    permissions: ['storage'],
    // addons.mozilla.org rejects new extensions without a data collection
    // declaration. This extension sends nothing anywhere: settings stay in
    // storage.local.
    ...(browser === 'firefox' && {
      browser_specific_settings: {
        gecko: {
          id: 'gcp-console-tint@kunonon',
          data_collection_permissions: { required: ['none'] },
        },
      },
    }),
  }),
});

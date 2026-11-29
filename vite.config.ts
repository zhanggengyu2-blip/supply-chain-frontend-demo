import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueJsx from '@vitejs/plugin-vue-jsx'
import UnoCSS from 'unocss/vite'
import { presetWind3 } from 'unocss'
import AutoImport from 'unplugin-auto-import/vite'
import { fileURLToPath, URL } from 'node:url'

export default defineConfig({
  base: './',
  plugins: [vue(), vueJsx(), UnoCSS({ presets: [presetWind3()] }), AutoImport({
    imports: ['vue', 'vue-router', '@vueuse/core', {
      '@/hooks/demo': ['useMessage', 'useI18n', 'useUserStore', 'useUserStoreWithOut'],
      '@/utils/formatTime': ['dateFormatter', 'dateFormatter2'],
      '@/utils/dict': ['getIntDictOptions', 'getStrDictOptions', 'DICT_TYPE']
    }], dts: 'src/auto-imports.d.ts'
  })],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  css: { preprocessorOptions: { scss: { additionalData: '$namespace: "v"; $elNamespace: "el";\n' } } },
  server: { host: '127.0.0.1', port: 8790, strictPort: true },
  build: { chunkSizeWarningLimit: 1700 }
})

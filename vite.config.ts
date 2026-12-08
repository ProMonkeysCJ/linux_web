import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig(({ command }) => ({
  // 构建产物使用相对路径：既能挂在 GitHub Pages 的 /linux_web/ 子路径下，也能放到任意服务器目录
  base: command === 'build' ? './' : '/',
  plugins: [react(), tailwindcss()],
  server: { port: 5173 },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('@xterm')) return 'xterm'
          if (id.includes('node_modules/motion') || id.includes('framer-motion')) return 'motion'
          if (id.includes('node_modules/react')) return 'react'
        },
      },
    },
  },
}))

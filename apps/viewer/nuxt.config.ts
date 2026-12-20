import { galleryFontFamilies } from '../../packages/gallery/fonts'
import { SELF_HOSTED_CAPABILITIES } from '../../packages/contracts/src/entry'
import pkg from '../../package.json'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const galleryI18n = resolve(dirname(fileURLToPath(import.meta.url)), '../../packages/gallery/i18n')

/**
 * 假 API fetch shim:在任何脚本之前(window.fetch 尚未被 ofetch 捕获时)
 * 把 /api/x 请求重写为 /api/x.json,并强制 application/json 响应头。
 * 这样无扩展名静态文件在任意静态托管上都能被 $fetch 正确解析(首次加载即可用,
 * 不依赖 service worker 生命周期)。
 */
const apiShim = `(function(){
  // nuxt-og-image 的 SSR 编译宏在 SPA 模式不存在 → no-op 桩
  if (typeof window.defineOgImage === 'undefined') window.defineOgImage = function () {}
  if (location.protocol === 'file:') return
  var rf = window.fetch.bind(window)
  window.fetch = function (input, init) {
    try {
      var url = typeof input === 'string' ? input : (input && input.url) || ''
      var u = new URL(url, location.origin)
      if (u.pathname.indexOf('/api/') === 0 && u.pathname.slice(-5) !== '.json') {
        var p = u.pathname + '.json' + (u.search || '')
        return rf(p, init).then(function (r) {
          return r.text().then(function (txt) {
            // 未导出的端点会拿到 SPA fallback 的 HTML → JSON 解析必失败
            // → 返回 404 null,让前端走正常错误路径(而不是把字符串当数据)
            if (r.status >= 400) return new Response(txt, { status: r.status, statusText: r.statusText })
            try { JSON.parse(txt) } catch (e) {
              return new Response('null', { status: 404, headers: { 'Content-Type': 'application/json; charset=utf-8' } })
            }
            return new Response(txt, {
              status: 200,
              headers: { 'Content-Type': 'application/json; charset=utf-8' },
            })
          })
        })
      }
    } catch (e) {}
    return rf(input, init)
  }
})()`

/**
 * Viewer:public gallery as a pure static SPA.
 * - extends only packages/gallery (no console/admin)
 * - ssr:false + nitro static preset → nuxi build emits .output/public
 * - 数据:构建期导出的静态假 API(public/api 下的 JSON)+ 上面的 fetch shim
 */
export default defineNuxtConfig({
  extends: ['../../packages/gallery'],
  dir: { shared: '../../packages/gallery/shared' },
  compatibilityDate: '2025-07-15',
  ssr: false,
  devtools: { enabled: false },

  app: {
    head: {
      script: [{ key: 'cf-api-shim', innerHTML: apiShim }],
    },
  },

  modules: [
    'reka-ui/nuxt',
    '@nuxt/ui',
    '@nuxt/fonts',
    '@nuxt/icon',
    '@pinia/nuxt',
    'motion-v/nuxt',
    'nuxt-auth-utils',
    '@vueuse/nuxt',
    'dayjs-nuxt',
    '@nuxtjs/i18n',
    'nuxt-mapbox',
    'nuxt-maplibre',
    'nuxt-og-image',
    'nuxt-gtag',
  ],

  icon: {
    clientBundle: {
      // 静态扫描源码中的字面量图标名打包进客户端 bundle，避免运行时请求 api.iconify.design
      scan: true,
      // 动态拼名图标（composable .ts 内引用，扫描器无法静态发现），需显式列出
      icons: [
        'tabler:sort-ascending',
        'tabler:sort-ascending-letters',
        'tabler:sort-ascending-small-big',
        'tabler:sort-descending',
        'tabler:sort-descending-letters',
        'tabler:sort-descending-small-big',
      ],
    },
  },

  i18n: {
    langDir: join(galleryI18n, 'locales'),
    vueI18n: join(galleryI18n, 'i18n.config.ts'),
    experimental: {
      localeDetector: join(galleryI18n, 'localeDetector.ts'),
    },
  },

  runtimeConfig: {
    public: {
      capabilities: SELF_HOSTED_CAPABILITIES,
      VERSION: pkg.version,
      mapbox: { accessToken: '' },
      app: { title: 'ChronoFrame', slogan: '', author: '', avatarUrl: '' },
      map: {
        provider: 'maplibre' as 'mapbox' | 'maplibre',
        mapbox: { style: '' },
        maplibre: { token: '', style: '' },
      },
      analytics: { matomo: { enabled: false, url: '', siteId: '' } },
      oauth: { github: { enabled: false } },
    },
    mapbox: { accessToken: '' },
    nominatim: { baseUrl: 'https://nominatim.openstreetmap.org' },
  },

  nitro: {
    preset: 'static',
  },

  vite: {
    optimizeDeps: {
      include: [
        '@yeger/vue-masonry-wall',
        'dayjs',
        'dayjs/locale/en',
        'dayjs/locale/ja',
        'dayjs/locale/ru',
        'dayjs/locale/zh-cn',
        'dayjs/locale/zh-hk',
        'dayjs/locale/zh-tw',
        'dayjs/plugin/duration',
        'dayjs/plugin/isBetween',
        'dayjs/plugin/localizedFormat',
        'dayjs/plugin/relativeTime',
        'dayjs/plugin/timezone',
        'dayjs/plugin/updateLocale',
        'dayjs/plugin/utc',
        'driver.js',
        'es-toolkit',
        'file-type',
        'maplibre-gl',
        'motion-v',
        'reka-ui',
        'swiper/modules',
        'swiper/vue',
        'tailwind-merge',
        'tippy.js',
        'thumbhash',
        '@indoorequal/vue-maplibre-gl',
        'zod',
      ],
    },
  },

  fonts: { families: galleryFontFamilies },

  dayjs: {
    locales: ['en', 'ja', 'ru', 'zh-cn', 'zh-hk', 'zh-tw'],
    plugins: ['relativeTime', 'utc', 'timezone', 'duration'],
    defaultTimezone: 'Asia/Shanghai',
  },
})

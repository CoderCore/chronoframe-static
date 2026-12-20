<script lang="ts" setup>
import type { AttributionControlOptions, StyleSpecification } from 'maplibre-gl'
import { twMerge } from 'tailwind-merge'
import type {
  MapboxMap,
  MapInstance,
  MaplibreMap,
} from '@chronoframe/gallery/shared/types/map'
import { useMapSetupNotice } from '#gallery/composables/useMapSetupNotice'
import { isMapServiceConfigured } from '@chronoframe/gallery/shared/utils/map-service'

import {
  DEFAULT_MAPBOX_STYLE,
  mapLightPreset,
} from '@chronoframe/gallery/shared/utils/map-appearance'

import ChronoFrameLightStyle from '#gallery/assets/mapStyles/chronoframe_light.json'
import ChronoFrameDarkStyle from '#gallery/assets/mapStyles/chronoframe_dark.json'

const props = withDefaults(
  defineProps<{
    class?: string
    mapId?: string
    center?: [number, number]
    zoom?: number
    interactive?: boolean
    attributionControl?: false | AttributionControlOptions
    language?: string
    setupNotice?: boolean
    dateTaken?: string | null
    /** AMap 分支的图钉数据(经纬度+缩略图) */
    markers?: {
      id: string
      lng: number
      lat: number
      thumbUrl?: string
      title?: string
    }[]
    /** AMap 分支是否渲染默认 slot 作为覆盖层(MiniMap 指示点) */
    overlaySlot?: boolean
    /** 初次图钉同步时的取景边界(SW/NE 角点);缺省则 fit 全部图钉 */
    initialFitBounds?: [[number, number], [number, number]]
  }>(),
  {
    class: undefined,
    mapId: undefined,
    center: undefined,
    zoom: 2,
    interactive: true,
    attributionControl: false,
    language: undefined,
    setupNotice: false,
    dateTaken: undefined,
    markers: undefined,
    overlaySlot: false,
    initialFitBounds: undefined,
  },
)

const emit = defineEmits<{
  load: [map: MapInstance]
  zoom: []
  'pin-click': [id: string]
}>()

const colorMode = useColorMode()
const lightPreset = computed(() =>
  mapLightPreset(props.dateTaken, colorMode.value),
)
const mapboxInstance = shallowRef<MapboxMap | null>(null)
function syncMapboxAppearance() {
  const map = mapboxInstance.value
  if (!map || !map.isStyleLoaded()) return
  // Custom styles without the Standard basemap do not expose its lighting controls.
  if (
    mapStyle.value === DEFAULT_MAPBOX_STYLE ||
    map.getStyle().imports?.some((fragment) => fragment.id === 'basemap')
  ) {
    map.setConfigProperty('basemap', 'lightPreset', lightPreset.value)
  }
}
function detachMapboxAppearance() {
  mapboxInstance.value?.off('style.load', syncMapboxAppearance)
  mapboxInstance.value = null
}
function onMapboxLoad(map: MapboxMap) {
  detachMapboxAppearance()
  mapboxInstance.value = map
  map.on('style.load', syncMapboxAppearance)
  syncMapboxAppearance()
  emit('load', map)
}
watch(lightPreset, syncMapboxAppearance)

const mapConfig = computed(() => {
  const config = getSetting('map')
  return typeof config === 'object' && config ? config : {}
})

const provider = computed(() => mapConfig.value.provider || 'maplibre')
watch(provider, (value) => {
  if (value !== 'mapbox') detachMapboxAppearance()
})

// 未配置 MapTiler token/自定义样式时,回退到高德栅格瓦片:
// 零 key、国内网络快、自带省市区县地名标签(与静态版视觉一致)。
// 有 token 或自定义样式的实例仍走原 MapTiler 路径,行为不变。
const amapFallbackActive = computed(
  () =>
    provider.value !== 'mapbox' &&
    !String(mapConfig.value['maplibre.token'] ?? '').trim() &&
    !String(mapConfig.value['maplibre.style'] ?? '').trim(),
)
const isConfigured = computed(
  () =>
    isMapServiceConfigured(mapConfig.value as Record<string, unknown>) ||
    amapFallbackActive.value,
)
// 高德瓦片样式: auto=跟随站点主题, dark=强制夜间, light=强制白天
const amapStyle = computed(() =>
  String(mapConfig.value['amap.style'] ?? '').trim() || 'auto',
)
function amapRasterStyle(dark: boolean): StyleSpecification {
  const tileStyle = dark ? 8 : 7 // 8=夜间 7=白天
  return {
    version: 8,
    sources: {
      amap: {
        type: 'raster',
        tileSize: 256,
        maxzoom: 18,
        attribution: '© 高德地图',
        tiles: [1, 2, 3, 4].map(
          (n) =>
            `https://webrd0${n}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=${tileStyle}&x={x}&y={y}&z={z}`,
        ),
      },
    },
    layers: [
      {
        id: 'amap-background',
        type: 'background',
        paint: { 'background-color': dark ? '#0f0f14' : '#f5f5f5' },
      },
      {
        id: 'amap-tiles',
        type: 'raster',
        source: 'amap',
        paint: { 'raster-fade-duration': 200, 'raster-opacity': 1 },
      },
    ],
  }
}

// ---------------------------------------------------------------------------
// 高德 JS API 2.0 分支(矢量 dark 底图,与静态版同款观感)。
// settings 带 amap.key/amap.jscode 时启用;加载失败回退高德白天栅格。
// ---------------------------------------------------------------------------
let amapMap: any = null
let amapScriptPromise: Promise<void> | null = null
let amapMarkers: any[] = []
let amapCluster: any = null
// 运行时失败标记必须是响应式:脚本 onerror 只能捕获加载失败,
// key 受限/配额耗尽等失败发生在瓦片请求阶段,靠看门狗发现后
// 切换到占位分支(模板依赖此 ref 重渲染)
const amapApiFailed = ref(false)
let amapWatchdog: ReturnType<typeof setTimeout> | null = null
const clusterElCache = new Map<string, HTMLElement>()
let amapInitialFit = false
// 初次 fit 的图钉快照 + 用户接管标记:窗口 resize 后按新尺寸重新取景,
// 用户一旦手动拖动/缩放就不再接管
let amapLastPins: { lat: number; lng: number }[] = []
let amapUserMoved = false
// 程序化缩放时间戳:setBounds/flyTo 可能连续触发多次 zoomend,
// 用时间窗判定比布尔标记更稳,避免误标为用户操作
let amapLastProgrammaticZoomAt = 0
let amapResizeObserver: ResizeObserver | null = null
let amapResizeTimer: ReturnType<typeof setTimeout> | null = null
const amapReady = ref(false)
const amapRootRef = ref<HTMLDivElement | null>(null)
const amapApiActive = computed(
  () =>
    !amapApiFailed.value &&
    String(mapConfig.value['amap.key'] ?? '').trim().length > 0,
)
function loadAmapScript(): Promise<void> {
  if (amapScriptPromise) return amapScriptPromise
  amapScriptPromise = new Promise<void>((resolve, reject) => {
    const w = window as any
    if (w.AMap) return resolve()
    w._AMapSecurityConfig = {
      securityJsCode: String(mapConfig.value['amap.jscode'] ?? ''),
    }
    const s = document.createElement('script')
    s.src = `https://webapi.amap.com/maps?v=2.0&key=${mapConfig.value['amap.key']}`
    s.onload = () => resolve()
    s.onerror = () => reject(new Error('AMap 加载失败:检查 key/域名白名单'))
    document.head.appendChild(s)
  })
  return amapScriptPromise
}
const emitZoom = () => emit('zoom')
function clearAmapWatchdog() {
  if (amapWatchdog) {
    clearTimeout(amapWatchdog)
    amapWatchdog = null
  }
}
/**
 * 运行时降级:key 受限/配额耗尽等失败时脚本本身能正常加载(onerror 不触发),
 * 只有瓦片/数据请求被服务端拒绝 → 'complete' 永不触发 → 看门狗超时兜底。
 * 销毁黑屏容器并把模板切到 map-off 占位分支。
 */
function failAmapApi(reason: string) {
  clearAmapWatchdog()
  if (amapApiFailed.value) return
  console.warn(`[map] AMap JS API 不可用,降级为占位图标: ${reason}`)
  amapApiFailed.value = true
  try {
    amapMap?.destroy?.()
  } catch {}
  amapMap = null
  amapReady.value = false
}
async function initAmap() {
  try {
    await loadAmapScript()
  } catch (e) {
    failAmapApi(String(e))
    return
  }
  const AMap = (window as any).AMap
  if (!AMap) {
    failAmapApi('脚本加载成功但全局 AMap 不存在')
    return
  }
  amapMap = new AMap.Map(amapRootRef.value, {
    zoom: props.zoom,
    center: props.center || [104, 35],
    viewMode: '2D',
    mapStyle: 'amap://styles/dark',
    zooms: [2, 20],
    // 容器尺寸变化时自动适配画布并触发 resize 事件(默认 false 不监控)
    resizeEnable: props.interactive,
    // 尊重 interactive:MiniMap(interactive=false)禁用全部交互,
    // 否则拖动手势结束后会被外层 click 误判为"点开地图页"
    dragEnable: props.interactive,
    zoomEnable: props.interactive,
    doubleClickZoom: props.interactive,
    rightClickZoom: props.interactive,
    touchZoom: props.interactive,
    scrollWheel: props.interactive,
    keyboardEnable: false,
  })
  amapMap.on('zoomend', emitZoom)
  amapMap.on('moveend', emitZoom)
  // 用户接管判定:程序化缩放(flyTo/初次 fit)不计入,拖拽/滚轮/按钮计入
  amapMap.on('dragend', () => {
    amapUserMoved = true
  })
  amapMap.on('zoomend', () => {
    if (performance.now() - amapLastProgrammaticZoomAt < 400) return
    amapUserMoved = true
  })
  // 窗口尺寸变化后按新容器重新取景(默认视野随窗口等比缩放,
  // 避免大窗口下固定档位把整个世界全露出来);用户交互过则不接管。
  // AMap 自带 resize 事件 + 容器 ResizeObserver 双保险。
  amapMap.on('resize', amapQueueFitOnResize)
  if (amapRootRef.value && typeof ResizeObserver !== 'undefined') {
    amapResizeObserver?.disconnect()
    amapResizeObserver = new ResizeObserver(amapQueueFitOnResize)
    amapResizeObserver.observe(amapRootRef.value)
  }
  // load 事件推迟到 complete(首批瓦片渲染完成):保证拿到适配器时地图真的可用
  amapMap.on('complete', () => {
    if (!amapMap || amapApiFailed.value) return
    clearAmapWatchdog()
    amapReady.value = true
    emit('load', makeAmapAdapter())
    syncAmapMarkers()
  })
  amapWatchdog = setTimeout(
    () => failAmapApi('complete 4s 内未触发(key 受限/瓦片被拒/配额耗尽)'),
    4000,
  )
}
function makeAmapAdapter() {
  const m = () => amapMap
  // MiniMap 定位点标记:闭包持有,随地图实例生命周期一起销毁
  let dotMarker: any = null
  return {
    _provider: 'amap',
    getZoom: () => m()?.getZoom() ?? props.zoom,
    // MapLibre 风格 setCenter([lng, lat]):MiniMap 依赖
    setCenter: (c: [number, number]) => {
      if (!m() || !Array.isArray(c)) return
      m().setCenter(new (window as any).AMap.LngLat(c[0], c[1]))
    },
    fitBounds: (
      bounds: [number, number][],
      _opts?: { padding?: number; duration?: number },
    ) => {
      const b = new (window as any).AMap.Bounds(bounds[0], bounds[1])
      m()?.setBounds(b)
      emitZoom()
    },
    flyTo: (opts: { center?: [number, number]; zoom?: number; duration?: number }) => {
      if (!m()) return
      if (opts?.center) m().setCenter(new (window as any).AMap.LngLat(opts.center[0], opts.center[1]))
      if (typeof opts?.zoom === 'number') {
        amapLastProgrammaticZoomAt = performance.now()
        m().setZoom(opts.zoom, false, 0)
      }
      emitZoom()
    },
    // 回到初始取景(照片分布贴边贴合-0.35级,与初次加载/resize 同一套
    // 确定性算法);同时清除用户接管标记,后续窗口 resize 重新接管
    resetFit: () => {
      amapUserMoved = false
      amapApplyFit()
    },
    // MiniMap 定位点:绑定经纬度的真实 Marker,拖动/缩放时跟随地图移动。
    // content 由调用方提供(自绘 ping 点);重复调用仅更新位置
    setLocationMarker: (lngLat: [number, number], content?: HTMLElement) => {
      if (!m()) return
      const AMap2 = (window as any).AMap
      const position = new AMap2.LngLat(lngLat[0], lngLat[1])
      if (!dotMarker) {
        dotMarker = new AMap2.Marker({
          position,
          anchor: 'center',
          zIndex: 200,
          ...(content ? { content } : {}),
        })
        dotMarker.setMap(m())
      } else {
        dotMarker.setPosition(position)
      }
    },
    zoomIn: () => {
      // 0.5 级平滑步进:整数步进在初次 fit 的偏低起始档位上一击触底
      amapUserMoved = true
      const z = m()?.getZoom()
      if (typeof z === 'number') m()?.setZoom(z + 0.5, false, 0)
      emitZoom()
    },
    zoomOut: () => {
      amapUserMoved = true
      const z = m()?.getZoom()
      if (typeof z === 'number') m()?.setZoom(z - 0.5, false, 0)
      emitZoom()
    },
    on: (event: string, cb: () => void) => {
      if (event === 'zoom' || event === 'moveend' || event === 'zoomend') {
        m()?.on(event === 'zoom' ? 'zoomend' : event, cb)
      }
    },
    off: (event: string, cb: () => void) => {
      m()?.off(event === 'zoom' ? 'zoomend' : event, cb)
    },
    // MapLibre 实例同名的 remove():globe.vue 的 onBeforeRouteLeave 守卫会调它,
    // 缺失会在 AMap 模式下抛 TypeError 并中止路由导航(主页按钮"无效"的根因)
    remove: () => {
      clearAmapWatchdog()
      try {
        amapCluster?.setMap(null)
        m()?.destroy?.()
      } catch {}
      dotMarker = null
      amapCluster = null
      amapMarkers = []
      amapMap = null
    },
  }
}
// 取景 fit:优先用调用方给的边界(initialFitBounds);否则按全部图钉
// 确定性计算目标档位后 setCenter+setZoom 一步到位,整体回退 0.35 级留边缘
// 呼吸空间。不能用 setBounds+延迟 shrink:setBounds 是动画过渡,延迟读
// getZoom 会拿到动画中途值(初始加载从 2 级起步路程最长,大窗口下中途值
// 偏低到把整个世界装进视口)。初次载入与窗口 resize 共用。
function amapMercY(latDeg: number) {
  return Math.log(Math.tan(Math.PI / 4 + (latDeg * Math.PI / 180) / 2))
}
function amapApplyFit() {
  if (!amapMap) return
  const AMap = (window as any).AMap
  const preset = props.initialFitBounds
  if (preset) {
    amapLastProgrammaticZoomAt = performance.now()
    amapMap.setBounds(new AMap.Bounds(preset[0], preset[1]))
    return
  }
  if (!amapLastPins.length) return
  const size = amapMap.getSize()
  if (!size || !size.width || !size.height) return
  const pad = 0.01
  const lngs = amapLastPins.map((p) => p.lng)
  const lats = amapLastPins.map((p) => p.lat)
  const lngMin = Math.min(...lngs) - pad
  const lngMax = Math.max(...lngs) + pad
  const latMin = Math.min(...lats) - pad
  const latMax = Math.max(...lats) + pad
  // web mercator 纬度跨度(y=ln tan(45°+φ/2)),与瓦片世界高度 2π 同单位
  const yMin = amapMercY(Math.max(latMin, -85.05))
  const yMax = amapMercY(Math.min(latMax, 85.05))
  const lngSpan = Math.max(lngMax - lngMin, 1e-4)
  const latSpan = Math.max(yMax - yMin, 1e-4)
  // 与 setBounds 同款贴边贴合公式(小数级)
  const zLng = Math.log2((size.width * 360) / (256 * lngSpan))
  const zLat = Math.log2((size.height * 2 * Math.PI) / (256 * latSpan))
  const zoom = Math.min(zLng, zLat) - 0.35
  // 中心用 mercator 中点,与贴合公式同一坐标系(高纬跨度不偏移)
  const cy = ((2 * Math.atan(Math.exp((yMin + yMax) / 2)) - Math.PI / 2) * 180) / Math.PI
  const cx = (lngMin + lngMax) / 2
  amapLastProgrammaticZoomAt = performance.now()
  amapMap.setCenter(new AMap.LngLat(cx, cy))
  amapMap.setZoom(zoom, false, 0)
}
// resize 防抖取景:初 fit 完成且用户未接管时,窗口变化后按新尺寸重新 fit
function amapQueueFitOnResize() {
  if (!amapInitialFit || amapUserMoved || !amapLastPins.length) return
  if (amapResizeTimer) clearTimeout(amapResizeTimer)
  amapResizeTimer = setTimeout(amapApplyFit, 250)
}
function syncAmapMarkers() {
  if (!amapMap || !(window as any).AMap) return
  const AMap = (window as any).AMap
  const pins = props.markers ?? []
  // 销毁旧聚合实例(MarkerCluster 不是普通 overlay,用 setMap(null) 移除)
  if (amapCluster) {
    try {
      amapCluster.setMap(null)
    } catch {}
    amapCluster = null
  }
  amapMarkers = []
  if (!pins.length) {
    emitZoom()
    return
  }
  AMap.plugin('AMap.MarkerCluster', () => {
    if (!amapMap) return
    // 数据项附加字段会原样保留;用 lnglat 字符串反查原始 pin
    const pinByKey = new Map<string, typeof pins[number]>()
    const data = pins.map((pin) => {
      const key = `${pin.lng},${pin.lat}`
      pinByKey.set(key, pin)
      return {
        lnglat: [pin.lng, pin.lat] as [number, number],
        thumbUrl: pin.thumbUrl,
      }
    })
    amapCluster = new AMap.MarkerCluster(amapMap, data as any, {
      grid: 60,
      maxZoom: 17,
      // 单点:圆形缩略图(与旧版一致)
      renderMarker: (ctx: any) => {
        const pos = ctx.marker.getPosition()
        const pin = pinByKey.get(`${pos.getLng()},${pos.getLat()}`)
        if (!pin) return
        const el = document.createElement('div')
        el.style.cssText =
          'width:52px;height:52px;border-radius:50%;overflow:hidden;border:2px solid rgba(255,255,255,.85);box-shadow:0 2px 8px rgba(0,0,0,.5);cursor:pointer;background:#222'
        const img = new Image()
        img.src = pin.thumbUrl || ''
        img.alt = pin.title || ''
        img.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block'
        el.appendChild(img)
        el.addEventListener('click', () => emit('pin-click', pin.id))
        ctx.marker.setContent(el)
        ctx.marker.setOffset(new AMap.Pixel(-26, -26))
      },
      // 聚合点:取固定一张成员缩略图 + 数量角标,点击默认放大展开
      renderClusterMarker: (ctx: any) => {
        const size = 64
        const members: any[] = Array.isArray(ctx.clusterData) ? ctx.clusterData : []
        const n = ctx.count ?? members.length
        // 确定性选图:按 thumbUrl 字典序取最小(clusterData 是不稳定的成员子集,
        // 必须用与顺序无关的键,保证每次重渲染选到同一张,避免滚动闪烁)
        const pick = members.length
          ? members.reduce((a, b) => (String(b?.thumbUrl) < String(a?.thumbUrl) ? b : a))
          : null
        const thumb: string | undefined = pick?.thumbUrl
        // DOM 模板缓存:同一 thumbUrl 复用 clone,img 不重建 → 重渲染无闪烁
        let proto = clusterElCache.get(thumb || '')
        if (!proto) {
          proto = document.createElement('div')
          proto.style.cssText = `width:${size}px;height:${size}px;position:relative;filter:drop-shadow(0 2px 6px rgba(0,0,0,.5))`
          const avatar = document.createElement('div')
          avatar.style.cssText =
            'position:absolute;inset:0;border-radius:50%;overflow:hidden;border:2px solid rgba(255,255,255,.85);background:#222'
          if (thumb) {
            const img = new Image()
            img.src = thumb
            img.alt = ''
            img.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block'
            avatar.appendChild(img)
          } else {
            avatar.style.color = '#fff'
            avatar.style.font = '600 14px/62px system-ui,sans-serif'
            avatar.style.textAlign = 'center'
            avatar.textContent = '•'
          }
          proto.appendChild(avatar)
          clusterElCache.set(thumb || '', proto)
        }
        const el = proto.cloneNode(true) as HTMLElement
        const badge = document.createElement('div')
        badge.style.cssText =
          'position:absolute;top:-3px;right:-3px;min-width:20px;height:20px;padding:0 5px;border-radius:10px;background:rgba(20,20,22,.92);border:1px solid rgba(255,255,255,.7);color:#fff;font:600 11px/18px system-ui,sans-serif;text-align:center;box-shadow:0 1px 4px rgba(0,0,0,.4)'
        badge.textContent = String(n)
        el.appendChild(badge)
        ctx.marker.setContent(el)
        ctx.marker.setOffset(new AMap.Pixel(-size / 2, -size / 2))
      },
    })
    // 初次载入:手动 fit 取景(MarkerCluster 非 overlay,setFitView 不适用)。
    amapLastPins = pins
    if (!amapInitialFit) {
      amapInitialFit = true
      // 用户已手动拖/缩过则不接管(播放期 markers 频繁变化时不拽回视野)
      if (!amapUserMoved) amapApplyFit()
    }
    emitZoom()
  })
}
watch(
  [amapApiActive, () => mapConfig.value['amap.key']],
  ([active]) => {
    if (active && amapReady.value === false) initAmap()
  },
  { immediate: true },
)
watch(
  () => props.markers,
  () => {
    if (amapReady.value) {
      amapInitialFit = false
      syncAmapMarkers()
    }
  },
  { deep: true },
)
onBeforeUnmount(() => {
  clearAmapWatchdog()
  amapResizeObserver?.disconnect()
  amapResizeObserver = null
  if (amapResizeTimer) clearTimeout(amapResizeTimer)
  try {
    amapCluster?.setMap(null)
    amapMap?.destroy?.()
  } catch {}
  amapCluster = null
  amapMarkers = []
  amapMap = null
  amapReady.value = false
})

const { show: showMapSetupNotice, hide: hideMapSetupNotice } =
  useMapSetupNotice()

const syncMapSetupNotice = () => {
  if (!props.setupNotice) return
  if (isConfigured.value) {
    hideMapSetupNotice()
    return
  }
  showMapSetupNotice()
}

onMounted(syncMapSetupNotice)
watch([isConfigured, () => props.setupNotice], () => {
  if (import.meta.client) syncMapSetupNotice()
})
onBeforeUnmount(() => {
  detachMapboxAppearance()
  if (!props.setupNotice) return
  hideMapSetupNotice()
})

const mapStyle = computed(() => {
  if (provider.value === 'mapbox') {
    return mapConfig.value['mapbox.style'] || DEFAULT_MAPBOX_STYLE
  } else {
    if (amapFallbackActive.value) {
      const forceDark =
        amapStyle.value === 'dark' ||
        (amapStyle.value === 'auto' && colorMode.value === 'dark')
      return amapRasterStyle(forceDark)
    }
    const styleConfig =
      colorMode.value === 'dark' ? ChronoFrameDarkStyle : ChronoFrameLightStyle
    return (
      mapConfig.value['maplibre.style'] ||
      ({
        ...styleConfig,
        sources: {
          openmaptiles: {
            ...styleConfig.sources?.openmaptiles,
            url: `https://api.maptiler.com/tiles/v3-openmaptiles/tiles.json?key=${mapConfig.value['maplibre.token']}`,
          },
        },
        glyphs: `https://api.maptiler.com/fonts/{fontstack}/{range}.pbf?key=${mapConfig.value['maplibre.token']}`,
      } as StyleSpecification)
    )
  }
})
</script>

<template>
  <div :class="twMerge('w-full h-full', $props.class)">
    <div
      v-if="!isConfigured"
      class="flex h-full w-full items-center justify-center bg-neutral-100 dark:bg-neutral-900"
    >
      <UIcon
        name="tabler:map-off"
        class="size-10 text-neutral-400"
      />
    </div>
    <!-- 高德 JS API 2.0 矢量底图容器(深色 amap://styles/dark)。
         relative z-0:把 AMap 内部图层(z-index 110+)关进自己的叠放上下文,
         否则会盖住页面上层的 UI 按钮(返回主页等)拦截点击 -->
    <div
      v-else-if="amapApiActive"
      style="position: relative; width: 100%; height: 100%"
    >
      <div
        ref="amapRootRef"
        style="position: absolute; inset: 0; z-index: 0; background: #111"
      />
      <!-- 覆盖层 slot(MiniMap 中心指示点等);默认 pointer-events 穿透,
           交互元素自行开启 -->
      <slot
        v-if="overlaySlot"
      />
    </div>
    <ClientOnly v-else-if="!amapApiFailed">
      <!-- Lazy 前缀 = 动态加载:maplibre/mapbox 引擎只在真正走到该分支时才下载,
           AMap 分支(静态站默认)完全不背这两个库的体积 -->
      <LazyMglMap
        v-if="provider === 'maplibre'"
        class="w-full h-full"
        :key="`${provider}:${amapStyle}:${colorMode}`"
        :map-key="mapId"
        :map-style="mapStyle as StyleSpecification"
        :center
        :zoom
        :interactive
        :attribution-control
        @map:load="emit('load', $event.map as MaplibreMap)"
        @map:zoom="emit('zoom')"
      >
        <slot />
      </LazyMglMap>
      <LazyMapboxMap
        v-else
        class="w-full h-full"
        :map-id="mapId || 'cframe-mapbox-map'"
        :options="{
          accessToken: mapConfig['mapbox.token'],
          style: mapStyle,
          center: center,
          zoom: zoom,
          interactive: interactive,
          attributionControl: attributionControl,
          language: language,
          config:
            mapStyle === DEFAULT_MAPBOX_STYLE
              ? {
                  basemap: {
                    lightPreset: lightPreset,
                    colorThemes: 'faded',
                  },
                }
              : undefined,
        }"
        @load="onMapboxLoad($event as MapboxMap)"
        @zoom="emit('zoom')"
      >
        <slot />
      </LazyMapboxMap>
    </ClientOnly>
    <!-- AMap 已配置但运行时失败(key 受限/配额/服务故障)→ 占位图标 -->
    <div
      v-else
      class="flex h-full w-full items-center justify-center bg-neutral-100 dark:bg-neutral-900"
    >
      <UIcon
        name="tabler:map-off"
        class="size-10 text-neutral-400"
      />
    </div>
  </div>
</template>

<style scoped></style>

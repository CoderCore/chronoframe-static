<script lang="ts" setup>
import type { MapInstance } from '@chronoframe/gallery/shared/types/map'

const props = defineProps<{
  photo: Photo
  latitude: number
  longitude: number
}>()

const MAPID = 'minimap-info-panel'

const loaded = ref(false)
const mapInstance = shallowRef<MapInstance | null>(null)
let readyTimer: ReturnType<typeof setTimeout> | null = null

// 定位点:绑定经纬度的真实地图标记(跟随拖动/缩放移动),
// 而非钉死在容器中心的 HTML 覆盖层
let maplibreDot: any = null
let mapboxDot: any = null
const buildDotEl = () => {
  const el = document.createElement('div')
  el.style.cssText = 'position:relative;width:8px;height:8px'
  el.innerHTML =
    '<div style="position:absolute;top:50%;left:50%;width:12px;height:12px;margin:-6px 0 0 -6px;border-radius:9999px;background:color-mix(in oklab, var(--ui-primary, #7c9cff) 70%, transparent);animation:minimap-dot-ping 2s cubic-bezier(0.4,0,0.6,1) infinite"></div>' +
    '<div style="position:relative;width:8px;height:8px;border-radius:9999px;background:var(--ui-primary, #7c9cff);box-shadow:0 0 0 2px rgba(255,255,255,.8)"></div>'
  return el
}
const setDot = (lngLat: [number, number]) => {
  const m = mapInstance.value as any
  if (!m) return
  if (m._provider === 'amap') {
    m.setLocationMarker(lngLat, buildDotEl())
    return
  }
  const mapConfig = getSetting('map')
  const provider = typeof mapConfig === 'object' && mapConfig ? mapConfig.provider || 'maplibre' : 'maplibre'
  const lib = provider === 'mapbox' ? import('mapbox-gl') : import('maplibre-gl')
  lib.then((mod: any) => {
    const MarkerCls = mod.Marker ?? mod.default?.Marker
    const existing = provider === 'mapbox' ? mapboxDot : maplibreDot
    if (!existing) {
      const marker = new MarkerCls({ element: buildDotEl() }).setLngLat(lngLat).addTo(m)
      if (provider === 'mapbox') mapboxDot = marker
      else maplibreDot = marker
    } else {
      existing.setLngLat(lngLat)
    }
  })
}

const onMapLoad = (map: MapInstance) => {
  mapInstance.value = map
  map.setCenter([props.longitude, props.latitude])
  setDot([props.longitude, props.latitude])
  if (readyTimer) clearTimeout(readyTimer)
  readyTimer = setTimeout(() => {
    loaded.value = true
    readyTimer = null
  }, 100)
}

const moveMapTo = (newLat: number, newLng: number) => {
  if (!mapInstance.value) return
  // 标记先行更新:定位点即时出现在新位置,地图随后飞过去
  setDot([newLng, newLat])
  if (!loaded.value) {
    mapInstance.value.setCenter([newLng, newLat])
    return
  }
  mapInstance.value.flyTo({
    duration: 1000,
    center: [newLng, newLat],
    zoom: 4,
    essential: true,
  })
}

watch([() => props.latitude, () => props.longitude], ([newLat, newLng]) => {
  moveMapTo(newLat, newLng)
})

onUnmounted(() => {
  if (readyTimer) clearTimeout(readyTimer)
})
</script>

<template>
  <div
    class="relative w-full h-44 overflow-hidden rounded-lg border border-white/10 dark:border-white/10"
  >
    <MapProvider
      class="w-full h-full relative overflow-hidden"
      :map-id="MAPID"
      :zoom="4"
      :center="[longitude, latitude]"
      :date-taken="photo.dateTaken"
      :interactive="true"
      :language="$i18n.locale"
      overlay-slot
      @load="onMapLoad"
    >
      <div
        v-if="!loaded"
        class="absolute inset-0 bg-default/80 flex items-center justify-center backdrop-blur-sm"
      >
        <p class="text-xs font-medium text-white/60">
          {{ $t('minimap.loading') }}
        </p>
      </div>
    </MapProvider>
  </div>
</template>

<style>
.mapboxgl-ctrl-logo {
  display: none !important;
}

.mapboxgl-ctrl-attrib {
  display: none !important;
}

@keyframes minimap-dot-ping {
  75%,
  100% {
    transform: scale(2);
    opacity: 0;
  }
}
</style>

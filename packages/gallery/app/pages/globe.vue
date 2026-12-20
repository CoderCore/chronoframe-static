<script lang="ts" setup>
import { resolvePhotoCoordinates } from '@chronoframe/gallery/shared/utils/location'
import { motion } from 'motion-v'
import { clusterMarkers, photosToMarkers } from '#gallery/utils/clustering'

useHead({
  title: () => $t('title.globe'),
})

const route = useRoute()
const router = useRouter()
const dayjs = useDayjs()

const { photos } = usePhotos()

const photosWithLocation = computed(() => {
  return photos.value.flatMap((photo) => {
    const coordinates = resolvePhotoCoordinates(photo)
    return coordinates ? [{ ...photo, ...coordinates }] : []
  })
})

const timelineProgress = ref(100)
const isTimelineEnabled = ref(false)
const isTimelinePlaying = ref(false)
const isTimelineDragging = ref(false)
const timelineTrackRef = ref<HTMLElement | null>(null)
const timelinePlayDurationMs = 12000
let timelineAnimationFrame: number | null = null
let timelineLastTick = 0

// 播放期聚类节流:进度条仍逐帧更新(样式/标签平滑),但照片过滤与聚类
// 按固定步长提交,避免每帧全量重算 markers(播放期的主要瓶颈)
const TIMELINE_CLUSTER_STEP_MS = 200
const timelineClusterProgress = ref(100)
let timelineLastClusterCommit = 0
const commitTimelineCluster = () => {
  timelineClusterProgress.value = timelineProgress.value
  timelineLastClusterCommit = performance.now()
}

const datedPhotosWithLocation = computed(() => {
  return photosWithLocation.value
    .map((photo) => {
      const timestamp = photo.dateTaken
        ? new Date(photo.dateTaken).getTime()
        : Number.NaN
      return {
        photo,
        timestamp,
      }
    })
    .filter((entry) => Number.isFinite(entry.timestamp))
    .sort((a, b) => a.timestamp - b.timestamp)
})

const hasTimelineData = computed(() => datedPhotosWithLocation.value.length > 1)

const timelineRange = computed(() => {
  if (!hasTimelineData.value) {
    return null
  }

  const first = datedPhotosWithLocation.value[0]!
  const last =
    datedPhotosWithLocation.value[datedPhotosWithLocation.value.length - 1]!
  return {
    min: first.timestamp,
    max: last.timestamp,
  }
})

const timelineCutoffTimestamp = computed(() => {
  if (!timelineRange.value) {
    return null
  }

  const ratio = timelineClusterProgress.value / 100
  return Math.round(
    timelineRange.value.min +
      (timelineRange.value.max - timelineRange.value.min) * ratio,
  )
})

const filteredPhotosWithLocation = computed(() => {
  if (!isTimelineEnabled.value) {
    return photosWithLocation.value
  }

  if (!timelineCutoffTimestamp.value) {
    return photosWithLocation.value
  }

  return photosWithLocation.value.filter((photo) => {
    if (!photo.dateTaken) {
      return true
    }
    const timestamp = new Date(photo.dateTaken).getTime()
    if (!Number.isFinite(timestamp)) {
      return true
    }
    return timestamp <= timelineCutoffTimestamp.value!
  })
})

const timelineStartLabel = computed(() => {
  if (!timelineRange.value) {
    return '--'
  }
  return dayjs(timelineRange.value.min).format('YYYY-MM-DD')
})

const timelineEndLabel = computed(() => {
  if (!timelineRange.value) {
    return '--'
  }
  return dayjs(timelineRange.value.max).format('YYYY-MM-DD')
})

const timelineCurrentLabel = computed(() => {
  if (!timelineCutoffTimestamp.value) {
    return '--'
  }
  return dayjs(timelineCutoffTimestamp.value).format('YYYY-MM-DD')
})

const timelineProgressStyle = computed(() => `${timelineProgress.value}%`)

const clampProgress = (value: number) => {
  return Math.min(100, Math.max(0, value))
}

const updateTimelineProgressByClientX = (clientX: number) => {
  if (!timelineTrackRef.value) {
    return
  }

  const rect = timelineTrackRef.value.getBoundingClientRect()
  if (rect.width <= 0) {
    return
  }

  const ratio = (clientX - rect.left) / rect.width
  timelineProgress.value = clampProgress(ratio * 100)
  // 拖拽是直接操作,聚类立即跟随(保持拖拽手感)
  commitTimelineCluster()
}

const stopTimelineDragging = () => {
  isTimelineDragging.value = false
  window.removeEventListener('pointermove', onTimelinePointerMove)
  window.removeEventListener('pointerup', onTimelinePointerUp)
}

const onTimelinePointerMove = (event: PointerEvent) => {
  if (!isTimelineDragging.value) {
    return
  }
  updateTimelineProgressByClientX(event.clientX)
}

const onTimelinePointerUp = () => {
  stopTimelineDragging()
}

const onTimelinePointerDown = (event: PointerEvent) => {
  if (!isTimelineEnabled.value || !hasTimelineData.value) {
    return
  }

  stopTimelinePlayback()
  isTimelineDragging.value = true
  updateTimelineProgressByClientX(event.clientX)
  window.addEventListener('pointermove', onTimelinePointerMove)
  window.addEventListener('pointerup', onTimelinePointerUp)
}

const stopTimelinePlayback = () => {
  isTimelinePlaying.value = false
  if (timelineAnimationFrame !== null) {
    cancelAnimationFrame(timelineAnimationFrame)
    timelineAnimationFrame = null
  }
  // 收尾提交,保证停止时过滤状态与进度条一致
  commitTimelineCluster()
}

const tickTimelinePlayback = (now: number) => {
  if (!isTimelinePlaying.value) {
    return
  }

  const delta = now - timelineLastTick
  timelineLastTick = now

  const progressDelta = (delta / timelinePlayDurationMs) * 100
  const nextProgress = clampProgress(timelineProgress.value + progressDelta)
  timelineProgress.value = nextProgress

  if (now - timelineLastClusterCommit >= TIMELINE_CLUSTER_STEP_MS) {
    commitTimelineCluster()
  }

  if (nextProgress >= 100) {
    stopTimelinePlayback()
    return
  }

  timelineAnimationFrame = requestAnimationFrame(tickTimelinePlayback)
}

const startTimelinePlayback = () => {
  if (!hasTimelineData.value) {
    return
  }

  if (timelineProgress.value >= 100) {
    timelineProgress.value = 0
  }

  isTimelinePlaying.value = true
  timelineLastTick = performance.now()
  timelineLastClusterCommit = 0
  timelineAnimationFrame = requestAnimationFrame(tickTimelinePlayback)
}

const toggleTimelinePlayback = () => {
  if (!isTimelineEnabled.value) {
    return
  }

  if (isTimelinePlaying.value) {
    stopTimelinePlayback()
    return
  }
  startTimelinePlayback()
}

const toggleTimelineEnabled = () => {
  if (isTimelineEnabled.value) {
    stopTimelineDragging()
    stopTimelinePlayback()
    isTimelineEnabled.value = false
    return
  }

  isTimelineEnabled.value = true
}

const currentClusterPointId = ref<string | null>(null)
const mapInstance = ref<any>(null)
const currentZoom = ref<number>(4)

// Convert photos to markers and apply clustering
const clusteredMarkers = computed(() => {
  const markers = photosToMarkers(filteredPhotosWithLocation.value)
  return clusterMarkers(markers, currentZoom.value)
})

// Separate clusters and single markers
const clusterGroups = computed(() => {
  return clusteredMarkers.value.filter(
    (point) => point.properties.cluster === true,
  )
})

const singleMarkers = computed(() => {
  return clusteredMarkers.value.filter(
    (point) => point.properties.cluster !== true,
  )
})

watch(currentClusterPointId, (newId) => {
  if (newId) {
    router.replace({ query: { ...route.query, photoId: newId } })
  } else {
    const { photoId, ...rest } = route.query
    router.replace({ query: { ...rest } })
  }
})

watch(filteredPhotosWithLocation, (currentPhotos) => {
  if (!currentClusterPointId.value) {
    return
  }

  const exists = currentPhotos.some(
    (photo) => photo.id === currentClusterPointId.value,
  )
  if (!exists) {
    currentClusterPointId.value = null
  }
})

const mapViewState = computed(() => {
  if (photosWithLocation.value.length === 0) {
    return {
      longitude: -122.4,
      latitude: 37.8,
      zoom: 2,
    }
  }

  const latitudes = photosWithLocation.value.map((photo) => photo.latitude!)
  const longitudes = photosWithLocation.value.map((photo) => photo.longitude!)

  const minLat = Math.min(...latitudes)
  const maxLat = Math.max(...latitudes)
  const minLng = Math.min(...longitudes)
  const maxLng = Math.max(...longitudes)

  const centerLat = (minLat + maxLat) / 2
  const centerLng = (minLng + maxLng) / 2

  const latDiff = maxLat - minLat
  const lngDiff = maxLng - minLng
  const maxDiff = Math.max(latDiff, lngDiff)

  let zoom = 8
  if (maxDiff < 0.005) zoom = 16
  else if (maxDiff < 0.02) zoom = 14
  else if (maxDiff < 0.05) zoom = 12
  else if (maxDiff < 0.2) zoom = 10
  else if (maxDiff < 1) zoom = 8
  else if (maxDiff < 5) zoom = 6
  else if (maxDiff < 20) zoom = 5
  else if (maxDiff < 50) zoom = 4
  else zoom = 2

  return {
    longitude: centerLng,
    latitude: centerLat,
    zoom,
  }
})

const onMarkerPinClick = (clusterPoint: any) => {
  // If it's a cluster, zoom to the cluster area
  if (clusterPoint.properties.cluster === true) {
    const clusteredPhotos = clusterPoint.properties.clusteredPhotos || []
    if (clusteredPhotos.length > 0 && mapInstance.value) {
      // Calculate bounds for all photos in the cluster
      const lats = clusteredPhotos.map((p: any) => p.latitude)
      const lngs = clusteredPhotos.map((p: any) => p.longitude)

      const minLat = Math.min(...lats)
      const maxLat = Math.max(...lats)
      const minLng = Math.min(...lngs)
      const maxLng = Math.max(...lngs)

      // Add some padding
      const padding = 0.001

      mapInstance.value.fitBounds(
        [
          [minLng - padding, minLat - padding],
          [maxLng + padding, maxLat + padding],
        ],
        {
          padding: 50,
          duration: 1000,
        },
      )
    }
    return
  }

  // Handle single photo selection
  if (clusterPoint.properties.marker?.id === currentClusterPointId.value) {
    currentClusterPointId.value = null
    return
  }
  currentClusterPointId.value = clusterPoint.properties.marker?.id || null
}

const onMarkerPinClose = () => {
  currentClusterPointId.value = null
}

// 高德 JS API 分支的图钉数据(经纬度+缩略图);点击=飞行到该照片
const amapMarkers = computed(() =>
  (filteredPhotosWithLocation.value ?? [])
    .filter((p) => p.latitude != null && p.longitude != null)
    .map((p) => ({
      id: p.id,
      lng: p.longitude as number,
      lat: p.latitude as number,
      thumbUrl: p.thumbnailUrl,
      title: p.title,
    })),
)
const onAmapPinClick = (id: string) => {
  const photo = photosWithLocation.value.find((p) => p.id === id)
  if (!photo || photo.latitude == null || photo.longitude == null) return
  mapInstance.value?.flyTo({
    center: [photo.longitude, photo.latitude],
    // 12 级:高德境外街道级(17)瓦片覆盖不足,与详情跳转同级
    zoom: 12,
    essential: true,
    duration: 1000,
  })
  currentClusterPointId.value = photo.id
}

const onMapLoaded = (map: any) => {
  mapInstance.value = map

  const { photoId } = route.query
  if (photoId && typeof photoId === 'string') {
    const photo = photosWithLocation.value.find((photo) => photo.id === photoId)
    if (photo && photo.latitude != null && photo.longitude != null) {
      setTimeout(() => {
        map.flyTo({
          center: [photo.longitude, photo.latitude],
          // 12 级:高德境外街道级(17)瓦片覆盖不足,降到城市级保证可用
          zoom: 12,
          essential: true,
          duration: 2000,
        })
        setTimeout(() => {
          nextTick(() => {
            currentClusterPointId.value = photoId
          })
        }, 2000)
      }, 600)
    }
  }

  currentZoom.value = map.getZoom()
}

const onMapZoom = useThrottleFn(() => {
  if (!mapInstance.value) return
  currentZoom.value = mapInstance.value.getZoom()
}, 100)

// Map control functions
const zoomIn = () => {
  if (!mapInstance.value) return
  mapInstance.value.zoomIn({ duration: 300 })
}

const zoomOut = () => {
  if (!mapInstance.value) return
  mapInstance.value.zoomOut({ duration: 300 })
}



const resetMap = () => {
  if (!mapInstance.value) return
  // Clear current selection
  currentClusterPointId.value = null

  const map = mapInstance.value as any
  // AMap 分支:复用 Provider 的确定性初始取景(与初次加载/resize 同一套
  // 算法);旧版 flyTo(mapViewState) 的整数档启发式在照片经度跨度 >50° 时
  // 给出 2 级 = 世界最小档,与初始取景不一致
  if (typeof map.resetFit === 'function') {
    map.resetFit()
    return
  }
  // maplibre/mapbox 分支:按照片分布重新 fit(保持原版实例兼容)
  const located = photosWithLocation.value.filter(
    (p) => p.latitude != null && p.longitude != null,
  )
  if (!located.length) {
    map.flyTo({
      center: [mapViewState.value.longitude, mapViewState.value.latitude],
      zoom: mapViewState.value.zoom,
      essential: true,
      duration: 1000,
    })
    return
  }
  const lngs = located.map((p) => p.longitude as number)
  const lats = located.map((p) => p.latitude as number)
  map.fitBounds(
    [
      [Math.min(...lngs), Math.min(...lats)],
      [Math.max(...lngs), Math.max(...lats)],
    ],
    { padding: 60, maxZoom: 16, duration: 1000, essential: true },
  )
}

const generateRandomKey = () => {
  return Math.random().toString(36).substring(2, 15)
}

onBeforeRouteLeave(() => {
  stopTimelineDragging()
  stopTimelinePlayback()
  if (mapInstance.value) {
    mapInstance.value.remove()
    mapInstance.value = null
  }
})

onBeforeUnmount(() => {
  stopTimelineDragging()
  stopTimelinePlayback()
})
</script>

<template>
  <div class="w-full h-svh relative overflow-hidden">
    <GlassButton
      class="absolute top-4 left-4 z-10"
      icon="tabler:home"
      @click="$router.push('/')"
    />


    <div class="absolute top-4 right-4 z-10 flex flex-col items-end">

      <div class="mt-2 relative">
        <UTooltip
          :text="$t('globe.timeline.toggle')"
          :delay-duration="0"
        >
          <GlassButton
            icon="tabler:timeline-event"
            :active="isTimelineEnabled"
            @click="toggleTimelineEnabled"
          />
        </UTooltip>
      </div>
    </div>

    <div class="absolute bottom-4 left-4 z-10 flex flex-col">
      <!-- Zoom in -->
      <GlassButton
        class="rounded-b-none border-b-0"
        icon="tabler:plus"
        @click="zoomIn"
      />
      <!-- Zoom out -->
      <GlassButton
        class="rounded-none"
        icon="tabler:minus"
        @click="zoomOut"
      />
      <!-- Reset map -->
      <GlassButton
        class="rounded-t-none border-t-0"
        icon="tabler:scan-position"
        @click="resetMap"
      />
    </div>

    <div
      v-if="isTimelineEnabled"
      class="absolute bottom-4 left-1/2 -translate-x-1/2 z-10 w-[min(92vw,54rem)] max-sm:left-3 max-sm:right-3 max-sm:translate-x-0 max-sm:w-auto max-sm:pl-16"
    >
      <div
        class="rounded-xl border border-black/10 bg-white/30 text-neutral-700 shadow-sm shadow-black/5 dark:shadow-md backdrop-blur-md dark:border-white/10 dark:bg-neutral-700/30 dark:text-white/80 dark:shadow-black/20 px-3 py-2"
      >
        <div class="flex items-center gap-2">
          <UTooltip
            :text="$t('globe.timeline.playPause')"
            :delay-duration="0"
          >
            <GlassButton
              size="sm"
              :icon="
                isTimelinePlaying ? 'tabler:player-pause' : 'tabler:player-play'
              "
              :class="
                !hasTimelineData || !isTimelineEnabled
                  ? 'opacity-40 pointer-events-none'
                  : ''
              "
              @click="toggleTimelinePlayback"
            />
          </UTooltip>
          <div class="min-w-0 flex-1">
            <div class="flex items-center justify-between gap-2 text-[11px]">
              <span class="font-medium">{{ $t('globe.timeline.title') }}</span>
              <span class="text-neutral-600 dark:text-white/60">
                {{ filteredPhotosWithLocation.length }}/{{
                  photosWithLocation.length
                }}
              </span>
            </div>
            <div
              ref="timelineTrackRef"
              :class="[
                'mt-2 relative h-5 select-none touch-none',
                hasTimelineData
                  ? 'cursor-pointer'
                  : 'cursor-not-allowed opacity-60',
              ]"
              @pointerdown="onTimelinePointerDown"
            >
              <div
                class="absolute left-0 right-0 top-1/2 -translate-y-1/2 h-1 rounded-full bg-neutral-200/80 dark:bg-white/15"
              />
              <div
                class="absolute left-0 top-1/2 -translate-y-1/2 h-1 rounded-full bg-linear-to-r from-neutral-200/85 via-white/95 to-neutral-200/85 dark:from-white/35 dark:via-white/90 dark:to-white/35 shadow-[0_0_10px_rgba(255,255,255,0.35)]"
                :style="{ width: timelineProgressStyle }"
              />
              <div
                class="absolute top-1/2 -translate-y-1/2 h-3 w-1.5 rounded-sm border border-white/90 bg-white shadow-[0_0_0_1px_rgba(255,255,255,0.45),0_0_10px_rgba(255,255,255,0.55)] dark:border-white/70 dark:bg-white/95 dark:shadow-[0_0_0_1px_rgba(255,255,255,0.2),0_0_8px_rgba(255,255,255,0.45)]"
                :style="{ left: `calc(${timelineProgressStyle} - 0.1875rem)` }"
              />
            </div>
            <div
              class="mt-1 flex items-center justify-between gap-2 text-[10px] text-neutral-500 dark:text-white/55 font-mono"
            >
              <span>{{ timelineStartLabel }}</span>
              <span class="text-neutral-700 dark:text-white/80">{{
                timelineCurrentLabel
              }}</span>
              <span>{{ timelineEndLabel }}</span>
            </div>
          </div>
        </div>
      </div>
    </div>

    <motion.div
      :initial="{ opacity: 0, scale: 1.08 }"
      :animate="{ opacity: 1, scale: 1 }"
      :transition="{ duration: 0.6, delay: 0.1 }"
      class="w-full h-full"
    >
      <ClientOnly>
        <MapSetupNotice />
        <!-- mapbox://styles/hoshinosuzumi/cmev0eujf01dw01pje3g9cmlg -->
        <MapProvider
          setup-notice
          class="w-full h-full"
          :map-id="generateRandomKey()"
          :zoom="mapViewState.zoom"
          :center="[mapViewState.longitude, mapViewState.latitude]"
          :attribution-control="false"
          :language="$i18n.locale"
          :markers="amapMarkers"
          @load="onMapLoaded"
          @zoom="onMapZoom"
          @pin-click="onAmapPinClick"
        >
          <!-- Cluster pins -->
          <template v-if="!!mapInstance">
            <LazyMapClusterPin
              v-for="clusterPoint in clusterGroups"
              :key="`cluster-${clusterPoint.properties.marker?.id}`"
              :cluster-point="clusterPoint"
              :marker-id="generateRandomKey()"
              @click="onMarkerPinClick"
              @close="onMarkerPinClose"
            />
          </template>

          <!-- Single photo pins -->
          <template v-if="!!mapInstance">
            <LazyMapPhotoPin
              v-for="clusterPoint in singleMarkers"
              :key="`single-${clusterPoint.properties.marker?.id}`"
              :cluster-point="clusterPoint"
              :is-selected="
                clusterPoint.properties.marker?.id === currentClusterPointId
              "
              :marker-id="generateRandomKey()"
              @click="onMarkerPinClick"
              @close="onMarkerPinClose"
            />
          </template>
        </MapProvider>

        <template #fallback>
          <div class="w-full h-full flex items-center justify-center">
            <Icon
              name="tabler:map-pin-off"
              class="size-10 text-gray-500 animate-pulse"
            />
          </div>
        </template>
      </ClientOnly>
    </motion.div>
  </div>
</template>

<style>
.mapboxgl-ctrl-logo {
  display: none !important;
}

.mapboxgl-ctrl-attrib {
  display: none !important;
}
</style>

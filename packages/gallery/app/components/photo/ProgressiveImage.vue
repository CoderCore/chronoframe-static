<script setup lang="ts">
/**
 * ProgressiveImage —— 统一原生渲染版
 *
 * 所有照片(含 Ultra HDR)都走浏览器原生 <img> 解码路径:
 *   - gain map 由浏览器原生解码器应用(Ultra HDR 正确显示)
 *   - 缩放/平移用 CSS transform(GPU 合成,不破坏 gain map)
 * 已弃用 WebGLImageViewer 自渲染管线(它绕过原生解码,HDR 失效,且更重)。
 *
 * 渐进加载:ThumbImage(thumbhash + 600px)占位 → 全尺寸 <img> @load 后切换。
 */
import type { LoadingIndicatorRef } from './LoadingIndicator.vue'

interface Props {
  src: string
  thumbnailSrc?: string
  thumbhash?: string | null
  alt?: string
  width?: number
  height?: number
  className?: string
  enablePan?: boolean
  enableZoom?: boolean
  isCurrentImage?: boolean
  loadingIndicatorRef: LoadingIndicatorRef | null
  onProgress?: (progress: number) => void
  onError?: () => void
  onZoomChange?: (isZoomed: boolean, level?: number) => void
  onBlobSrcChange?: (blobSrc: string | null) => void
  onImageLoaded?: () => void
  isLivePhoto?: boolean
  livePhotoVideoUrl?: string
  /** 保留以兼容旧调用;统一原生渲染后不再据此分支 */
  isHDR?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  enablePan: true,
  enableZoom: true,
  isCurrentImage: true,
  thumbnailSrc: '',
  thumbhash: null,
  alt: 'Image',
  width: undefined,
  height: undefined,
  className: '',
  onProgress: undefined,
  onError: undefined,
  onZoomChange: undefined,
  onBlobSrcChange: undefined,
  onImageLoaded: undefined,
  isLivePhoto: false,
  livePhotoVideoUrl: '',
  isHDR: false,
})

// ---------- 加载状态 ----------
const fullLoaded = ref(false)
const hasError = ref(false)
const showThumbnail = computed(() => !!props.thumbnailSrc)

// 原生模式下没有 blob,直接把真实 URL 告知 Viewer(供切换过渡使用)
watch(
  () => props.src,
  (src) => props.onBlobSrcChange?.(src || null),
  { immediate: true },
)

const handleLoaded = () => {
  fullLoaded.value = true
  props.loadingIndicatorRef?.updateLoadingState({ isVisible: false, isError: false })
  props.onImageLoaded?.()
}
const handleError = () => {
  hasError.value = true
  props.onError?.()
  props.loadingIndicatorRef?.updateLoadingState({
    isVisible: true,
    isError: true,
    message: $t('photo.image.loadError'),
  })
}

// ---------- 缩放 / 平移(CSS transform) ----------
const scale = ref(1)
const pan = reactive({ x: 0, y: 0 })
const dragging = ref(false)
let dragStart = { x: 0, y: 0 }
let panOrigin = { x: 0, y: 0 }
const MIN_SCALE = 1
const MAX_SCALE = 8

// 通知 Viewer 缩放状态 → Viewer 会据此设置 swiper.allowTouchMove = !zoomed
watch(scale, (v) => props.onZoomChange?.(v > MIN_SCALE + 0.001, Math.round(v * 10) / 10))

const resetTransform = () => {
  scale.value = 1
  pan.x = 0
  pan.y = 0
}

const onWheel = (e: WheelEvent) => {
  if (!props.enableZoom) return
  e.preventDefault()
  const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15
  const next = Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale.value * factor))
  if (next === MIN_SCALE) {
    pan.x = 0
    pan.y = 0
  }
  scale.value = next
}

const onDblClick = () => {
  if (!props.enableZoom) return
  if (scale.value > MIN_SCALE) resetTransform()
  else scale.value = 2
}

const onPointerDown = (e: PointerEvent) => {
  // 仅放大时接管指针,未放大时让事件继续冒泡给 Swiper(正常翻页)
  if (scale.value <= MIN_SCALE) return
  e.stopPropagation()
  if (e.pointerType === 'mouse' && e.button !== 0) return
  dragging.value = true
  dragStart = { x: e.clientX, y: e.clientY }
  panOrigin = { x: pan.x, y: pan.y }
}
const onPointerMove = (e: PointerEvent) => {
  if (!dragging.value) return
  e.stopPropagation()
  pan.x = panOrigin.x + e.clientX - dragStart.x
  pan.y = panOrigin.y + e.clientY - dragStart.y
}
const onPointerUp = () => {
  dragging.value = false
}

// 切换照片时复位
watch(
  () => props.src,
  resetTransform,
)
watch(
  () => props.isCurrentImage,
  (cur) => {
    if (!cur) resetTransform()
  },
)

// 光标:只依赖离散状态(zoom / press),拖拽逐帧改 transform 时不会引起光标抖动
const cursorStyle = computed(() => {
  if (!props.isCurrentImage) return 'default'
  if (scale.value > MIN_SCALE) return dragging.value ? 'grabbing' : 'grab'
  return props.enableZoom ? 'zoom-in' : 'default'
})
const transformStyle = computed(
  () => `translate(${pan.x}px, ${pan.y}px) scale(${scale.value})`,
)
</script>

<template>
  <div
    class="relative w-full h-full flex items-center justify-center overflow-hidden"
    :style="{ cursor: cursorStyle }"
    @wheel.prevent="onWheel"
    @dblclick="onDblClick"
    @pointerdown="onPointerDown"
    @pointermove="onPointerMove"
    @pointerup="onPointerUp"
    @pointercancel="onPointerUp"
    @pointerleave="onPointerUp"
  >
    <!-- 渐进占位:thumbhash + 缩略图 -->
    <ThumbImage
      v-if="showThumbnail"
      :src="thumbnailSrc"
      :thumbhash="thumbhash"
      :alt="alt || $t('ui.photo.altFallback')"
      class="absolute inset-0 w-full h-full object-contain"
      thumbhash-class="opacity-50"
      image-contain
    />

    <!-- 全尺寸原生 <img>:浏览器原生解码(Ultra HDR 的 gain map 在此生效) -->
    <img
      v-if="isCurrentImage && !hasError"
      :src="src"
      :alt="alt || $t('ui.photo.altFallback')"
      class="relative max-w-full max-h-full object-contain select-none"
      draggable="false"
      :class="className"
      :style="{
        transform: transformStyle,
        // 解码完成前透明,缩略图垫底;完成后淡入盖住(避免 4K 硬切跳变)
        opacity: fullLoaded ? 1 : 0,
        transition: dragging
          ? 'none'
          : 'transform 0.2s ease, opacity 0.25s ease',
        // 常驻 GPU 合成层:4K 大图缩放动画避免逐帧重新光栅化
        willChange: 'transform',
      }"
      @load="handleLoaded"
      @error="handleError"
    />

    <!-- 错误状态 -->
    <div
      v-if="hasError"
      class="flex flex-col items-center justify-center text-white/70 gap-2"
    >
      <Icon
        name="tabler:photo-off"
        class="w-12 h-12"
      />
      <p class="text-sm">{{ $t('photo.image.loadError') }}</p>
    </div>
  </div>
</template>

<style scoped></style>

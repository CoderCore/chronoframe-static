import type { Photo } from '@chronoframe/contracts/resources'
import type { Ref } from 'vue'

/** Compose viewer navigation without owning the entry photo query or authentication. */
export function useGalleryViewer(photos: Ref<Photo[]>) {
  const router = useRouter()
  const route = useRoute()
  const { switchToIndex, closeViewer, clearReturnRoute } = useViewerState()
  const {
    currentPhotoIndex,
    isViewerOpen,
    returnRoute,
    isDirectAccess,
    scopedPhotos,
  } = storeToRefs(useViewerState())

  // The photo collection the viewer actually navigates: the scoped list (e.g. an
  // album) when present, otherwise the global list.
  const viewerPhotos = computed(() => scopedPhotos.value ?? photos.value)

  const handleIndexChange = (newIndex: number) => {
    switchToIndex(newIndex)
    const photoId = viewerPhotos.value[newIndex]?.id
    if (!photoId) return
    // 画廊覆盖层会话(returnRoute='/')不同步 URL,避免路由切换引起照片墙重挂
    if (
      returnRoute.value?.startsWith('/albums/') &&
      route.path === returnRoute.value
    ) {
      router.replace({
        path: route.path,
        query: { ...route.query, photo: photoId },
      })
    } else if (returnRoute.value && returnRoute.value !== '/') {
      router.replace(`/${photoId}`)
    }
  }

  const handleClose = () => {
    closeViewer()

    // 如果是直接访问详情页面，关闭时返回首页
    if (isDirectAccess.value) {
      isDirectAccess.value = false
      router.replace('/')
    } else if (returnRoute.value && returnRoute.value !== '/') {
      // 如果有指定的返回路由，返回到该路由
      const destination = returnRoute.value
      clearReturnRoute()
      router.replace(destination)
    } else if (returnRoute.value === '/') {
      // 画廊覆盖层会话:关闭=仅收起覆盖层,不做任何导航(滚动位置天然保留)
      clearReturnRoute()
    } else {
      // 否则使用历史记录或默认返回首页
      if (window.history.length > 1) {
        router.back()
      } else {
        router.replace('/')
      }
    }
  }

  return {
    viewerPhotos,
    currentPhotoIndex,
    isViewerOpen,
    handleClose,
    handleIndexChange,
  }
}

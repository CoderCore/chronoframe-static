#!/usr/bin/env node
/**
 * 从运行中的 chronoframe 实例导出"假 API"静态 JSON 到 apps/viewer/public/api/
 * 用法: node apps/viewer/scripts/export-api.mjs [origin]   (默认 http://localhost:3000)
 * 输出目录结构: public/api/<endpoint>.json  —— 与 sw.js 的映射规则对应
 */
import { mkdir, readFile, writeFile, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'

const origin = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '')
const pubRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../public')

const endpoints = new Set(['/api/photos/visible', '/api/system/settings/all', '/api/albums'])

// 先取照片列表,为每张照片补 reactions 端点
const listRes = await fetch(`${origin}/api/photos/visible`)
if (!listRes.ok) {
  console.error(`无法访问 ${origin}/api/photos/visible (${listRes.status})——实例没在跑?`)
  process.exit(1)
}
const photos = await listRes.json()
for (const p of photos) {
  endpoints.add(`/api/photos/${encodeURIComponent(p.id)}/reactions`)
  endpoints.add(`/api/photos/${encodeURIComponent(p.id)}/albums`)
}

await rm(pubRoot, { recursive: true, force: true })

// 媒体快照:把 /image/__photo__/{id}/thumbnail|original|live 这些
// 动态路由的输出按同路径存成静态文件(浏览器按内容嗅探,img/video 无需 content-type)
const mediaCount = []
for (const p of photos) {
  for (const field of ['thumbnailUrl', 'originalUrl', 'livePhotoVideoUrl']) {
    const u = p[field]
    if (!u || typeof u !== 'string' || !u.startsWith('/')) continue
    const res = await fetch(`${origin}${u}`)
    if (!res.ok) {
      console.warn(`  ! 媒体 404: ${u} (${res.status})`)
      continue
    }
    const target = path.join(pubRoot, u)
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, Buffer.from(await res.arrayBuffer()))
    mediaCount.push(u)
  }
}

let ok = 0
for (const ep of [...endpoints].sort()) {
  const rel = ep.replace(/^\//, '') + '.json'
  const target = path.join(pubRoot, rel)
  await mkdir(path.dirname(target), { recursive: true })
  const res = await fetch(`${origin}${ep}`)
  const body = await res.text()
  if (!res.ok && res.status !== 404) {
    console.warn(`  ! ${ep} → HTTP ${res.status}`)
  }
  await writeFile(target, body)
  // 同时写一份无扩展名副本:无 SW 的首次访问直接命中真实静态文件
  await writeFile(target.replace(/\.json$/, ''), body)
  ok++
}
console.log(`已导出 ${ok} 个端点 + ${mediaCount.length} 个媒体文件 → ${pubRoot}`)

// 静态部署默认:地图走高德 JS API 2.0 矢量 dark(零 MapTiler 依赖)。
// amap.key/jscode 从静态版本地 config.json 读取(该文件在 .gitignore,不入仓库);
// 缺失时跳过注入,Provider 自动回退高德白天栅格瓦片。
let amapCreds = null
try {
  amapCreds = JSON.parse(
    await readFile('/Users/macbook/AI/chronoframe-static/config.json', 'utf8'),
  ).amap
} catch {}
for (const sp of [
  path.join(pubRoot, 'api/system/settings/all.json'),
  path.join(pubRoot, 'api/system/settings/all'),
]) {
  try {
    const sj = JSON.parse(await readFile(sp, 'utf8'))
    if (sj?.data?.map) {
      sj.data.map['amap.style'] = 'dark'
      if (amapCreds?.key && amapCreds?.jscode) {
        sj.data.map['amap.key'] = amapCreds.key
        sj.data.map['amap.jscode'] = amapCreds.jscode
      }
      await writeFile(sp, JSON.stringify(sj))
    }
  } catch {}
}
console.log(
  `已注入地图设置 amap.style=dark${amapCreds ? ' + amap.key/jscode' : '(无 amap 凭证→回退白天栅格)'}`,
)

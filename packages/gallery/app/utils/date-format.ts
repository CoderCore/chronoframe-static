import dayjs from 'dayjs'
import type { Dayjs } from 'dayjs'

/**
 * 显式日期格式。
 *
 * 本仓库集成的 dayjs 为精简构建(不含 locale 预定义格式模块),
 * 'll' / 'l' / 'L LT' 等预定义 token 会原样输出(如页面上的 "ll - ll")。
 * 这里按 dayjs.locale() 提供各语言显式格式,token 均为精简版支持的
 * Y/M/D/H/h/m/A。
 */
const LONG: Record<string, string> = {
  'zh-Hans': 'YYYY年M月D日',
  'zh-Hant-TW': 'YYYY年M月D日',
  'zh-Hant-HK': 'YYYY年M月D日',
  en: 'YYYY年M月D日',
  ja: 'YYYY年M月D日',
  ru: 'D MMMM YYYY',
}
const SHORT: Record<string, string> = {
  'zh-Hans': 'YYYY/M/D',
  'zh-Hant-TW': 'YYYY/M/D',
  'zh-Hant-HK': 'YYYY/M/D',
  en: 'YYYY/M/D',
  ja: 'YYYY/M/D',
  ru: 'D.MM.YYYY',
}
const TIME: Record<string, string> = {
  'zh-Hans': 'HH:mm',
  'zh-Hant-TW': 'HH:mm',
  'zh-Hant-HK': 'HH:mm',
  en: 'HH:mm',
  ja: 'HH:mm',
  ru: 'HH:mm',
}
const pick = (table: Record<string, string>) =>
  table[dayjs.locale()] || table.en

// EXIF 冒号日期格式(如 "2025:10:21 09:44:47.566+08:00")无法被
// Date/dayjs 解析(输出 Invalid Date),统一转为 ISO 连字符格式。
// 同时剥掉时区偏移:详情页显示的是相机写入的"当地墙上时间",
// 不随浏览器时区换算(否则浏览器时区 ≠ 拍摄地时区时时间会偏)。
// 绝对时间(UTC 的 dateTaken)不在此列,不受影响。
const normalizeDate = (d: string | Date | Dayjs) => {
  if (typeof d === 'string' && /^\d{4}:\d{2}:\d{2}/.test(d)) {
    return d
      .replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3')
      .replace(/\s*(?:[zZ]|[+-]\d{2}:?\d{2})$/, '')
  }
  if (
    typeof d === 'string' &&
    /^\d{4}-\d{2}-\d{2}T/.test(d) &&
    /[+-]\d{2}:?\d{2}$/.test(d)
  ) {
    return d.replace(/[+-]\d{2}:?\d{2}$/, '')
  }
  return d
}

export function fmtLong(date: string | Date | Dayjs): string {
  return dayjs(normalizeDate(date)).format(pick(LONG))
}

export function fmtShort(date: string | Date | Dayjs): string {
  return dayjs(normalizeDate(date)).format(pick(SHORT))
}

export function fmtDateTime(date: string | Date | Dayjs): string {
  return dayjs(normalizeDate(date)).format(`${pick(LONG)} ${pick(TIME)}`)
}

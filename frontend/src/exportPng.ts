export interface ExportReport {
  title: string
  date: string
  timestamp: string
  total: number
  itemCount: number
  partial?: boolean
  members: {
    name: string
    index: number
    total: number
    lines: {
      partId: string
      name: string
      note: string
      adjustment: boolean
      coupon?: boolean
      amount: number
      fraction: string
      allocated: number
    }[]
  }[]
}

const width = 1080
const pixelRatio = 2
const maxCanvasHeight = 4096
const memberHeaderHeight = 176
const ink = '#1C2536'
const muted = '#5B6980'
const accent = '#AD4B0A'
const discount = '#B73540'
const currency = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const memberHues = [23, 167, 216, 265, 342, 43, 194, 110]

export function memberTheme(index: number) {
  const hue = memberHues[index % memberHues.length] + Math.floor(index / memberHues.length) * 9
  return {
    tint: `hsl(${hue}, 75%, 94%)`,
    stripe: `hsl(${hue}, 65%, 48%)`,
    text: `hsl(${hue}, 68%, 29%)`,
  }
}

function money(cents: number) {
  return currency.format(cents / 100)
}

function yuan(cents: number) {
  return (cents < 0 ? '−¥' : '¥') + money(Math.abs(cents))
}

function font(size: number, weight = 400) {
  return `${weight} ${size}px Arial, "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif`
}

function wrap(context: CanvasRenderingContext2D, value: string, limit: number) {
  const rows: string[] = []
  let current = ''
  const tokens = value.trim().replace(/\s+/g, ' ').match(/[A-Za-z0-9¥￥.:%/+-]+|./gu) ?? []
  for (const token of tokens) {
    if (context.measureText(current + token).width <= limit) {
      current += token
      continue
    }
    if (current) rows.push(current.trimEnd())
    current = ''
    for (const character of token.trimStart()) {
      if (context.measureText(current + character).width > limit) {
        rows.push(current)
        current = ''
      }
      current += character
    }
  }
  if (current) rows.push(current)
  return rows
}

function encode(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob) resolve(blob)
      else reject(new Error('生成结算图片失败，请关闭其他页面后重试'))
    }, 'image/png')
  })
}

export async function exportPng(report: ExportReport, onPreviewStrip?: (strip: Blob) => void): Promise<File> {
  if (!report.members.length) throw new Error('请选择要导出的成员')
  const canvas = document.createElement('canvas')
  canvas.width = width * pixelRatio
  const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
  if (!context) throw new Error('当前浏览器不支持生成图片')

  const text = (value: string, left: number, middle: number, size: number, color = ink,
    weight = 400, align: CanvasTextAlign = 'left', limit = 972) => {
    context.font = font(size, weight)
    context.fillStyle = color
    context.textAlign = align
    context.fillText(value, left, middle, limit)
  }
  const rule = (top: number) => {
    context.fillStyle = '#E6EAF0'
    context.fillRect(54, top, 972, 2)
  }

  const blocks: { height: number; draw: (top: number) => void }[] = []
  const addBlock = (height: number, draw: (top: number) => void) => {
    blocks.push({ height, draw })
  }
  const measure = (value: string, size: number, weight = 400) => {
    context.font = font(size, weight)
    return context.measureText(value).width
  }
  const titleSize = measure(report.title, 42, 700) <= 310 ? 42 : 32
  context.font = font(titleSize, 700)
  const title = wrap(context, report.title, 310)
  const titleWidth = Math.max(...title.map(value => context.measureText(value).width))
  const label = '合计：'
  const total = yuan(report.total)
  const counts = `${report.members.length} 人  ·  ${report.itemCount} 笔`
  const labelWidth = measure(label, 25, 500)
  const countsWidth = measure(counts, 25)
  const left = 54 + titleWidth + 26
  const right = 1026 - measure(report.timestamp, 24) - 26
  const available = right - left
  const scale = Math.min(1, available / (labelWidth + measure(total, 36, 700) + 22 + countsWidth))
  const totalWidth = measure(total, 36 * scale, 700)
  const summaryWidth = (labelWidth + 22 + countsWidth) * scale + totalWidth
  const summaryLeft = left + (available - summaryWidth) / 2
  const headerHeight = 104 + (title.length - 1) * 44
  addBlock(headerHeight, top => {
    const middle = top + headerHeight / 2
    title.forEach((value, offset) => text(value, 54, top + 52 + offset * 44, titleSize, ink, 700))
    text(label, summaryLeft, middle, 25 * scale, muted, 500)
    text(total, summaryLeft + labelWidth * scale, middle, 36 * scale, ink, 700)
    text(counts, summaryLeft + summaryWidth, middle, 25 * scale, muted, 400, 'right')
    text(report.timestamp, 1026, middle, 24, muted, 400, 'right')
    rule(top + headerHeight - 2)
  })

  context.font = font(30, 600)
  const memberWidths = report.members.map(member =>
    context.measureText(member.name).width + context.measureText(yuan(member.total)).width + 62)
  const gap = 14
  const columns = Math.max(1, Math.min(report.members.length === 4 ? 2 : 3, report.members.length, Math.floor((972 + gap) / (Math.max(1, ...memberWidths) + gap))))
  const cardWidth = (972 + gap) / columns - gap
  const rowHeight = 84
  addBlock(78 + Math.ceil(report.members.length / columns) * rowHeight, top => {
    text('成员汇总', 54, top + 44, 30, muted, 600)
    report.members.forEach((member, index) => {
      const left = 54 + index % columns * (cardWidth + gap)
      const start = top + 78 + Math.floor(index / columns) * rowHeight
      const theme = memberTheme(member.index)
      context.fillStyle = theme.tint
      context.beginPath()
      context.roundRect(left, start, cardWidth, rowHeight - gap, 10)
      context.fill()
      text(member.name, left + 20, start + 35, 30, theme.text, 600)
      text(yuan(member.total), left + cardWidth - 20, start + 35, 30, theme.text, 600, 'right')
    })
  })

  for (const member of report.members) {
    const theme = memberTheme(member.index)
    addBlock(memberHeaderHeight, top => {
      context.fillStyle = theme.tint
      context.fillRect(54, top + 24, 972, 88)
      context.fillStyle = theme.stripe
      context.fillRect(54, top + 24, 8, 88)
      text(member.name, 76, top + 69, 36, theme.text, 700, 'left', 536)
      text(`个人合计  ${yuan(member.total)}`, 1004, top + 69, 34, theme.text, 700, 'right', 380)
      text('账单条目', 76, top + 146, 26, muted)
      text('条目金额（元）', 592, top + 146, 26, muted, 400, 'right')
      text('分配比例', 696, top + 146, 26, muted, 400, 'center')
      text('分摊金额（元）', 1004, top + 146, 26, muted, 400, 'right')
      rule(top + memberHeaderHeight - 2)
    })
    const lines = member.lines.length ? member.lines : [null]
    for (const [index, line] of lines.entries()) {
      context.font = font(30, 600)
      const names = line ? wrap(context, line.name, line.adjustment ? 210 : 294) : []
      context.font = font(27)
      const fractions = line && context.measureText(line.fraction).width > 168
        ? line.fraction.split(' ') : [line?.fraction ?? '']
      context.font = font(26)
      const notes = line?.note.trim() ? wrap(context, `备注：${line.note}`, 930) : []
      const detailHeight = Math.max(names.length, fractions.length, 1) * 42
      const rowHeight = 36 + detailHeight + notes.length * 38
      addBlock(rowHeight, top => {
        const middle = top + 39
        if (index % 2) {
          context.fillStyle = '#F8FAFD'
          context.fillRect(54, top, 972, rowHeight)
        }
        if (line) {
          if (line.adjustment) text('矫正', 76, middle, 26, accent, 700)
          names.forEach((name, offset) => text(name, line.adjustment ? 160 : 76, middle + offset * 42, 30, ink, 600))
          text(money(line.amount), 592, middle, 29, line.coupon ? discount : muted, 400, 'right', 202)
          const fixed = line.fraction === '指定金额'
          fractions.forEach((value, offset) => text(value, 696, middle + offset * 42, 27,
            ink, fixed ? 600 : 400, 'center', 168))
          text(money(line.allocated), 1004, middle, 32, line.coupon ? discount : ink, 700, 'right', 204)
          notes.forEach((note, offset) => text(note, 76, middle + detailHeight + offset * 38, 26, muted))
        } else {
          text('未参与分摊', 76, middle, 28, muted)
        }
        rule(top + rowHeight - 2)
      })
    }
  }

  const subset = report.members.length === 1 ? `-${report.members[0].name}` : report.partial ? `-已选${report.members.length}人` : ''
  const basename = `${report.title}-结果清单${subset}-${report.date}`.replace(/[\\/:*?"<>|]/g, '_')
  addBlock(28, () => {})
  const height = blocks.reduce((sum, block) => sum + block.height, 0)
  const imageHeight = height * pixelRatio
  const stripHeight = Math.min(height, Math.floor(maxCanvasHeight / pixelRatio))
  canvas.height = stripHeight * pixelRatio
  context.scale(pixelRatio, pixelRatio)
  context.textBaseline = 'middle'
  const writer = height > stripHeight ? (await import('./longPng')).longPng(canvas.width, imageHeight) : null
  const large = canvas.width * imageHeight > 16_000_000 || imageHeight > 16_384
  const preview = large && onPreviewStrip ? document.createElement('canvas') : null
  if (preview) preview.width = width
  const append = async (rows: number) => {
    if (preview && onPreviewStrip) {
      preview.height = rows
      const surface = preview.getContext('2d', { alpha: false })
      if (!surface) throw new Error('当前浏览器不支持生成图片预览')
      surface.imageSmoothingQuality = 'high'
      surface.drawImage(canvas, 0, 0, canvas.width, rows * pixelRatio, 0, 0, preview.width, preview.height)
      onPreviewStrip(await encode(preview))
    }
    await writer?.append(context, rows * pixelRatio)
  }
  const clearStrip = () => {
    context.fillStyle = '#FFFFFF'
    context.fillRect(0, 0, width, stripHeight)
  }
  try {
    let top = 0
    clearStrip()
    for (const block of blocks) {
      if (top && top + block.height > stripHeight) {
        await append(top)
        clearStrip()
        top = 0
      }
      while (top + block.height > stripHeight) {
        block.draw(top)
        await append(stripHeight)
        clearStrip()
        top -= stripHeight
      }
      block.draw(top)
      top += block.height
    }
    if (writer) await append(top)
    const image = writer ? writer.finish() : await encode(canvas)
    return new File([image], `${basename}.png`, { type: 'image/png' })
  } finally {
    canvas.width = 0
    if (preview) preview.width = 0
  }
}

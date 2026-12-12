import { afterAll, beforeAll, expect, test } from 'bun:test'
import { join } from 'node:path'
import { type Browser, type BrowserContext, chromium } from '@playwright/test'
import { build } from 'bun'
import { hookScript } from './hook.ts'
import { Meter } from './meter.ts'
import { nestedBoxes } from './page/boxes.ts'
import { unevenSpacing } from './page/gaps.ts'
import { layoutBreaks } from './page/layout.ts'
import { comparePixels } from './page/pixels.ts'
import { muiPreset } from './preset.ts'

let browser: Browser
let context: BrowserContext

beforeAll(async () => {
  browser = await chromium.launch()
  context = await browser.newContext({ viewport: { width: 1000, height: 600 } })
})
afterAll(async () => {
  await browser.close()
})

async function page(html: string) {
  const p = await context.newPage()
  await p.setContent(html)
  return p
}

test('layout breaks: a collapsed image, a covered label, a page wider than its window', async () => {
  const p = await page(`
    <body style="margin:0">
      <img alt="sliver" style="display:block;width:2px;height:40px" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
      <div style="position:relative;margin:20px;width:200px;height:30px">
        <span>Hidden label</span>
        <div style="position:absolute;inset:0;background:#000"></div>
      </div>
      <div style="width:2000px;height:10px"></div>
    </body>`)
  const kinds = (await layoutBreaks(p)).map((b) => b.kind)
  expect(kinds).toContain('collapsed')
  expect(kinds).toContain('covered')
  expect(kinds).toContain('overflow')
  await p.close()
})

test('layout breaks: an opacity-0 overlay still in the DOM is not the covering layer', async () => {
  const p = await page(`
    <body style="margin:0">
      <div role="dialog" style="width:400px;height:400px;opacity:0;position:fixed;inset:0">Closed</div>
      <img alt="sliver" style="display:block;width:2px;height:40px" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
      <div style="position:relative;margin:20px;width:200px;height:30px">
        <span>Hidden label</span>
        <div style="position:absolute;inset:0;background:#000"></div>
      </div>
      <div style="width:2000px;height:10px"></div>
    </body>`)
  const kinds = (await layoutBreaks(p)).map((b) => b.kind)
  expect(kinds).toContain('collapsed')
  expect(kinds).toContain('covered')
  expect(kinds).toContain('overflow')
  await p.close()
})

test('covered: a closed menu kept mounted still lets the page be checked, and an aside laid over a list hides it by design', async () => {
  const p = await page(`
    <body style="margin:0">
      <div role="presentation" style="visibility:hidden"><ul role="menu" style="width:100px"><li>Closed item</li></ul></div>
      <div style="position:relative;margin:20px;width:200px;height:30px">
        <span>Hidden label</span>
        <div style="position:absolute;inset:0;background:#000"></div>
      </div>
      <div style="position:relative;width:400px">
        <p>Row under the panel</p>
        <aside style="position:absolute;top:0;right:0;width:300px;height:100%;background:#fff">Panel</aside>
      </div>
    </body>`)
  const texts = (await layoutBreaks(p)).filter((b) => b.kind === 'covered').map((b) => b.text)
  expect(texts).toEqual(['"Hidden label" under div'])
  await p.close()
})

test('layout breaks: a sane page has none', async () => {
  const p = await page('<body><button style="width:80px;height:30px">ok</button><p>text</p></body>')
  expect(await layoutBreaks(p)).toEqual([])
  await p.close()
})

test('layout breaks: a shown dialog is the layer that is checked', async () => {
  const p = await page(`
    <body style="margin:0">
      <img alt="page-sliver" style="display:block;width:2px;height:40px" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
      <div role="dialog" style="width:400px;height:400px;position:fixed;inset:0;background:#fff">
        <img alt="dialog-sliver" style="display:block;width:2px;height:40px" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
      </div>
    </body>`)
  const collapsed = (await layoutBreaks(p)).filter((b) => b.kind === 'collapsed')
  expect(collapsed.some((b) => b.text.includes('dialog-sliver'))).toBe(true)
  expect(collapsed.some((b) => b.text.includes('page-sliver'))).toBe(false)
  await p.close()
})

test('covered: a sticky bar and an aria-live region over text are not coverage', async () => {
  const p = await page(`
    <body style="margin:0">
      <p style="margin:48px 0 0">Body text here</p>
      <div style="position:fixed;top:48px;left:0;width:200px;height:20px;background:#000">bar</div>
      <div aria-live="polite" style="position:absolute;top:48px;left:220px;width:200px;height:20px;background:#f00">toast</div>
    </body>`)
  expect((await layoutBreaks(p)).filter((b) => b.kind === 'covered')).toEqual([])
  await p.close()
})

test('covered: a stretched transparent title-link, clipped overflow text, pointer-events-none text, and a 1px screen-reader box are not coverage', async () => {
  const p = await page(`
    <style>article a::before { content:''; position:absolute; inset:0 }</style>
    <body style="margin:0">
      <article style="position:relative;width:300px;padding:20px">
        <h2 style="margin:0"><a href="#x">Card title</a></h2>
        <p style="margin:16px 0 0">Body copy here</p>
      </article>
      <div style="height:20px;overflow:hidden;width:200px">
        <p style="margin:40px 0 0">Clipped label</p>
      </div>
      <div style="position:relative;margin:20px;width:200px;height:30px">
        <span style="pointer-events:none">No pointer label</span>
        <div style="position:absolute;inset:0;background:#000"></div>
      </div>
      <div style="position:relative;width:200px;height:30px">
        <span style="position:absolute;width:1px;height:1px;overflow:hidden">SR only text</span>
        <div style="width:200px;height:30px;background:#000"></div>
      </div>
    </body>`)
  expect((await layoutBreaks(p)).filter((b) => b.kind === 'covered')).toEqual([])
  await p.close()
})

test('layout breaks: a collapsed button is a break, and an aria-hidden dialog is not the layer that is checked', async () => {
  // UA button min-width would keep a 2px width above the sliver threshold.
  const p = await page(`
    <body style="margin:0">
      <button aria-label="thin-btn" style="display:block;width:2px;height:40px;padding:0;border:0;min-width:0"></button>
      <div role="dialog" aria-hidden="true" style="width:400px;height:400px;position:fixed;inset:0;background:#fff">
        <img alt="dialog-sliver" style="display:block;width:2px;height:40px" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
      </div>
    </body>`)
  const collapsed = (await layoutBreaks(p)).filter((b) => b.kind === 'collapsed')
  expect(collapsed.some((b) => b.text.includes('thin-btn'))).toBe(true)
  expect(collapsed.some((b) => b.text.includes('dialog-sliver'))).toBe(true)
  await p.close()
})

test('pixels past tolerance are marked red and counted; pixels within it fade', async () => {
  const p = await context.newPage()
  const dataUrl = (pixels: number[], width: number) =>
    p.evaluate(
      ({ px, w }) => {
        const c = document.createElement('canvas')
        c.width = w
        c.height = px.length / 4 / w
        const ctx = c.getContext('2d') as CanvasRenderingContext2D
        ctx.putImageData(new ImageData(new Uint8ClampedArray(px), w, c.height), 0, 0)
        return c.toDataURL('image/png')
      },
      { px: pixels, w: width },
    )
  const black = [0, 0, 0, 255]
  const over = [25, 0, 0, 255]
  const a = await dataUrl([...black, ...black], 2)
  const b = await dataUrl([...black, ...over], 2)
  const result = await p.evaluate(comparePixels, { a, b, tolerance: 24 })
  expect(result.changed).toBe(0.5)
  const rgba = await p.evaluate(async (png) => {
    const img = new Image()
    img.src = `data:image/png;base64,${png}`
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    const ctx = c.getContext('2d') as CanvasRenderingContext2D
    ctx.drawImage(img, 0, 0)
    return [...ctx.getImageData(0, 0, 2, 1).data]
  }, result.png)
  expect(rgba.slice(0, 4)).toEqual([0, 0, 0, 70])
  expect(rgba.slice(4, 8)).toEqual([255, 0, 0, 255])
  await p.close()
})

test('uneven spacing names a stack with gaps 8/8/24, and an even one is clean', async () => {
  const rows = (gaps: number[]) =>
    `<div id="stack" style="width:300px">${['a', 'b', 'c', 'd']
      .map(
        (t, i) =>
          `<div style="height:20px;background:#ccc;margin-top:${i === 0 ? 0 : gaps[i - 1]}px">${t}</div>`,
      )
      .join('')}</div>`
  const uneven = await page(rows([8, 8, 24]))
  const found = await unevenSpacing(uneven)
  expect(found.find((f) => f.kind === 'gaps')?.sizes).toEqual([8, 8, 24])
  await uneven.close()

  const even = await page(rows([8, 8, 8]))
  expect(await unevenSpacing(even)).toEqual([])
  expect(await unevenSpacing(even, { skip: '' })).toEqual([])
  await even.close()
})

test('uneven spacing names a card inset more at the top than the bottom', async () => {
  const p = await page(`
    <div style="background:#eee;width:300px;padding:24px 8px 4px">
      <div style="height:40px;background:#ccc">card text</div>
    </div>`)
  expect((await unevenSpacing(p)).find((f) => f.kind === 'inset')?.sizes).toEqual([24, 4])
  await p.close()
})

test('uneven spacing skips a row whose painted walk hits the node cap', async () => {
  const filler = '<span></span>'.repeat(500)
  const p = await page(`
    <div id="stack" style="width:300px">
      <div style="height:20px;background:#ccc">a</div>
      <div style="margin-top:8px">
        <div style="height:4px;background:#ccc">mid-top</div>
        ${filler}
        <div style="height:4px;background:#ccc">mid-bottom</div>
      </div>
      <div style="height:20px;background:#ccc;margin-top:8px">c</div>
    </div>`)
  expect(await unevenSpacing(p)).toEqual([])
  await p.close()
})

test('nested boxes: a bordered box in a bordered box, unless the outer one is a surface', async () => {
  const html = (outerClass: string) => `
    <div class="${outerClass}" style="border:1px solid #888;border-radius:6px;padding:10px;width:400px">
      <div style="border:1px solid #888;border-radius:6px;width:200px;height:40px">inner</div>
    </div>`
  const nested = await page(html('card'))
  const found = await nestedBoxes(nested)
  expect(found).toHaveLength(1)
  expect(await nestedBoxes(nested, { controls: '' })).toHaveLength(1)
  expect(found[0]?.text).toBe('inner')
  await nested.close()

  const surface = await page(html('paper'))
  expect(await nestedBoxes(surface, { surfaces: '.paper' })).toEqual([])
  await surface.close()

  const control = await page(`
    <div style="border:1px solid #888;border-radius:6px;padding:10px;width:400px">
      <input style="border:1px solid #888;border-radius:6px;width:200px;height:40px">
    </div>`)
  expect(await nestedBoxes(control)).toEqual([])
  await control.close()
})

test('the hook counts a click as an update of the component that started it, and a mount once', async () => {
  const built = await build({
    entrypoints: [join(import.meta.dir, '../test/fixtures/app.ts')],
    target: 'browser',
    minify: false,
    define: { 'process.env.NODE_ENV': '"production"' },
  })
  expect(built.success).toBe(true)
  const bundle = await built.outputs[0]?.text()
  const p = await context.newPage()
  await p.addInitScript({ content: hookScript({ global: 'counts' }) })
  await p.goto('about:blank')
  await p.setContent('<div id="root"></div>')
  await p.addScriptTag({ content: bundle ?? '' })
  await p.waitForSelector('.label')

  const meter = new Meter(p, await context.newCDPSession(p), { global: 'counts' })
  await meter.reset()
  await p.click('.inc')
  await meter.untilStill(100, 3000)
  const sample = await meter.read()
  expect(sample.commits).toBe(1)
  expect(sample.mounts).toBe(0)
  expect(sample.startedBy).toEqual([['Counter', sample.updates]])
  expect(sample.top.map(([name]) => name)).toContain('Label')
  expect(sample.why[0]?.[0]).toContain('hook 0')
  // Each component's own reason: a changed prop, or a parent that re-rendered it with equal props.
  expect(sample.own.map(([w]) => w)).toEqual(
    expect.arrayContaining(['Label: prop count', 'Static: context or parent']),
  )
  // Static's re-render is charged to Counter, the site whose own change reached it; Label is its own site.
  expect(sample.cost.find(([w]) => w.startsWith('Counter: hook 0'))?.[1]).toBeGreaterThanOrEqual(2)
  expect(sample.cost).toContainEqual(['Label: prop count', 1])
  await p.close()

  // With Label named a library component, its re-render is charged to Counter too: every re-render lands on one site.
  const lib = await context.newPage()
  await lib.addInitScript({ content: hookScript({ global: 'counts', libraryNames: /^Label$/ }) })
  await lib.goto('about:blank')
  await lib.setContent('<div id="root"></div>')
  await lib.addScriptTag({ content: bundle ?? '' })
  await lib.waitForSelector('.label')
  const libMeter = new Meter(lib, await context.newCDPSession(lib), { global: 'counts' })
  await libMeter.reset()
  await lib.click('.inc')
  await libMeter.untilStill(100, 3000)
  const charged = await libMeter.read()
  expect(charged.cost).toHaveLength(1)
  expect(charged.cost[0]?.[1]).toBe(charged.updates)
  await lib.close()
})

test('backendCall picks which requests count as backend calls and names them', async () => {
  const p = await context.newPage()
  await p.route('http://audit.test/**', (route) =>
    route.fulfill({ json: {}, headers: { 'access-control-allow-origin': '*' } }),
  )
  await p.addInitScript({ content: hookScript() })
  await p.goto('about:blank')
  const meter = new Meter(p, await context.newCDPSession(p), {
    backendCall: (r) => (new URL(r.url()).pathname.startsWith('/api/') ? 'save' : null),
  })
  await meter.reset()
  await p.evaluate(() =>
    Promise.all([
      fetch('http://audit.test/api/save', { method: 'POST' }),
      fetch('http://audit.test/logo.png'),
    ]),
  )
  await meter.untilStill(50, 3000)
  const sample = await meter.read()
  expect(sample.calls).toBe(1)
  expect(sample.callsBy).toEqual([['save', 1]])
  await p.close()
})

test('muiPreset names the selectors the checks take as options', () => {
  expect(muiPreset.libraryNames.test('TouchRipple')).toBe(true)
  expect(muiPreset.libraryNames.test('ModCard')).toBe(false)
  expect(muiPreset.ownClassPrefix).toBe('Mui')
  expect(hookScript(muiPreset)).toContain('["TouchRipple"]')
})

test('Meter with muiPreset.libraryNames keeps app names that share an unanchored MUI prefix', async () => {
  const p = await page('<body></body>')
  await p.evaluate(() => {
    ;(globalThis as unknown as { counts: object }).counts = {
      reset: () => undefined,
      stillMs: () => 0,
      read: () => ({
        commits: 0,
        mounts: 0,
        updates: 0,
        names: { Listing: 9, Counter: 2 },
        roots: {},
        why: {},
        own: {},
        cost: {},
        mutations: 0,
        longTasks: 0,
        longMs: 0,
        settledMs: 0,
        lastWhy: [],
      }),
    }
  })
  const meter = new Meter(p, await context.newCDPSession(p), {
    libraryNames: muiPreset.libraryNames,
    global: 'counts',
  })
  expect((await meter.read()).top).toEqual([
    ['Listing', 9],
    ['Counter', 2],
  ])
  await p.close()
})

test('untilStill waits on the page clock when the page shifts Date behind the runner', async () => {
  const p = await page('<body></body>')
  await p.evaluate(() => {
    const real = Date.now
    Date.now = () => real() - 3_600_000
  })
  const meter = new Meter(p, await context.newCDPSession(p))
  // No hook on the page, so it never reads as still: the wait must end at maxMs, not hang in a dwell.
  const start = Date.now()
  await meter.untilStill(150, 500)
  expect(Date.now() - start).toBeLessThan(4000)
  await p.close()
})

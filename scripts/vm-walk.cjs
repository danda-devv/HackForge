// Percorso completo nell'app reale dentro la VM Linux:
// un clic su "Prepara tutto" → analisi vera → piano dischi → versione consigliata
// → compatibilità → build EFI con OpenCore/kext/patch AMD scaricati davvero →
// revisione finale. Poi visita i passi per gli screenshot.
// Salva screenshot in /tmp/hf-shots e stampa un riepilogo JSON.
const { app, BrowserWindow } = require('electron')
const path = require('node:path')
const fs = require('node:fs')

require(path.join(__dirname, '..', '..', 'out', 'main', 'main.js'))

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const outDir = '/tmp/hf-shots'
const log = []
const errors = []

function note(message) {
  log.push(message)
  console.log(message)
}

app.commandLine.appendSwitch('disable-gpu')
app.disableHardwareAcceleration()

async function clickAny(win, texts, selector = 'button', timeout = 6000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const ok = await win.webContents.executeJavaScript(`(() => {
      const nodes = Array.from(document.querySelectorAll(${JSON.stringify(selector)}))
      const wanted = ${JSON.stringify(texts)}
      for (const text of wanted) {
        const target = nodes.find((node) => node.textContent.replace(/\\s+/g, ' ').includes(text) && !node.disabled)
        if (target) {
          target.scrollIntoView({ block: 'center' })
          target.click()
          return text
        }
      }
      return null
    })()`)
    if (ok) return ok
    await sleep(400)
  }
  throw new Error(`non trovato: ${selector} ${texts.join(' | ')}`)
}

async function shoot(win, dbg, name) {
  await win.webContents.executeJavaScript('window.scrollTo(0,0)')
  await sleep(400)
  const height = await win.webContents.executeJavaScript(
    'Math.max(document.documentElement.scrollHeight, document.body.scrollHeight)'
  )
  const viewportHeight = Math.min(Math.max(height + 24, 900), 4200)
  await dbg.sendCommand('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: viewportHeight,
    deviceScaleFactor: 1,
    mobile: false
  })
  await sleep(500)
  const { data } = await dbg.sendCommand('Page.captureScreenshot', { format: 'png', fromSurface: true })
  fs.writeFileSync(path.join(outDir, name), Buffer.from(data, 'base64'))
  await dbg.sendCommand('Emulation.clearDeviceMetricsOverride')
  await sleep(200)
  note(`screenshot ${name}`)
}

async function waitFor(win, expression, timeout) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await win.webContents.executeJavaScript(
      `(() => { try { return Boolean(${expression}) } catch { return false } })()`
    )
    if (value) return true
    await sleep(1000)
  }
  return false
}

app.whenReady().then(async () => {
  fs.mkdirSync(outDir, { recursive: true })
  await sleep(2500)
  const win = BrowserWindow.getAllWindows()[0]
  if (!win) {
    note('ERRORE: nessuna finestra')
    app.exit(1)
    return
  }
  win.webContents.on('console-message', (_event, level, message) => {
    if (level >= 2) errors.push(`${level}: ${message}`)
  })
  const dbg = win.webContents.debugger
  dbg.attach('1.3')

  try {
    await waitFor(win, 'document.querySelector(".h1")', 30000)
    await shoot(win, dbg, 'vm-01-analisi.png')

    const started = await clickAny(win, ['Prepara tutto'], '.footer-actions button', 20000)
    note(`clic: ${started}`)

    // Il flusso automatico passa da solo a revisione finale quando la EFI è pronta.
    const finished = await waitFor(
      win,
      'document.body.textContent.includes("EFI pronta") || document.body.textContent.includes("EFI con avvisi") || document.querySelector(".alert")',
      900000
    )
    note(`flusso automatico concluso: ${finished}`)
    await sleep(1200)
    const review = await win.webContents.executeJavaScript(`(() => {
      const strip = document.querySelector('.review-strip')
      const alert = document.querySelector('.alert')
      const checks = Array.from(document.querySelectorAll('.check')).map((node) => ({
        status: node.querySelector('.pill')?.textContent?.trim(),
        label: node.querySelector('.check-label')?.textContent?.trim(),
        detail: node.querySelector('.check-detail')?.textContent?.trim()
      }))
      return {
        step: document.querySelector('.crumbs')?.textContent?.replace(/\\s+/g, ' ').trim(),
        review: strip?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
        alert: alert?.textContent?.replace(/\\s+/g, ' ').trim() ?? null,
        failed: checks.filter((check) => /fail/i.test(check.status ?? '')),
        checks
      }
    })()`)
    note(`revisione: ${JSON.stringify(review).slice(0, 3500)}`)
    await shoot(win, dbg, 'vm-02-revisione.png')

    // Visita i passi (i dati sono già calcolati dal flusso automatico).
    const railButtons = await win.webContents.executeJavaScript(
      'document.querySelectorAll(".rail-steps .step").length'
    )
    note(`passi in rail: ${railButtons}`)
    const names = ['03-disco', '04-versione', '05-compatibilita', '06-installer', '07-efi', '08-istruzioni']
    for (let index = 1; index < Math.min(railButtons, 7); index += 1) {
      await win.webContents.executeJavaScript(
        `document.querySelectorAll(".rail-steps .step")[${index}].click()`
      )
      await sleep(1500)
      await shoot(win, dbg, `vm-${names[index - 1]}.png`)
    }

    // Diagnostica panic: scansione automatica delle ESP della VM (nessuna).
    await win.webContents.executeJavaScript('document.querySelectorAll(".rail-foot button")[0].click()')
    await sleep(1000)
    await shoot(win, dbg, 'vm-09-diagnostica.png')
    const diag = await win.webContents.executeJavaScript(
      'document.body.textContent.replace(/\\s+/g, " ").slice(0, 800)'
    )
    note(`diagnostica: ${diag}`)

    const instructions = await win.webContents.executeJavaScript(
      'document.body.textContent.includes("PANIC E LOG DI DIAGNOSTICA")'
    )
    note(`istruzioni con sezione panic: ${instructions}`)
  } catch (error) {
    note(`ERRORE: ${error}`)
    app.exitCode = 1
  } finally {
    fs.writeFileSync('/tmp/hf-shots/summary.json', JSON.stringify({ log, errors }, null, 2))
    try {
      dbg.detach()
    } catch {
      // già staccato
    }
    app.quit()
  }
})

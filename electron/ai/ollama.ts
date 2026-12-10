import type { AiInsight, CompatReport, HardwareProfile } from '../../shared/types'

const DEFAULT_URL = process.env.HACKFORGE_OLLAMA_URL ?? 'http://127.0.0.1:11434'
const PREFERRED_MODEL = process.env.HACKFORGE_OLLAMA_MODEL ?? ''

export interface OllamaStatus {
  available: boolean
  url: string
  model: string
  models: string[]
  error?: string
}

interface TagsResponse {
  models?: { name: string; model?: string }[]
}

export async function ollamaStatus(url = DEFAULT_URL): Promise<OllamaStatus> {
  try {
    const response = await fetch(`${url}/api/tags`, { signal: AbortSignal.timeout(2500) })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data = (await response.json()) as TagsResponse
    const models = (data.models ?? []).map((model) => model.name).filter(Boolean)
    const model = PREFERRED_MODEL || models.find((name) => !/embed|nomic/i.test(name)) || models[0] || ''
    return { available: models.length > 0, url, model, models }
  } catch (error) {
    return {
      available: false,
      url,
      model: PREFERRED_MODEL,
      models: [],
      error: error instanceof Error ? error.message : 'Ollama non raggiungibile'
    }
  }
}

interface ChatResponse {
  message?: { content?: string }
  response?: string
  error?: string
}

function compactProfile(profile: HardwareProfile): Record<string, unknown> {
  return {
    cpu: profile.cpu.model,
    cpuVendor: profile.cpu.vendor,
    generazioneIntel: profile.cpu.generation,
    cores: profile.cpu.cores,
    schedaMadre: `${profile.board.vendor} ${profile.board.model}`,
    bios: `${profile.board.biosVendor} ${profile.board.biosVersion}`,
    firmware: profile.firmware,
    ramGb: profile.memoryGb,
    gpu: profile.gpus.map((gpu) => ({ vendor: gpu.vendor, modello: gpu.model, integrata: gpu.integrated })),
    rete: profile.network.map((net) => ({ tipo: net.kind, vendor: net.vendor, modello: net.model })),
    audio: profile.audio.map((audio) => audio.model),
    dischi: profile.storage.map((disk) => ({ modello: disk.model, bus: disk.bus, gb: disk.sizeGb })),
    portatile: profile.laptop,
    os: profile.os
  }
}

function compactReport(report: CompatReport): Record<string, unknown> {
  return {
    versioneScelta: report.versionName,
    verdetto: report.verdict,
    problemaBloccanti: report.blockers,
    avvisi: report.warnings,
    componentiInRischio: report.issues
      .filter((issue) => issue.severity !== 'info')
      .map((issue) => ({ titolo: issue.title, dettaglio: issue.detail, suggerimento: issue.replacement?.product }))
  }
}

function extractChecks(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.replace(/^[\s*•\-–\d.)]+/, '').trim())
    .filter((line) => line.length > 12 && /[.:]/.test(line))
    .slice(0, 6)
}

export async function adviseLocal(input: {
  profile: HardwareProfile
  report: CompatReport
  question?: string
}): Promise<AiInsight> {
  const status = await ollamaStatus()
  if (!status.available || !status.model) {
    return {
      available: false,
      model: status.model,
      summary:
        'Modello AI locale non attivo: l’analisi mostrata è quella deterministica di HackForge. Per un parere aggiuntivo avvia Ollama con un modello (es. "ollama run llama3.1").',
      extraChecks: [],
      error: status.error
    }
  }

  const system = `Sei un consulente hackintosh. Rispondi in italiano, in modo conciso e tecnico.
Hai i dati hardware e il report deterministico di HackForge. Non contraddire i verdetti
di compatibilità calcolati: puoi solo aggiungere dettagli, rischi e controlli pratici.
Massimo 6 righe di elenco, ognuna con un'azione concreta. Non inventare modelli di prodotto.`

  const user = `Hardware: ${JSON.stringify(compactProfile(input.profile))}
Report: ${JSON.stringify(compactReport(input.report))}
${input.question ? `Domanda dell'utente: ${input.question}` : 'Riassumi i rischi principali e i controlli da fare prima di procedere.'}`

  try {
    const response = await fetch(`${status.url}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(90_000),
      body: JSON.stringify({
        model: status.model,
        stream: false,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user }
        ],
        options: { temperature: 0.2, num_predict: 450 }
      })
    })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data = (await response.json()) as ChatResponse
    const content = (data.message?.content ?? data.response ?? '').trim()
    if (!content) throw new Error(data.error ?? 'Risposta vuota')
    const checks = extractChecks(content)
    return {
      available: true,
      model: status.model,
      summary: checks.length >= 2 ? checks.join('\n') : content,
      extraChecks: checks
    }
  } catch (error) {
    return {
      available: false,
      model: status.model,
      summary: 'Il modello locale non ha risposto in tempo: continua con l’analisi deterministica.',
      extraChecks: [],
      error: error instanceof Error ? error.message : 'Errore Ollama'
    }
  }
}

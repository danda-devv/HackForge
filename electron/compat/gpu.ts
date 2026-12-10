import type { GpuInfo } from '../../shared/types'

export type GpuStatus = 'native' | 'legacy' | 'unsupported' | 'unknown'

export interface GpuAssessment {
  gpu: GpuInfo
  vendor: 'nvidia' | 'amd' | 'intel' | 'other'
  family: string
  /** Ordinale macOS minimo richiesto (13 = 10.13). */
  minOrd: number
  /** Ordinale macOS massimo con accelerazione grafica; 0 = mai supportata. */
  maxOrd: number
  status: GpuStatus
  requiresWebDrivers: boolean
  notes: string
}

function base(gpu: GpuInfo, vendor: GpuAssessment['vendor'], family: string, minOrd: number, maxOrd: number, notes = ''): GpuAssessment {
  const status: GpuStatus = maxOrd === 0 ? 'unsupported' : 'native'
  return { gpu, vendor, family, minOrd, maxOrd, status, requiresWebDrivers: false, notes }
}

/** Classifica la GPU e restituisce il range di macOS con accelerazione. */
export function assessGpu(gpu: GpuInfo): GpuAssessment {
  const model = `${gpu.model} ${gpu.vendor}`.trim()
  const vendor: GpuAssessment['vendor'] = /nvidia|geforce|quadro|rtx|gtx/i.test(model)
    ? 'nvidia'
    : /amd|radeon|rx\s*\d|vega|navi|polaris/i.test(model)
      ? 'amd'
      : /intel|uhd|iris|hd graphics/i.test(model)
        ? 'intel'
        : 'other'

  if (vendor === 'nvidia') {
    if (/rtx|gtx\s*16\d\d|quadro\s*(rtx|t\d)|tesla\s*(t4|v100|a100|l4)|ada/i.test(model)) {
      return {
        ...base(gpu, vendor, 'NVIDIA Turing/Ampere/Ada', 0, 0),
        notes: 'Nessun driver macOS, nemmeno con Web Drivers.'
      }
    }
    if (/gtx\s*(9\d\d|10\d\d)|gt\s*10\d\d|quadro\s*[mp]\d|mx\s*\d{3}|pascal|maxwell/i.test(model)) {
      const assessment = base(gpu, vendor, 'NVIDIA Maxwell/Pascal', 13, 13, 'Web Drivers solo fino a High Sierra 10.13.')
      assessment.requiresWebDrivers = true
      assessment.status = 'legacy'
      return assessment
    }
    if (/gtx\s*(6[5-9]\d|7[5-9]\d)|quadro\s*k|tesla\s*k|kepler/i.test(model)) {
      const assessment = base(gpu, vendor, 'NVIDIA Kepler', 13, 16, 'Driver nativi fino a Big Sur 11; rimosso in Monterey.')
      assessment.status = 'legacy'
      return assessment
    }
    return base(gpu, vendor, 'NVIDIA non riconosciuta', 0, 0, 'Modello non supportato da macOS.')
  }

  if (vendor === 'amd') {
    if (/rx\s*(6[45]00|6300|6500)|navi\s*24/i.test(model)) {
      return base(gpu, vendor, 'AMD Navi 24', 0, 0, 'Navi 24 (RX 6400/6500) non è supportata da macOS.')
    }
    if (/rx\s*(7\d\d\d|9\d{3})|navi\s*3[123]|rdna\s*3/i.test(model)) {
      return base(gpu, vendor, 'AMD RDNA3', 0, 0, 'RDNA 3 (RX 7000) non è supportata da nessuna versione di macOS.')
    }
    if (/rx\s*(66|67)\d\d|navi\s*2[23]/i.test(model)) {
      return base(gpu, vendor, 'AMD Navi 22/23', 17, 21, 'Richiede Monterey 12 o successivo.')
    }
    if (/rx\s*(68|69)\d\d|navi\s*21|w6800|w6900/i.test(model)) {
      return base(gpu, vendor, 'AMD Navi 21', 16, 21, 'Supportata da Big Sur 11 in su.')
    }
    if (/rx\s*(5[5-7])\d\d|navi\s*(10|14)|w5[67]00/i.test(model)) {
      return base(gpu, vendor, 'AMD Navi 10/14', 15, 21, 'Supportata da Catalina 10.15 in su.')
    }
    if (/vega|radeon\s*vii/i.test(model)) {
      return base(gpu, vendor, 'AMD Vega', 13, 21, 'Driver nativi in tutte le release recenti.')
    }
    if (/rx\s*(4[5-9]\d|5[5-9]\d)|r[79]\s*[23]\d\d|polaris|wx\s*(3|4|5|7|8|9)/i.test(model)) {
      return base(gpu, vendor, 'AMD Polaris', 13, 21, 'La scelta più sicura per un hackintosh economico.')
    }
    if (/radeon\s*(graphics|vega\s*\d+\s*graphics)|apu/i.test(model)) {
      return base(gpu, vendor, 'AMD APU', 0, 0, 'Le iGPU AMD non hanno accelerazione su macOS.')
    }
    return base(gpu, vendor, 'AMD non riconosciuta', 0, 0, 'Modello non supportato da macOS.')
  }

  if (vendor === 'intel') {
    if (/iris\s*xe|arc\s|tiger\s*lake|uhd\s*graphics\s*7\d\d/i.test(model)) {
      return base(gpu, vendor, 'Intel Xe / Arc', 0, 0, 'Iris Xe e Arc non hanno driver macOS.')
    }
    if (/iris\s*plus|ice\s*lake|g[147]\s*(ice|7)|1068|1065/i.test(model)) {
      return base(gpu, vendor, 'Intel Ice Lake', 15, 18, 'Supportata fino a Ventura 13.')
    }
    if (/uhd\s*(graphics\s*)?6[23]0|hd\s*(graphics\s*)?6[23]0|coffee|comet|9[0-9]{3}k/i.test(model)) {
      return base(gpu, vendor, 'Intel UHD 630', 14, 20, 'Supportata fino a Sequoia 15 (Mac mini 2018).')
    }
    if (/hd\s*(graphics\s*)?5[13-5]0|iris\s*(plus\s*)?(5|6)\d{2}|skylake|kaby/i.test(model)) {
      return base(gpu, vendor, 'Intel HD 5xx/6xx', 13, 17, 'Ultima release con supporto: Monterey 12.')
    }
    if (/hd\s*(graphics\s*)?4[4-6]00|hd\s*(graphics\s*)?5000|haswell|iris\s*pro/i.test(model)) {
      return base(gpu, vendor, 'Intel HD 4xxx', 13, 16, 'Ultima release con supporto: Big Sur 11.')
    }
    if (/hd\s*(graphics\s*)?4000|hd\s*(graphics\s*)?2500|ivy/i.test(model)) {
      return base(gpu, vendor, 'Intel HD 4000', 13, 15, 'Ultima release con supporto: Catalina 10.15.')
    }
    if (/hd\s*(graphics\s*)?(2000|3000)|sandy/i.test(model)) {
      return base(gpu, vendor, 'Intel HD 2000/3000', 13, 13, 'Solo High Sierra con patch.')
    }
    const unknown = base(gpu, vendor, 'Intel non riconosciuta', 13, 21, 'Modello non riconosciuto: verifica il supporto della iGPU.')
    unknown.status = 'unknown'
    return unknown
  }

  const other = base(gpu, vendor, 'GPU non riconosciuta', 0, 0, 'Vendor non supportato da macOS.')
  other.status = 'unsupported'
  return other
}

export function bestGpuSupport(gpus: GpuInfo[], ord: number): { supported: GpuAssessment[]; unsupported: GpuAssessment[] } {
  const assessments = gpus.map(assessGpu)
  return {
    supported: assessments.filter((gpu) => gpu.maxOrd >= ord && gpu.maxOrd > 0 && gpu.minOrd <= ord),
    unsupported: assessments.filter((gpu) => gpu.maxOrd < ord || gpu.maxOrd === 0)
  }
}

export function anyAmdGpu(gpus: GpuInfo[]): boolean {
  return gpus.some((gpu) => assessGpu(gpu).vendor === 'amd')
}

export function anyIntelIgpu(gpus: GpuInfo[]): boolean {
  return gpus.some((gpu) => assessGpu(gpu).vendor === 'intel')
}

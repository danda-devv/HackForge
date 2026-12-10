/**
 * Catalogo delle release macOS rilevanti per un hackintosh Intel/AMD.
 *
 * `officialMinGen` è la generazione Intel minima che Apple dichiara supportata,
 * `communityMinGen` è la più vecchia generazione che la community riesce ad
 * avviare con OpenCore (con limitazioni, mostrate come warning).
 */
export interface MacOsRelease {
  id: string
  name: string
  version: string
  year: number
  /** Ordinale comparabile: 13 = 10.13, 16 = 11, 20 = 15, 21 = 26. */
  ord: number
  officialMinGen: number
  communityMinGen: number
  requiresAvx2: boolean
  /** Parola chiave usata per scegliere l'asset AirportItlwm corretto. */
  airportKeyword: string | null
  notes: string[]
}

export const CATALOG_UPDATED = '2026-12'

export const RELEASES: MacOsRelease[] = [
  {
    id: 'tahoe',
    name: 'macOS Tahoe 26',
    version: '26',
    year: 2025,
    ord: 21,
    officialMinGen: 10,
    communityMinGen: 8,
    requiresAvx2: true,
    airportKeyword: null,
    notes: [
      'Ultima release con supporto Intel: solo Mac del 2020 o successivi.',
      'Su hardware più vecchio servono patch aggiuntive (OpenCore Legacy Patcher).',
      'Supporto Wi-Fi Intel non disponibile con AirportItlwm.'
    ]
  },
  {
    id: 'sequoia',
    name: 'macOS Sequoia 15',
    version: '15',
    year: 2024,
    ord: 20,
    officialMinGen: 8,
    communityMinGen: 6,
    requiresAvx2: true,
    airportKeyword: null,
    notes: [
      'Supporto ufficiale ai Mac Intel dal 2018 in su.',
      'Richiede CPU con AVX2.',
      'Wi-Fi Intel: AirportItlwm non aggiornato, usare itlwm + HeliPort.'
    ]
  },
  {
    id: 'sonoma',
    name: 'macOS Sonoma 14',
    version: '14',
    year: 2023,
    ord: 19,
    officialMinGen: 7,
    communityMinGen: 4,
    requiresAvx2: true,
    airportKeyword: 'Sonoma14.4',
    notes: [
      'Buon compromesso stabilità/compatibilità su hardware Intel 7ª gen e successivi.',
      'Richiede WhateverGreen aggiornato per GPU AMD Navi.',
      'Wi-Fi Intel supportato fino alla 14.4.'
    ]
  },
  {
    id: 'ventura',
    name: 'macOS Ventura 13',
    version: '13',
    year: 2022,
    ord: 18,
    officialMinGen: 7,
    communityMinGen: 4,
    requiresAvx2: true,
    airportKeyword: 'Ventura',
    notes: ['Supporto nativo da Kaby Lake in su, con patch da Haswell.', 'Wi-Fi Intel ben supportato.']
  },
  {
    id: 'monterey',
    name: 'macOS Monterey 12',
    version: '12',
    year: 2021,
    ord: 17,
    officialMinGen: 5,
    communityMinGen: 4,
    requiresAvx2: true,
    airportKeyword: 'Monterey',
    notes: ['Ultima release con supporto alle iGPU Intel Skylake.', 'Scelta tipica per Haswell/Skylake con GPU AMD.']
  },
  {
    id: 'bigsur',
    name: 'macOS Big Sur 11',
    version: '11',
    year: 2020,
    ord: 16,
    officialMinGen: 4,
    communityMinGen: 3,
    requiresAvx2: false,
    airportKeyword: 'BigSur',
    notes: ['Ultima release con driver NVIDIA Kepler.', 'Buona compatibilità con GPU Polaris/Vega.']
  },
  {
    id: 'catalina',
    name: 'macOS Catalina 10.15',
    version: '10.15',
    year: 2019,
    ord: 15,
    officialMinGen: 3,
    communityMinGen: 3,
    requiresAvx2: false,
    airportKeyword: 'Catalina',
    notes: ['Ultima release a supportare le iGPU Intel HD 4000.', 'Ancora 32-bit: evita software moderno.']
  },
  {
    id: 'mojave',
    name: 'macOS Mojave 10.14',
    version: '10.14',
    year: 2018,
    ord: 14,
    officialMinGen: 3,
    communityMinGen: 2,
    requiresAvx2: false,
    airportKeyword: 'Mojave',
    notes: ['Ultima release con supporto NVIDIA Web Drivers (Maxwell/Pascal).']
  },
  {
    id: 'highsierra',
    name: 'macOS High Sierra 10.13',
    version: '10.13',
    year: 2017,
    ord: 13,
    officialMinGen: 2,
    communityMinGen: 2,
    requiresAvx2: false,
    airportKeyword: 'HighSierra',
    notes: ['Per hardware molto vecchio o GPU NVIDIA Pascal con Web Drivers.']
  }
]

export function releaseById(id: string): MacOsRelease | undefined {
  return RELEASES.find((release) => release.id === id)
}

export function releaseByOrd(ord: number): MacOsRelease | undefined {
  return RELEASES.find((release) => release.ord === ord)
}

export const LATEST_RELEASE = RELEASES[0]!

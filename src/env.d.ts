import type { HackForgeApi } from '../shared/types'

declare global {
  interface Window {
    hackforge: HackForgeApi
  }
}

export {}

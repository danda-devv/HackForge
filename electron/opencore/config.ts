import type { ConfigOverrides, HardwareProfile } from '../../shared/types'
import { classifyCpu } from '../hardware/cpu'
import type { MacOsRelease } from '../compat/releases'
import { assessGpu } from '../compat/gpu'
import { dataValue, type PlistValue } from '../util/plist'

type Dict = { [key: string]: PlistValue }

export interface SerialInfo {
  model: string
  serial: string
  mlb: string
  uuid: string
}

export interface KextFile {
  name: string
  bundleId: string
  executablePath: string
}

export interface ConfigInput {
  profile: HardwareProfile
  release: MacOsRelease
  kexts: KextFile[]
  drivers: string[]
  ssdts: string[]
  tools: string[]
  serial: SerialInfo
  bootArgs: string[]
  openCoreVersion: string
  laptop: boolean
  /** Correzioni derivanti dall'analisi di un kernel panic. */
  overrides?: ConfigOverrides | null
  /** Patch kernel aggiuntive (es. AMD Vanilla già pronte per il numero di core). */
  kernelPatches?: PlistValue[]
}

export interface PlatformPlan {
  name: string
  smbiosModel: string
  booterQuirks: Dict
  kernelQuirks: Dict
  ssdts: string[]
  igPlatformId: string | null
  notes: string[]
}

function smbiosFor(generation: number | null, laptop: boolean, isAmd: boolean): string {
  if (isAmd) return 'iMacPro1,1'
  const gen = generation ?? 8
  if (laptop) {
    if (gen <= 2) return 'MacBookPro8,1'
    if (gen === 3) return 'MacBookPro9,2'
    if (gen === 4) return 'MacBookPro11,4'
    if (gen === 5) return 'MacBookPro11,5'
    if (gen === 6) return 'MacBookPro13,3'
    if (gen === 7) return 'MacBookPro14,3'
    if (gen === 8) return 'MacBookPro15,2'
    if (gen === 9) return 'MacBookPro15,4'
    if (gen === 10) return 'MacBookPro16,2'
    return 'MacBookPro16,3'
  }
  if (gen <= 2) return 'iMac12,2'
  if (gen === 3) return 'iMac13,2'
  if (gen === 4) return 'iMac15,1'
  if (gen === 5) return 'iMac16,2'
  if (gen === 6) return 'iMac17,1'
  if (gen === 7) return 'iMac18,3'
  if (gen <= 9) return 'iMac19,1'
  return 'iMac20,1'
}

/** Piattaforma OpenCore: quirk e SSDT in base a generazione CPU e GPU. */
export function planPlatform(profile: HardwareProfile, release: MacOsRelease): PlatformPlan {
  const cpu = classifyCpu(profile.cpu.model, profile.cpu.vendor, profile.cpu.flags)
  const isAmd = cpu.vendor === 'amd'
  const gen = cpu.generation
  const laptop = profile.laptop
  const modern = (gen ?? 8) >= 4
  const veryOld = gen !== null && gen <= 3
  const notes: string[] = []

  // Le release più recenti richiedono un SMBIOS che Apple consideri supportato.
  const smbiosGen = gen !== null ? Math.max(gen, release.officialMinGen) : release.officialMinGen
  const smbiosModel = smbiosFor(smbiosGen, laptop, isAmd)

  const ssdts: string[] = []
  if (!isAmd && modern) ssdts.push('SSDT-PLUG')
  if (laptop) {
    ssdts.push('SSDT-EC-USBX', 'SSDT-PNLF')
  } else if (veryOld) {
    ssdts.push('SSDT-EC')
  } else {
    ssdts.push('SSDT-EC-USBX', 'SSDT-SBUS-MCHC')
    if (gen === 8 || gen === 9) {
      ssdts.push('SSDT-PMC', 'SSDT-AWAC-DISABLE')
      notes.push('SSDT-PMC e SSDT-AWAC per chipset 300-series: se il BIOS non ha AWAC non hanno effetto.')
    }
  }

  const booterQuirks: Dict = {
    AllowRelocationBlock: false,
    AvoidRuntimeDefrag: true,
    ClearTaskSwitchBit: false,
    DevirtualiseMmio: false,
    DisableSingleUser: false,
    DisableVariableWrite: false,
    DiscardHibernateMap: false,
    EnableSafeModeSlide: true,
    EnableWriteUnprotector: veryOld,
    FixupAppleEfiImages: true,
    ForceBooterSignature: false,
    ForceExitBootServices: false,
    ProtectMemoryRegions: false,
    ProtectSecureBoot: false,
    ProtectUefiServices: false,
    ProvideCustomSlide: true,
    ProvideMaxSlide: 0,
    RebuildAppleMemoryMap: modern,
    ResizeAppleGpuBars: -1,
    SetupVirtualMap: (gen ?? 0) <= 10,
    SignalAppleOS: false,
    SyncRuntimePermissions: modern
  }

  const kernelQuirks: Dict = {
    AppleCpuPmCfgLock: !isAmd && (gen ?? 0) <= 5,
    AppleXcpmCfgLock: !isAmd && modern,
    AppleXcpmExtraMsrs: /xeon/i.test(profile.cpu.model),
    AppleXcpmForceBoost: false,
    CustomPciSerialDevice: false,
    CustomSMBIOSGuid: false,
    DisableIoMapper: true,
    DisableIoMapperMapping: false,
    DisableLinkeditJettison: true,
    DisableRtcChecksum: false,
    ExtendBTFeatureFlags: false,
    ExternalDiskIcons: false,
    ForceAquantiaEthernet: false,
    ForceSecureBootScheme: false,
    IncreasePciBarSize: false,
    LapicKernelPanic: false,
    LegacyCommpage: false,
    // Elenco dei kext nel panic log: serve a capire quale kext ha causato il panic.
    PanicNoKextDump: false,
    PowerTimeoutKernelPanic: true,
    ProvideCurrentCpuInfo: isAmd || (gen ?? 0) >= 10 || /xeon/i.test(profile.cpu.model),
    SetApfsTrimTimeout: -1,
    ThirdPartyDrives: false,
    XhciPortLimit: false
  }

  let igPlatformId: string | null = null
  const intelIgpu = profile.gpus.find((gpu) => assessGpu(gpu).vendor === 'intel')
  if (intelIgpu) {
    if (gen === 4) igPlatformId = laptop ? '0x0A260006' : '0x0D220003'
    else if (gen === 5) igPlatformId = '0x16260006'
    else if (gen === 6) igPlatformId = laptop ? '0x19160000' : '0x19120000'
    else if (gen === 7) igPlatformId = laptop ? '0x59160000' : '0x59120000'
    else if (gen !== null && gen >= 8 && gen <= 10) igPlatformId = laptop ? '0x3EA50009' : '0x3E9B0007'
    else if (gen === 11) igPlatformId = '0x8A520000'
    if (!igPlatformId) {
      notes.push('iGPU Intel non riconosciuta: il framebuffer va impostato manualmente in DeviceProperties.')
    }
  }

  return {
    name: isAmd
      ? 'AMD (patch Vanilla)'
      : `Intel ${gen ?? '?'}ª generazione${laptop ? ' mobile' : ' desktop'}`,
    smbiosModel,
    booterQuirks,
    kernelQuirks,
    ssdts,
    igPlatformId,
    notes
  }
}

function hexToLeData(hex: string): { __data: string } {
  const clean = hex.replace(/^0x/i, '')
  const padded = clean.padStart(8, '0').slice(0, 8)
  const bytes = padded.match(/.{2}/g) ?? []
  return dataValue(bytes.reverse().join(''))
}

function driverEntry(name: string): PlistValue {
  return {
    Arguments: '',
    Comment: '',
    Enabled: true,
    HideVerbose: false,
    LoadEarly: false,
    Path: name
  }
}

function convertKext(kext: KextFile): PlistValue {
  return {
    Arch: 'x86_64',
    BundlePath: kext.name,
    Comment: '',
    Enabled: true,
    ExecutablePath: kext.executablePath,
    MaxKernel: '',
    MinKernel: '',
    PlistPath: 'Contents/Info.plist'
  }
}

export function buildOpenCoreConfig(input: ConfigInput): { config: PlistValue; bootArgs: string; notes: string[] } {
  const plan = planPlatform(input.profile, input.release)
  const notes = [...plan.notes]
  const laptop = input.laptop
  const overrides = input.overrides ?? null
  const kexts = overrides?.removeKexts?.length
    ? input.kexts.filter((kext) => !overrides.removeKexts!.includes(kext.name))
    : input.kexts
  if (overrides?.removeKexts?.length) {
    notes.push(`Kext esclusi dopo l'analisi del panic: ${overrides.removeKexts.join(', ')}`)
  }
  for (const reason of overrides?.reasons ?? []) notes.push(`Correzione: ${reason}`)
  const navi = input.profile.gpus.some((gpu) => /navi|rx\s*(5[5-7]\d\d|6[6-9]\d\d)/i.test(gpu.model))
  const unsupportedNvidia = input.profile.gpus.some((gpu) => {
    const assessment = assessGpu(gpu)
    return assessment.vendor === 'nvidia' && assessment.maxOrd < input.release.ord
  })

  const flags = new Set(input.bootArgs)
  for (const arg of overrides?.bootArgs ?? []) flags.add(arg)
  flags.add('keepsyms=1')
  flags.add('debug=0x100')
  flags.add('-v')
  if (kexts.some((kext) => kext.name === 'AppleALC.kext')) flags.add('alcid=1')
  if (navi) flags.add('agdpmod=pikera')
  if (unsupportedNvidia && input.profile.gpus.some((gpu) => assessGpu(gpu).vendor === 'intel')) flags.add('-wegnoegpu')
  if (input.profile.gpus.some((gpu) => assessGpu(gpu).vendor === 'intel')) flags.add('igfxonln=1')
  const bootArgs = [...flags].join(' ')

  const deviceProperties: Dict = {}
  if (plan.igPlatformId) {
    deviceProperties['PciRoot(0x0)/Pci(0x2,0x0)'] = {
      'AAPL,ig-platform-id': hexToLeData(plan.igPlatformId),
      'framebuffer-patch-enable': dataValue('01000000')
    }
  }

  const isAmd = /amd/i.test(input.profile.cpu.vendor)
  const config: Dict = {
    ACPI: {
      Add: input.ssdts.map((name) => ({
        Comment: `HackForge ${name}`,
        Enabled: true,
        Path: `${name}.aml`
      })),
      Delete: [],
      Patch: [],
      Quirks: {
        FadtEnableReset: false,
        NormalizeHeaders: false,
        RebaseRegions: false,
        ResetHwSig: false,
        ResetLogoStatus: true,
        SyncTableIds: false
      }
    },
    Booter: {
      MmioWhitelist: [],
      Patch: [],
      Quirks: { ...plan.booterQuirks, ...(overrides?.booterQuirks ?? {}) }
    },
    DeviceProperties: {
      Add: deviceProperties,
      Delete: {}
    },
    Kernel: {
      Add: kexts.map(convertKext),
      Block: [],
      Emulate: {
        Cpuid1Data: isAmd ? dataValue('') : dataValue('00000000000000000000000000000000'),
        Cpuid1Mask: isAmd ? dataValue('') : dataValue('00000000000000000000000000000000'),
        DummyPowerManagement: isAmd,
        MaxKernel: '',
        MinKernel: ''
      },
      Force: [],
      Patch: input.kernelPatches ?? [],
      Quirks: { ...plan.kernelQuirks, ...(overrides?.kernelQuirks ?? {}) },
      Scheme: {
        CustomKernel: false,
        FuzzyMatch: true,
        KernelArch: 'Auto',
        KernelCache: 'Auto'
      }
    },
    Misc: {
      BlessOverride: [],
      Boot: {
        ConsoleAttributes: 0,
        HibernateMode: 'None',
        HibernateSkipsPicker: false,
        HideAuxiliary: true,
        InstanceIdentifier: '',
        LauncherOption: 'Disabled',
        LauncherPath: 'Default',
        PickerAttributes: 17,
        PickerAudioAssist: false,
        PickerMode: 'Builtin',
        PickerVariant: 'Auto',
        PollAppleHotKeys: true,
        ShowPicker: true,
        TakeoffDelay: 0,
        Timeout: 5
      },
      Debug: {
        AppleDebug: true,
        // Salva panic-AAAA-MM-GG-HHMMSS.txt nella radice della partizione EFI.
        ApplePanic: true,
        DisableWatchDog: true,
        DisplayDelay: 0,
        DisplayLevel: 2147483650,
        LogModules: '*',
        SysReport: false,
        // 0x01 log + 0x02 console + 0x40 log su file (opencore-*.txt nella ESP).
        Target: 67
      },
      Entries: [],
      Security: {
        AllowSetDefault: false,
        ApECID: 0,
        AuthRestart: false,
        BlacklistAppleUpdate: true,
        DmgLoading: 'Signed',
        EnablePassword: false,
        ExposeSensitiveData: 6,
        HaltLevel: 2147483648,
        PasswordHash: dataValue(''),
        PasswordSalt: dataValue(''),
        ScanPolicy: 0,
        SecureBootModel: 'Default',
        Vault: 'Optional'
      },
      Serial: {
        Init: false,
        Override: false
      },
      Tools: input.tools.map((name) => ({
        Arguments: '',
        Auxiliary: true,
        Comment: 'Shell UEFI per diagnostica',
        Enabled: true,
        Flavour: 'OpenShell:UEFIShell:Shell',
        FullNvramAccess: false,
        Name: 'OpenShell',
        Path: name,
        RealPath: false,
        TextMode: false
      }))
    },
    NVRAM: {
      Add: {
        '4D1EDE05-38C7-4A6A-9CC6-4BCCA8B38C14': {
          DefaultBackgroundColor: dataValue('00000000')
        },
        '7C436110-AB2A-4BBB-A880-FE41995C9F82': {
          'boot-args': bootArgs,
          'csr-active-config': dataValue('00000000'),
          'prev-lang:kbd': dataValue('69742D49543A30'),
          'run-efi-updater': 'No',
          SystemAudioVolume: dataValue('46')
        }
      },
      Delete: {
        '7C436110-AB2A-4BBB-A880-FE41995C9F82': ['boot-args']
      },
      LegacyOverwrite: false,
      LegacySchema: {
        '7C436110-AB2A-4BBB-A880-FE41995C9F82': [
          'EFILoginHiDPI',
          'EFIBluetoothDelay',
          'LocationServicesEnabled',
          'SystemAudioVolume',
          'SystemAudioVolumeDB',
          'SystemAudioVolumeSaved',
          'bluetoothActiveControllerInfo',
          'bluetoothInternalControllerInfo',
          'flagstate',
          'fmm-computer-name',
          'fmm-mobileme-token-FMM',
          'fmm-mobileme-token-FMM-BridgeHasAccount',
          'nvda_drv',
          'prev-lang:kbd',
          'backlight-level',
          'BootCampHD'
        ],
        '8BE4DF61-93CA-11D2-AA0D-00E098032B8C': ['Boot0080', 'Boot0081', 'Boot0082', 'BootNext', 'BootOrder']
      },
      WriteFlash: true
    },
    PlatformInfo: {
      Automatic: true,
      CustomMemory: false,
      Generic: {
        AdviseFeatures: false,
        MLB: input.serial.mlb,
        MaxBIOSVersion: false,
        ProcessorType: 0,
        ROM: dataValue(randomHex(6)),
        SpoofVendor: true,
        SystemMemoryStatus: 'Auto',
        SystemProductName: input.serial.model,
        SystemSerialNumber: input.serial.serial,
        SystemUUID: input.serial.uuid
      },
      UpdateDataHub: true,
      UpdateNVRAM: true,
      UpdateSMBIOS: true,
      UpdateSMBIOSMode: 'Create',
      UseRawUuidEncoding: false
    },
    UEFI: {
      AppleInput: {
        AppleEvent: 'Builtin',
        CustomDelays: false,
        GraphicsInputMirroring: true,
        KeyInitialDelay: 50,
        KeySubsequentDelay: 5,
        PointerDwellClickTimeout: 0,
        PointerDwellDoubleClickTimeout: 0,
        PointerDwellRadius: 0,
        PointerPollMask: -1,
        PointerPollMax: 80,
        PointerPollMin: 10,
        PointerSpeedDiv: 1,
        PointerSpeedMul: 1
      },
      APFS: {
        EnableJumpstart: true,
        GlobalConnect: false,
        HideVerbose: true,
        JumpstartHotPlug: false,
        MinDate: 0,
        MinVersion: 0
      },
      Audio: {
        AudioCodec: 0,
        AudioDevice: 'PciRoot(0x0)/Pci(0x1b,0x0)',
        AudioOutMask: 1,
        AudioSupport: false,
        DisconnectHda: false,
        MaximumGain: -15,
        MinimumAssistGain: -30,
        MinimumAudibleGain: -55,
        PlayChime: 'Auto',
        ResetTrafficClass: false,
        SetupDelay: 0
      },
      ConnectDrivers: true,
      Drivers: input.drivers.map(driverEntry),
      Input: {
        KeyFiltering: false,
        KeyForgetThreshold: 5,
        KeySupport: true,
        KeySupportMode: 'Auto',
        KeySwap: false,
        PointerSupport: false,
        PointerSupportMode: 'ASUS',
        TimerResolution: 50000
      },
      Output: {
        ClearScreenOnModeSwitch: false,
        ConsoleFont: '',
        ConsoleMode: '',
        DirectGopRendering: false,
        ForceResolution: false,
        GopBurstMode: false,
        GopPassThrough: 'Disabled',
        IgnoreTextInGraphics: false,
        InitialMode: 'Auto',
        ProvideConsoleGop: true,
        ReconnectGraphicsOnConnect: false,
        ReconnectOnResChange: false,
        ReplaceTabWithSpace: false,
        Resolution: 'Max',
        SanitiseClearScreen: false,
        TextRenderer: 'BuiltinGraphics',
        UIScale: 0,
        UgaPassThrough: false
      },
      ProtocolOverrides: {
        AppleAudio: false,
        AppleBootPolicy: false,
        AppleDebugLog: false,
        AppleEg2Info: false,
        AppleFramebufferInfo: false,
        AppleImageConversion: false,
        AppleImg4Verification: false,
        AppleKeyMap: false,
        AppleRtcRam: false,
        AppleSecureBoot: false,
        AppleSmcIo: false,
        AppleUserInterfaceTheme: false,
        DataHub: false,
        DeviceProperties: false,
        FirmwareVolume: true,
        HashServices: false,
        OSInfo: false,
        PciIo: false,
        UnicodeCollation: false
      },
      Quirks: {
        ActivateHpetSupport: false,
        DisableSecurityPolicy: false,
        EnableVectorAcceleration: true,
        EnableVmx: false,
        ExitBootServicesDelay: 0,
        ForceOcWriteFlash: false,
        ForgeUefiSupport: false,
        IgnoreInvalidFlexRatio: false,
        ReleaseUsbOwnership: false,
        ReloadOptionRoms: false,
        RequestBootVarRouting: true,
        ResizeGpuBars: -1,
        ResizeUsePciRbIo: false,
        ShimRetainProtocol: false,
        TscSyncTimeout: 0,
        UnblockFsConnect: false
      },
      Unload: [],
      ReservedMemory: []
    }
  }

  if (laptop) notes.push('Portatile: verifica il layout audio (alcid) e la mappatura USB dopo l’installazione.')
  notes.push(`config.plist generato per OpenCore ${input.openCoreVersion} su ${plan.name}.`)

  return { config, bootArgs, notes }
}

export function randomHex(bytes: number): string {
  const array = new Uint8Array(bytes)
  for (let index = 0; index < bytes; index += 1) array[index] = Math.floor(Math.random() * 256)
  return [...array].map((value) => value.toString(16).padStart(2, '0')).join('').toUpperCase()
}

export function randomSerial(length = 12): string {
  const alphabet = 'CDFGHJKLMNPQRSTVWXYZ0123456789'
  let out = ''
  for (let index = 0; index < length; index += 1) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)]
  }
  return out
}

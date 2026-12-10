import { useCallback, useEffect, useMemo, useState } from 'react'
import type {
  AiInsight,
  AnalysisResult,
  BuildProgress,
  BuildRecord,
  BuildResult,
  CompatReport,
  DriveInfo,
  EnvInfo,
  HardwareProfile,
  InstallerEngine,
  InstallerEnv,
  InstallerProgress,
  InstallerResult,
  MachineRecord,
  PanicScanResult,
  PartitionPlan,
  VersionOption
} from '../shared/types'
import { api } from './api'
import { DEFAULT_OPTIONS, cleanError, toPartitionOptions, type WizardOptions } from './wizard'
import { StepAnalyze } from './components/StepAnalyze'
import { StepPartition } from './components/StepPartition'
import { StepVersion } from './components/StepVersion'
import { StepCompat } from './components/StepCompat'
import { StepInstaller } from './components/StepInstaller'
import { StepBuild } from './components/StepBuild'
import { StepFinish } from './components/StepFinish'
import { Archive } from './components/Archive'
import { Diagnostics } from './components/Diagnostics'
import { Badge } from './components/ui'

const STEPS = [
  { name: 'Analisi macchina', meta: 'hardware e firmware' },
  { name: 'Disco e spazio', meta: 'partizioni e avvio' },
  { name: 'Versione macOS', meta: 'scelta compatibile' },
  { name: 'Compatibilità', meta: 'kext e avvisi' },
  { name: 'Installer macOS', meta: 'gibMacOS o macrecovery' },
  { name: 'EFI OpenCore', meta: 'download e verifica' },
  { name: 'Istruzioni', meta: 'chiavetta e comandi' }
]

const OS_LABEL: Record<string, string> = {
  linux: 'Linux',
  windows: 'Windows',
  macos: 'macOS',
  unknown: 'sconosciuto'
}

export function App(): JSX.Element {
  const [step, setStep] = useState(0)
  const [view, setView] = useState<'wizard' | 'archive' | 'diagnostics'>('wizard')
  const [env, setEnv] = useState<EnvInfo | null>(null)
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null)
  const [profile, setProfile] = useState<HardwareProfile | null>(null)
  const [drives, setDrives] = useState<DriveInfo[]>([])
  const [versions, setVersions] = useState<VersionOption[]>([])
  const [versionId, setVersionId] = useState('')
  const [report, setReport] = useState<CompatReport | null>(null)
  const [options, setOptions] = useState<WizardOptions>(DEFAULT_OPTIONS)
  const [plan, setPlan] = useState<PartitionPlan | null>(null)
  const [installerEnv, setInstallerEnv] = useState<InstallerEnv | null>(null)
  const [installerEngine, setInstallerEngine] = useState<InstallerEngine>('macrecovery')
  const [installerResult, setInstallerResult] = useState<InstallerResult | null>(null)
  const [installerProgress, setInstallerProgress] = useState<InstallerProgress[]>([])
  const [installerBusy, setInstallerBusy] = useState(false)
  const [progress, setProgress] = useState<BuildProgress[]>([])
  const [buildResult, setBuildResult] = useState<BuildResult | null>(null)
  const [instructions, setInstructions] = useState('')
  const [loadingInstructions, setLoadingInstructions] = useState(false)
  const [copied, setCopied] = useState(false)
  const [advice, setAdvice] = useState<AiInsight | null>(null)
  const [question, setQuestion] = useState('')
  const [allowPartial, setAllowPartial] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [machines, setMachines] = useState<MachineRecord[]>([])
  const [selectedMachine, setSelectedMachine] = useState<string | null>(null)
  const [machineDetail, setMachineDetail] = useState<{ machine: MachineRecord; builds: BuildRecord[] } | null>(null)
  const [panicScan, setPanicScan] = useState<PanicScanResult | null>(null)
  const [panicBusy, setPanicBusy] = useState(false)
  const [panicRebuildBusy, setPanicRebuildBusy] = useState(false)
  const [panicRebuild, setPanicRebuild] = useState<BuildResult | null>(null)

  const building = busy === 'build'

  const refreshHistory = useCallback(async (): Promise<void> => {
    try {
      setMachines(await api.history())
    } catch (historyError) {
      setError(cleanError(historyError))
    }
  }, [])

  useEffect(() => {
    void (async () => {
      try {
        const environment = await api.env()
        setEnv(environment)
      } catch (envError) {
        setError(cleanError(envError))
      }
      try {
        setInstallerEnv(await api.installerEnv())
      } catch {
        // Il passo installer resta opzionale: senza env la GUI spiega cosa manca.
      }
      await refreshHistory()
    })()
  }, [refreshHistory])

  useEffect(() => {
    const unsubscribe = api.onProgress((event) => setProgress((previous) => [...previous, event]))
    return unsubscribe
  }, [])

  useEffect(() => {
    const unsubscribe = api.onInstallerProgress((event) =>
      setInstallerProgress((previous) => [...previous.slice(-300), event])
    )
    return unsubscribe
  }, [])

  // Meno azioni manuali: il piano si calcola appena il disco è noto.
  useEffect(() => {
    if (step !== 1 || !profile || plan || !options.targetDevice || busy) return
    void loadPlan()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, options.targetDevice, profile, plan])

  // La diagnostica parte da sola quando apri la sezione.
  useEffect(() => {
    if (view !== 'diagnostics' || panicScan || panicBusy) return
    void scanPanic()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, panicScan, panicBusy])

  useEffect(() => {
    if (!profile || !versionId) {
      setReport(null)
      return
    }
    let cancelled = false
    setAdvice(null)
    void api
      .evaluate({ profile, versionId, stage: 'pre-flight' })
      .then((next) => {
        if (!cancelled) setReport(next)
      })
      .catch((evaluationError) => setError(cleanError(evaluationError)))
    return () => {
      cancelled = true
    }
  }, [profile, versionId])

  useEffect(() => {
    if (step !== 6) return
    if (!buildResult?.instructionsPath) return
    if (instructions) return
    void (async () => {
      setLoadingInstructions(true)
      try {
        setInstructions(await api.readText(buildResult.instructionsPath!))
      } catch (readError) {
        setError(cleanError(readError))
      } finally {
        setLoadingInstructions(false)
      }
    })()
  }, [step, buildResult, instructions])

  const analyze = async (): Promise<void> => {
    setBusy('analyze')
    setError(null)
    setAdvice(null)
    try {
      const result = await api.analyze()
      setAnalysis(result)
      setProfile(result.profile)
      const [foundDrives, foundVersions] = await Promise.all([api.drives(), api.versions(result.profile)])
      setDrives(foundDrives)
      setVersions(foundVersions)
      const recommended = foundVersions.find((version) => version.recommended && version.supported)
      if (recommended) setVersionId(recommended.id)
      setOptions((previous) => ({
        ...previous,
        targetDevice:
          foundDrives.find((drive) => !drive.removable && drive.isSystem)?.device ??
          foundDrives.find((drive) => !drive.removable)?.device ??
          '',
        usbDevice: foundDrives.find((drive) => drive.removable)?.device ?? ''
      }))
      setPlan(null)
      setStep(1)
    } catch (analysisError) {
      setError(cleanError(analysisError))
    } finally {
      setBusy(null)
    }
  }

  const reloadDrives = async (): Promise<void> => {
    setBusy('drives')
    try {
      setDrives(await api.drives())
    } catch (driveError) {
      setError(cleanError(driveError))
    } finally {
      setBusy(null)
    }
  }

  const loadPlan = async (): Promise<void> => {
    if (!profile) return
    const partitionOptions = toPartitionOptions(drives, options)
    if (!partitionOptions) {
      setError('Seleziona un disco di destinazione prima di calcolare il piano.')
      return
    }
    setBusy('plan')
    setError(null)
    try {
      setPlan(await api.plan({ profile, options: partitionOptions }))
    } catch (planError) {
      setError(cleanError(planError))
    } finally {
      setBusy(null)
    }
  }

  const startInstaller = async (): Promise<void> => {
    if (!versionId || installerEngine === 'local') return
    setInstallerBusy(true)
    setError(null)
    setInstallerProgress([])
    setInstallerResult(null)
    try {
      setInstallerResult(
        await api.installerStart({ engine: installerEngine, macosVersionId: versionId, outputDir: '' })
      )
    } catch (installerError) {
      setError(cleanError(installerError))
    } finally {
      setInstallerBusy(false)
    }
  }

  const pickInstaller = async (): Promise<void> => {
    setInstallerBusy(true)
    setError(null)
    try {
      const picked = await api.installerPick()
      if (picked) {
        setInstallerResult(picked)
        setInstallerProgress([])
      }
    } catch (pickError) {
      setError(cleanError(pickError))
    } finally {
      setInstallerBusy(false)
    }
  }

  const cancelInstaller = async (): Promise<void> => {
    try {
      await api.installerCancel()
    } catch (installerError) {
      setError(cleanError(installerError))
    }
  }

  const askAdvice = async (): Promise<void> => {
    if (!profile || !report) return
    setBusy('ai')
    try {
      setAdvice(await api.advise({ profile, report, question: question.trim() || undefined }))
    } catch (aiError) {
      setError(cleanError(aiError))
    } finally {
      setBusy(null)
    }
  }

  // Flusso unico: analisi, piano, versione consigliata, valutazione e EFI con un clic.
  const runAll = async (): Promise<void> => {
    setBusy('auto')
    setError(null)
    setProgress([])
    setBuildResult(null)
    setInstructions('')
    try {
      const result = await api.analyze()
      setAnalysis(result)
      setProfile(result.profile)
      const [foundDrives, foundVersions] = await Promise.all([api.drives(), api.versions(result.profile)])
      setDrives(foundDrives)
      setVersions(foundVersions)
      const recommended =
        foundVersions.find((version) => version.recommended && version.supported) ??
        foundVersions.find((version) => version.supported)
      if (!recommended) throw new Error('Nessuna versione di macOS installabile su questa macchina.')
      setVersionId(recommended.id)
      const autoOptions: WizardOptions = {
        ...options,
        targetDevice:
          foundDrives.find((drive) => !drive.removable && drive.isSystem)?.device ??
          foundDrives.find((drive) => !drive.removable)?.device ??
          '',
        usbDevice: foundDrives.find((drive) => drive.removable)?.device ?? ''
      }
      setOptions(autoOptions)
      setPlan(null)
      const partitionOptions = toPartitionOptions(foundDrives, autoOptions)
      if (partitionOptions) {
        try {
          setPlan(await api.plan({ profile: result.profile, options: partitionOptions }))
        } catch {
          // Il piano resta ricalcolabile dal passo 02 e non blocca la EFI.
        }
      }
      const evaluation = await api.evaluate({
        profile: result.profile,
        versionId: recommended.id,
        stage: 'pre-flight'
      })
      setReport(evaluation)
      if (evaluation.blockers > 0) {
        setStep(3)
        setError(
          `${evaluation.blockers} incompatibilità bloccanti: controlla il passo 04 e attiva la deroga per proseguire.`
        )
        return
      }
      setBusy('build')
      const built = await api.build({
        profile: result.profile,
        macosVersionId: recommended.id,
        workspaceDir: '',
        usbDevice: autoOptions.usbDevice || null,
        allowPartial,
        installer: null
      })
      setBuildResult(built)
      if (built.instructionsPath) {
        setLoadingInstructions(true)
        try {
          setInstructions(await api.readText(built.instructionsPath))
        } finally {
          setLoadingInstructions(false)
        }
      }
      setStep(6)
      await refreshHistory()
    } catch (autoError) {
      setError(cleanError(autoError))
    } finally {
      setBusy(null)
    }
  }

  const startBuild = async (): Promise<void> => {
    if (!profile || !versionId) return
    setBusy('build')
    setError(null)
    setProgress([])
    setBuildResult(null)
    setInstructions('')
    try {
      const result = await api.build({
        profile,
        macosVersionId: versionId,
        workspaceDir: '',
        usbDevice: options.usbDevice || null,
        usbScript: plan?.usbScript,
        allowPartial,
        installer:
          installerResult?.ok
            ? {
                engine: installerResult.engine,
                outputDir: installerResult.outputDir,
                recoveryDir: installerResult.recoveryDir,
                localPath: installerResult.localPath ?? null,
                detectedVersion: installerResult.detectedVersion ?? null,
                artifacts: installerResult.artifacts.map((artifact) => artifact.name)
              }
            : null
      })
      setBuildResult(result)
      if (result.instructionsPath) {
        setLoadingInstructions(true)
        try {
          setInstructions(await api.readText(result.instructionsPath))
        } finally {
          setLoadingInstructions(false)
        }
      }
      setStep(6)
      await refreshHistory()
    } catch (buildError) {
      setError(cleanError(buildError))
    } finally {
      setBusy(null)
    }
  }

  const scanPanic = async (): Promise<void> => {
    setPanicBusy(true)
    setError(null)
    setPanicRebuild(null)
    try {
      setPanicScan(await api.panicScan())
    } catch (scanError) {
      setError(cleanError(scanError))
    } finally {
      setPanicBusy(false)
    }
  }

  const rebuildFromPanic = async (): Promise<void> => {
    if (!profile || !versionId) return
    setPanicRebuildBusy(true)
    setError(null)
    try {
      const result = await api.build({
        profile,
        macosVersionId: versionId,
        workspaceDir: '',
        usbDevice: options.usbDevice || null,
        usbScript: plan?.usbScript,
        allowPartial: true,
        installer:
          installerResult?.ok
            ? {
                engine: installerResult.engine,
                outputDir: installerResult.outputDir,
                recoveryDir: installerResult.recoveryDir,
                localPath: installerResult.localPath ?? null,
                detectedVersion: installerResult.detectedVersion ?? null,
                artifacts: installerResult.artifacts.map((artifact) => artifact.name)
              }
            : null,
        overrides: panicScan?.overrides ?? null
      })
      setPanicRebuild(result)
      setBuildResult(result)
      setInstructions(result.instructionsPath ? await api.readText(result.instructionsPath) : '')
      await refreshHistory()
    } catch (rebuildError) {
      setError(cleanError(rebuildError))
    } finally {
      setPanicRebuildBusy(false)
    }
  }

  const openArchive = async (): Promise<void> => {
    setView('archive')
    setMachineDetail(null)
    setSelectedMachine(null)
    await refreshHistory()
  }

  const selectMachine = async (id: string): Promise<void> => {
    setSelectedMachine(id)
    setBusy('machine')
    try {
      setMachineDetail(await api.machine(id))
    } catch (machineError) {
      setError(cleanError(machineError))
    } finally {
      setBusy(null)
    }
  }

  const reuse = async (buildId: string): Promise<void> => {
    setBusy('reuse')
    setError(null)
    try {
      const result = await api.reuse({ buildId, workspaceDir: '' })
      setBuildResult(result)
      setInstallerResult(null)
      setInstallerProgress([])
      setInstructions(result.instructionsPath ? await api.readText(result.instructionsPath) : '')
      setView('wizard')
      setStep(6)
      await refreshHistory()
    } catch (reuseError) {
      setError(cleanError(reuseError))
    } finally {
      setBusy(null)
    }
  }

  const copyInstructions = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(instructions)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2200)
    } catch {
      setError('Copia non riuscita: apri il file e copia manualmente.')
    }
  }

  const canEnter = useCallback(
    (index: number): boolean => {
      if (index === 0) return true
      if (!profile) return false
      if (index === 1) return true
      if (index === 2) return versions.length > 0
      if (index === 3) return Boolean(versionId)
      if (index === 4) return Boolean(versionId)
      if (index === 5) return Boolean(versionId)
      if (index === 6) return Boolean(buildResult)
      return false
    },
    [profile, versions.length, versionId, buildResult]
  )

  const recommendedName = useMemo(
    () => versions.find((version) => version.id === versionId)?.name ?? '',
    [versions, versionId]
  )

  const stepMeta = useMemo(() => {
    switch (step) {
      case 0:
        return profile ? profile.cpu.model : 'hardware'
      case 1:
        return `${options.macosSizeGb} GB · ${options.bootMode}`
      case 2:
        return recommendedName || 'da scegliere'
      case 3:
        return report ? `${report.blockers} bloccanti · ${report.warnings} avvisi` : 'in attesa'
      case 4:
        return installerResult?.ok
          ? installerResult.engine === 'macrecovery'
            ? 'recovery pronto'
            : 'installer pronto'
          : 'opzionale'
      case 5:
        return buildResult ? (buildResult.ok ? 'verificata' : 'con avvisi') : 'da preparare'
      default:
        return 'istruzioni.txt'
    }
  }, [step, profile, options, recommendedName, report, buildResult, installerResult])

  const footerHint = useMemo(() => {
    if (view === 'diagnostics') return 'I log restano sulla EFI: inserisci la chiavetta e cerca il panic più recente.'
    if (view === 'archive') return 'Storico locale: la configurazione di ogni macchina resta disponibile.'
    switch (step) {
      case 0:
        return 'Solo lettura: l’analisi non modifica il sistema.'
      case 1:
        return 'Nessun comando viene eseguito: il piano mostra cosa fare.'
      case 2:
        return 'Le versioni con incompatibilità bloccanti non sono selezionabili.'
      case 3:
        return 'Controlla i componenti segnalati prima di costruire la EFI.'
      case 4:
        return 'Download Apple in locale con macrecovery o gibMacOS: puoi anche saltarlo.'
      case 5:
        return 'Servono connessione internet e qualche minuto per i download.'
      default:
        return 'Conserva istruzioni.txt: contiene seriale SMBIOS e comandi per il disco.'
    }
  }, [view, step])

  const goNext = (): void => {
    if (view !== 'wizard') {
      setView('wizard')
      return
    }
    if (step === 0 && !profile) {
      void analyze()
      return
    }
    if (step === 1 && !plan) {
      void loadPlan()
      return
    }
    if (step === 4) {
      setStep(5)
      return
    }
    if (step === 5) {
      if (buildResult) setStep(6)
      else void startBuild()
      return
    }
    if (step === 6) {
      void openArchive()
      return
    }
    if (step === 3 && report?.blockers && !allowPartial) {
      setError('Ci sono incompatibilità bloccanti: abilita la deroga oppure scegli un’altra versione.')
      return
    }
    setStep((current) => Math.min(5, current + 1))
  }

  const goBack = (): void => {
    if (view !== 'wizard') {
      setView('wizard')
      return
    }
    setStep((current) => Math.max(0, current - 1))
  }

  const nextLabel = (() => {
    if (view !== 'wizard') return 'Torna alla procedura'
    if (step === 0) return profile ? 'Continua' : 'Analizza la macchina'
    if (step === 1) return plan ? 'Continua' : 'Calcola il piano'
    if (step === 2) return 'Controlla la compatibilità'
    if (step === 3) return report?.blockers ? 'Continua con la deroga' : 'Vai all’installer'
    if (step === 4) return installerResult?.ok ? 'Continua' : 'Continua senza installer'
    if (step === 5) return buildResult ? 'Vai alle istruzioni' : 'Prepara la EFI'
    return 'Vai all’archivio'
  })()

  const nextDisabled =
    view !== 'wizard'
      ? false
      : building ||
        installerBusy ||
        busy === 'analyze' ||
        busy === 'plan' ||
        (step === 1 && !options.targetDevice) ||
        (step === 2 && !versionId) ||
        (step === 3 && Boolean(report?.blockers) && !allowPartial)

  return (
    <div className="app">
      <aside className="rail">
        <div className="brand">
          <div className="brand-mark">HF</div>
          <div>
            <div className="brand-name">HackForge</div>
            <div className="brand-sub">OpenCore builder</div>
          </div>
        </div>

        <nav className="rail-steps" aria-label="Passaggi">
          {STEPS.map((item, index) => {
            const locked = !canEnter(index)
            return (
              <button
                key={item.name}
                className="step"
                data-active={view === 'wizard' && step === index}
                data-locked={locked}
                disabled={locked}
                onClick={() => {
                  setView('wizard')
                  setStep(index)
                }}
              >
                <span className="step-idx">{String(index + 1).padStart(2, '0')}</span>
                <span>
                  <span className="step-name">{item.name}</span>
                  <span className="step-meta" style={{ display: 'block' }}>
                    {step === index && view === 'wizard' ? stepMeta : item.meta}
                  </span>
                </span>
              </button>
            )
          })}
        </nav>

        <div className="rail-foot">
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setView('diagnostics')
              setPanicRebuild(null)
            }}
          >
            Diagnostica panic
          </button>
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => {
              void openArchive()
            }}
          >
            Archivio macchine
          </button>
          {profile && (
            <div className="rail-chip">
              fingerprint
              <br />
              {profile.fingerprint.slice(0, 20)}
            </div>
          )}
          <div className="rail-chip" style={{ borderTop: 'none', paddingTop: 0 }}>
            v{env?.appVersion ?? '0.1.0'} · dati locali
          </div>
        </div>
      </aside>

      <main className="main">
        <div className="topline">
          <div className="crumbs">
            <b>HackForge</b>
            <span>/</span>
            <span>
            {view === 'archive' ? 'archivio' : view === 'diagnostics' ? 'diagnostica' : `passo ${String(step + 1).padStart(2, '0')}`}
          </span>
          </div>
          <div className="env">
            <Badge tone="neutral">{OS_LABEL[env?.hostOs ?? 'unknown'] ?? 'sistema'}</Badge>
            <Badge tone={env?.ollama.available ? 'ok' : 'neutral'}>
              <span className={`dot ${env?.ollama.available ? 'on' : 'off'}`} />
              AI locale {env?.ollama.available ? env.ollama.model : 'off'}
            </Badge>
          </div>
        </div>

        {error && (
          <div className="alert" style={{ marginBottom: 18 }} role="alert">
            {error}
          </div>
        )}

        {view === 'diagnostics' ? (
          <Diagnostics
            scan={panicScan}
            busy={panicBusy}
            rebuildBusy={panicRebuildBusy}
            rebuild={panicRebuild}
            canRebuild={Boolean(profile && versionId)}
            onScan={() => void scanPanic()}
            onRebuild={() => void rebuildFromPanic()}
            onOpenEfi={() => {
              if (panicRebuild?.efiPath) void api.openPath(panicRebuild.efiPath)
            }}
          />
        ) : view === 'archive' ? (
          <Archive
            machines={machines}
            selectedId={selectedMachine}
            detail={machineDetail}
            busy={busy === 'machine' || busy === 'reuse'}
            onSelect={(id) => {
              void selectMachine(id)
            }}
            onReuse={(id) => {
              void reuse(id)
            }}
            onOpen={(path) => {
              void api.openPath(path)
            }}
          />
        ) : (
          <div className="fade" key={step}>
            {step === 0 && (
              <StepAnalyze env={env} analysis={analysis} busy={busy === 'analyze'} onAnalyze={() => void analyze()} />
            )}

            {step === 1 && profile && (
              <StepPartition
                profile={profile}
                drives={drives}
                options={options}
                plan={plan}
                busy={busy === 'drives' || busy === 'plan'}
                onOptions={(patch) => setOptions((previous) => ({ ...previous, ...patch }))}
                onReload={() => void reloadDrives()}
                onPlan={() => void loadPlan()}
              />
            )}

            {step === 2 && profile && (
              <StepVersion
                profile={profile}
                versions={versions}
                selectedId={versionId}
                onSelect={(id) => {
                  setVersionId(id)
                  setInstallerResult(null)
                  setInstallerProgress([])
                }}
              />
            )}

            {step === 3 &&
              (report ? (
                <StepCompat
                  report={report}
                  advice={advice}
                  aiBusy={busy === 'ai'}
                  question={question}
                  allowPartial={allowPartial}
                  onQuestion={setQuestion}
                  onAdvise={() => void askAdvice()}
                  onAllowPartial={setAllowPartial}
                />
              ) : (
                <div className="empty">
                  <div className="empty-title">Valutazione in corso…</div>
                </div>
              ))}

            {step === 4 && profile && (
              <StepInstaller
                env={installerEnv}
                versionName={recommendedName || 'macOS'}
                versionId={versionId}
                engine={installerEngine}
                result={installerResult}
                progress={installerProgress}
                busy={installerBusy}
                onEngine={(engine) => {
                  setInstallerEngine(engine)
                  setInstallerResult(null)
                  setInstallerProgress([])
                }}
                onStart={() => void startInstaller()}
                onPick={() => void pickInstaller()}
                onCancel={() => void cancelInstaller()}
                onOpenFolder={() => {
                  if (installerResult) void api.openPath(installerResult.recoveryDir ?? installerResult.outputDir)
                }}
              />
            )}

            {step === 5 && profile && (
              <StepBuild
                profile={profile}
                versionName={recommendedName || 'macOS'}
                installerName={
                  installerResult?.ok
                    ? installerResult.engine === 'macrecovery'
                      ? 'recovery Apple'
                      : 'installer completo'
                    : null
                }
                result={buildResult}
                progress={progress}
                building={building}
                onBuild={() => void startBuild()}
                onOpenFolder={() => {
                  if (buildResult?.efiPath) void api.openPath(buildResult.efiPath)
                }}
                onShowInstructions={() => setStep(6)}
              />
            )}

            {step === 6 && buildResult && (
              <div className="review-strip">
                <Badge tone={buildResult.ok ? 'ok' : 'warn'}>{buildResult.ok ? 'EFI pronta' : 'EFI con avvisi'}</Badge>
                <span>
                  {buildResult.macosName} · {buildResult.kexts.length} kext ·{' '}
                  {buildResult.checks.filter((check) => check.status === 'pass').length}/{buildResult.checks.length} controlli superati
                  {buildResult.openCoreVersion ? ` · OpenCore ${buildResult.openCoreVersion}` : ''}
                </span>
                <span className="review-strip-path">{buildResult.efiPath}</span>
              </div>
            )}

            {step === 6 && buildResult && (
              <StepFinish
                result={buildResult}
                installer={installerResult}
                instructions={instructions}
                loading={loadingInstructions}
                copied={copied}
                onCopy={() => void copyInstructions()}
                onOpenFolder={() => {
                  const efiPath = buildResult.efiPath
                  if (!efiPath) return
                  const workspace = efiPath.replace(/[\\/]+EFI[\\/]?$/i, '')
                  void api.openPath(workspace || efiPath)
                }}
                onOpenInstructions={() => {
                  if (buildResult.instructionsPath) void api.openPath(buildResult.instructionsPath)
                }}
              />
            )}

            {step === 6 && !buildResult && (
              <div className="empty">
                <div className="empty-title">Nessuna EFI preparata</div>
                <div className="empty-body">Torna al passo 06 e avvia la preparazione.</div>
              </div>
            )}
          </div>
        )}
      </main>

      <footer className="footerbar">
        <div className="footer-hint">{footerHint}</div>
        <div className="footer-actions">
          <button className="btn btn-ghost" onClick={goBack} disabled={view === 'wizard' && step === 0}>
            Indietro
          </button>
          <button
            className={view === 'wizard' && step === 0 ? 'btn btn-ghost' : 'btn btn-primary'}
            onClick={goNext}
            disabled={nextDisabled}
          >
            {nextLabel}
          </button>
          {view === 'wizard' && step === 0 && (
            <button className="btn btn-primary" onClick={() => void runAll()} disabled={busy === 'auto' || building}>
              {busy === 'auto' || building ? 'Preparo tutto…' : 'Prepara tutto'}
            </button>
          )}
        </div>
      </footer>
    </div>
  )
}

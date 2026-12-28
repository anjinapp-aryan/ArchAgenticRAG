"use client"

import { useEffect, useRef, useState } from "react"
import { usePathname, useRouter, useSearchParams } from "next/navigation"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useEmbeddingWorker } from "@/app/hooks/useEmbeddingWorker"
import { useEmbeddingStore } from "@/app/stores/experiment/embedding-store"
import { useTextSplittingStore } from "@/app/stores/experiment/text-splitting-store"
import { TextSplittingTab } from "./text-splitting-tab"
import { EmbeddingTab } from "./embedding-tab"
import { SemanticSearchTab } from "./semantic-search-tab"
import { GenerationTab } from "./generation-tab"
import { PipelineSimulatorTab } from "./pipeline-simulator-tab"

const experimentSteps = [
  "simulator",
  "text-splitting",
  "embedding",
  "semantic-search",
  "generation",
] as const

type ExperimentStep = (typeof experimentSteps)[number]

const isExperimentStep = (step: string | null): step is ExperimentStep => {
  return experimentSteps.includes(step as ExperimentStep)
}

/** The embedding model is a browser download, so it loads only from this stage on. */
const stepsUsingModel: readonly ExperimentStep[] = [
  "embedding",
  "semantic-search",
  "generation",
]

export function ExperimentContent() {
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const requestedStep = searchParams.get("step")
  const activeStep = isExperimentStep(requestedStep)
    ? requestedStep
    : "simulator"
  const { blocks } = useTextSplittingStore()
  const {
    model,
    question,
    questionEmbedding,
    blocksEmbedding,
    blocksEmbeddingTexts,
    similarities,
    recalculateSimilarities,
  } = useEmbeddingStore()

  const [modelRequested, setModelRequested] = useState(false)
  const wantsModel = stepsUsingModel.includes(activeStep)
  useEffect(() => {
    if (wantsModel) setModelRequested(true)
  }, [wantsModel])
  const embeddingWorker = useEmbeddingWorker({
    blocks,
    model,
    enabled: modelRequested || wantsModel,
  })

  useEffect(() => {
    if (questionEmbedding.length > 0 && blocksEmbedding.length > 0) {
      recalculateSimilarities()
    }
  }, [questionEmbedding, blocksEmbedding, recalculateSimilarities])

  const handleStepChange = (nextStep: string) => {
    if (!isExperimentStep(nextStep)) {
      return
    }

    const params = new URLSearchParams(searchParams.toString())
    params.set("step", nextStep)
    router.replace(`${pathname}?${params.toString()}`, { scroll: false })
  }

  // Vectors count only when computed from exactly the current chunks.
  const hasCurrentVectors =
    blocks.length > 0 &&
    blocksEmbeddingTexts.length === blocks.length &&
    blocks.every((block, index) => block.text === blocksEmbeddingTexts[index])

  const stages: {
    value: ExperimentStep
    label: string
    status: string
  }[] = [
    { value: "simulator", label: "Pipeline simulator", status: "Standalone overview" },
    {
      value: "text-splitting",
      label: "Text splitting",
      status:
        blocks.length > 0
          ? `${blocks.length} ${blocks.length === 1 ? "chunk" : "chunks"}`
          : "No chunks yet",
    },
    {
      value: "embedding",
      label: "Embedding",
      status: hasCurrentVectors
        ? "Vectors ready"
        : blocks.length > 0
          ? "Vectors pending"
          : "Needs chunks",
    },
    {
      value: "semantic-search",
      label: "Semantic search",
      status:
        similarities.length > 0
          ? "Matches ready"
          : hasCurrentVectors
            ? "Ask a question"
            : "Needs vectors",
    },
    {
      value: "generation",
      label: "Generation",
      status:
        similarities.length > 0 && question
          ? "Ready"
          : "Needs matches",
    },
  ]

  const listRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // On narrow screens the list scrolls sideways; keep the current stage in view.
    const current = listRef.current?.querySelector<HTMLElement>(
      '[role="tab"][data-state="active"]'
    )
    current?.scrollIntoView?.({ block: "nearest", inline: "center" })
  }, [activeStep])

  return (
    <Tabs value={activeStep} onValueChange={handleStepChange} className="space-y-4">
      <TabsList
        ref={listRef}
        aria-label="Pipeline stages"
        className="flex h-auto w-full items-stretch justify-start gap-1 overflow-x-auto p-1"
      >
        {stages.map((stage, position) => (
          <TabsTrigger
            key={stage.value}
            value={stage.value}
            className="min-w-[9.5rem] flex-1 shrink-0 justify-start gap-3 px-3 py-2 text-left"
          >
            {position > 0 && (
              <span
                aria-hidden
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-current text-xs tabular-nums"
              >
                {position}
              </span>
            )}
            <span className="flex min-w-0 flex-col">
              <span className="truncate">{stage.label}</span>
              <span className="truncate text-xs font-normal text-subtle">
                {stage.status}
              </span>
            </span>
          </TabsTrigger>
        ))}
      </TabsList>

      <TabsContent value="simulator" forceMount>
        <PipelineSimulatorTab />
      </TabsContent>

      <TabsContent value="text-splitting" forceMount>
        <TextSplittingTab />
      </TabsContent>

      <TabsContent value="embedding" forceMount>
        <EmbeddingTab embeddingWorker={embeddingWorker} />
      </TabsContent>

      <TabsContent value="semantic-search" forceMount>
        <SemanticSearchTab embeddingWorker={embeddingWorker} />
      </TabsContent>

      <TabsContent value="generation" forceMount>
        <GenerationTab />
      </TabsContent>
    </Tabs>
  )
}

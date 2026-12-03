import { ClipboardCopy, LoaderCircle, Play } from "lucide-react"
import { resolveRange, type MrangeRange } from "@common/src/timeseries-mrange"
import {
  OUTLIERS,
  buildOutliersArgs,
  hasThreshold,
  validateOutliersCommand,
  type OutlierDirection,
  type OutlierEstimator,
  type OutlierMethod,
  type OutlierParams,
  type OutliersErrors,
  type RcfCutoff
} from "@common/src/timeseries-outliers"
import { formatCommandLine } from "@common/src/command-restrictions"
import { Button } from "../ui/button"
import { Input } from "../ui/input"
import { Select } from "../ui/select"
import { Field } from "../timeseries-query/field"
import { copyToClipboard } from "../timeseries-chart/copy-matcher"
import { RangeKeyInput } from "../range-view/range-key-input"
import type { KeyPickerSource } from "../range-view/key-picker-dialog"
import {
  anomaliesCommandKey,
  toOutliersCommand,
  type AnomaliesQuery,
  type AnomaliesRun
} from "@/state/valkey-features/anomalies/anomaliesSlice"

const METHOD_LABELS: Record<OutlierMethod, string> = {
  zscore: "Z-score",
  "modified-zscore": "Modified Z-score",
  "smoothed-zscore": "Smoothed Z-score",
  iqr: "IQR",
  mad: "MAD",
  "double-mad": "Double MAD",
  esd: "ESD",
  ewma: "EWMA",
  cusum: "CUSUM",
  rcf: "Random Cut Forest",
}

const ESTIMATOR_LABELS: Record<OutlierEstimator, string> = {
  invariant: "Invariant",
  simple: "Simple",
  "harrell-davis": "Harrell-Davis",
}

const DIRECTION_LABELS: Record<OutlierDirection, string> = {
  both: "Both",
  positive: "Above (positive)",
  negative: "Below (negative)",
}

const RCF_CUTOFF_LABELS: Record<RcfCutoff, string> = {
  threshold: "Threshold",
  contamination: "Contamination",
}

type TextParam =
  | "threshold" | "alpha" | "maxOutliers" | "lag" | "influence"
  | "numTrees" | "sampleSize" | "contamination" | "shingleSize" | "outputAfter" | "decay"

interface ParamInputProps {
  name: TextParam
  label: string
  params: OutlierParams
  errors: OutliersErrors
  setParams: (changes: Partial<OutlierParams>) => void
  placeholder: string | number
  title: string
  numeric?: boolean
  width?: string
}

// One typed option of the method. A blank field is not sent, so the placeholder shows the default.
function ParamInput({ name, label, params, errors, setParams, placeholder, title, numeric, width = "w-24" }: ParamInputProps) {
  return (
    <Field error={errors[name]} label={label}>
      <Input
        aria-invalid={errors[name] ? true : undefined}
        aria-label={label}
        className={`h-9 ${width} font-mono`}
        inputMode={numeric ? "numeric" : "decimal"}
        onChange={(e) => setParams({ [name]: e.currentTarget.value })}
        placeholder={String(placeholder)}
        title={title}
        value={params[name]}
      />
    </Field>
  )
}

interface MethodParamsProps {
  method: OutlierMethod
  params: OutlierParams
  errors: OutliersErrors
  setParams: (changes: Partial<OutlierParams>) => void
}

// The options of the chosen method, as TS.OUTLIERS takes them. CUSUM has none.
function MethodParams({ method, params, errors, setParams }: MethodParamsProps) {
  const shared = { params, errors, setParams }
  const { RCF } = OUTLIERS

  if (method === "esd") {
    return (
      <>
        <ParamInput
          {...shared}
          label="Alpha"
          name="alpha"
          placeholder={OUTLIERS.DEFAULT_ESD_ALPHA}
          title="Significance level of the test, between 0 and 1 (ALPHA); blank uses the default"
        />
        <ParamInput
          {...shared}
          label="Max outliers"
          name="maxOutliers"
          numeric
          placeholder="default"
          title={`Most anomalies the test looks for, 1 to ${OUTLIERS.MAX_ESD_OUTLIERS} (MAX_OUTLIERS); blank uses the server's default`}
          width="w-28"
        />
      </>
    )
  }

  if (method === "ewma") {
    return (
      <ParamInput
        {...shared}
        label="Alpha"
        name="alpha"
        placeholder={OUTLIERS.DEFAULT_EWMA_ALPHA}
        title="Smoothing factor of the moving average, above 0 and up to 1 (ALPHA); blank uses the default"
      />
    )
  }

  if (method === "rcf") {
    const contamination = params.rcfCutoff === "contamination"
    return (
      <>
        <ParamInput
          {...shared}
          label="Trees"
          name="numTrees"
          numeric
          placeholder={RCF.NUM_TREES.default}
          title={`Number of trees in the forest, ${RCF.NUM_TREES.min} to ${RCF.NUM_TREES.max} (NUM_TREES); blank uses the default`}
        />
        <ParamInput
          {...shared}
          label="Sample size"
          name="sampleSize"
          numeric
          placeholder={RCF.SAMPLE_SIZE.default}
          title={`Samples each tree keeps, ${RCF.SAMPLE_SIZE.min} to ${RCF.SAMPLE_SIZE.max} (SAMPLE_SIZE); blank uses the default`}
          width="w-28"
        />
        <Field label="Cutoff">
          <Select
            aria-label="RCF cutoff"
            className="h-9"
            onChange={(e) => setParams({ rcfCutoff: e.currentTarget.value as RcfCutoff })}
            title={"Flag samples whose forest score is past a number of standard deviations (THRESHOLD), "
              + "or the expected share of anomalies (CONTAMINATION)"}
            value={params.rcfCutoff}
          >
            {(["threshold", "contamination"] as const).map((c) => <option key={c} value={c}>{RCF_CUTOFF_LABELS[c]}</option>)}
          </Select>
        </Field>
        {contamination ? (
          <ParamInput
            {...shared}
            label="Contamination"
            name="contamination"
            placeholder="e.g. 0.05"
            title={`Share of the samples expected to be anomalies, above 0 and up to ${RCF.MAX_CONTAMINATION} (CONTAMINATION); required`}
            width="w-28"
          />
        ) : (
          <ParamInput
            {...shared}
            label="Threshold"
            name="threshold"
            placeholder={OUTLIERS.DEFAULT_THRESHOLD.rcf}
            title="How many standard deviations above the mean forest score a sample must be to count (THRESHOLD); blank uses the default"
          />
        )}
        <ParamInput
          {...shared}
          label="Shingle size"
          name="shingleSize"
          numeric
          placeholder={RCF.SHINGLE_SIZE.default}
          title={`Consecutive samples scored together, ${RCF.SHINGLE_SIZE.min} to ${RCF.SHINGLE_SIZE.max} and no more than the samples in the range (SHINGLE_SIZE); above 1 finds anomalies in the pattern rather than the value`}
          width="w-28"
        />
        <ParamInput
          {...shared}
          label="Warm-up"
          name="outputAfter"
          numeric
          placeholder="default"
          title="Samples the forest learns from before it flags any (OUTPUT_AFTER); blank uses the server's default"
        />
        <ParamInput
          {...shared}
          label="Decay"
          name="decay"
          placeholder="default"
          title="How quickly the forest forgets old samples, 0 to 1 (DECAY); blank uses the server's default"
        />
      </>
    )
  }

  if (!hasThreshold(method)) return null

  return (
    <>
      <ParamInput
        {...shared}
        label="Threshold"
        name="threshold"
        placeholder={OUTLIERS.DEFAULT_THRESHOLD[method]}
        title="How far from normal a sample must be to count (THRESHOLD); blank uses the default"
      />
      {method === "smoothed-zscore" && (
        <>
          <ParamInput
            {...shared}
            label="Lag"
            name="lag"
            numeric
            placeholder={OUTLIERS.DEFAULT_SMOOTHED_LAG}
            title="Samples in the moving window the mean and standard deviation are taken over (LAG); blank uses the default"
          />
          <ParamInput
            {...shared}
            label="Influence"
            name="influence"
            placeholder={OUTLIERS.DEFAULT_SMOOTHED_INFLUENCE}
            title="How much an anomaly moves the window, 0 to 1 (INFLUENCE); 0 leaves it out; blank uses the default"
          />
        </>
      )}
      {(method === "mad" || method === "double-mad") && (
        <Field label="Estimator">
          <Select
            aria-label="Estimator"
            className="h-9"
            onChange={(e) => setParams({ estimator: e.currentTarget.value as OutlierEstimator })}
            title="How the median and the median absolute deviation are estimated from the samples (ESTIMATOR)"
            value={params.estimator}
          >
            {OUTLIERS.ESTIMATORS.map((e) => <option key={e} value={e}>{ESTIMATOR_LABELS[e]}</option>)}
          </Select>
        </Field>
      )}
    </>
  )
}

interface AnomaliesQueryFormProps {
  query: AnomaliesQuery
  run: AnomaliesRun | null
  range: MrangeRange
  onChange: (changes: Partial<AnomaliesQuery>) => void
  onRun: () => void
  // Time-series keys matching the typed text, for the key field.
  suggestKeys: (prefix: string) => Promise<string[]>
  // The key picker's searches and the page's last selector.
  keyPicker: KeyPickerSource
  // The command the module lacks, when the page explains that in place of the chart.
  missingCommand?: string | null
  autoFocus?: boolean
}

// Where the run stands. A failure the page explains in place of the chart (a missing key, too few
// samples, a module without the command) is not repeated here as a raw error.
function RunStatus({ query, run, missingCommand }: { query: AnomaliesQuery; run: AnomaliesRun | null; missingCommand: string | null }) {
  if (!run) return <span className="text-muted-foreground">Not run yet</span>
  if (run.status === "pending") {
    return (
      <span className="flex items-center gap-1 text-muted-foreground">
        <LoaderCircle className="animate-spin" size={12} /> Running…
      </span>
    )
  }
  const stale = anomaliesCommandKey(query) !== run.commandKey
  return (
    <>
      {run.status === "failed" && !run.reason && !missingCommand && <span className="break-all text-destructive">{run.error}</span>}
      {stale && <span className="text-amber-600 dark:text-amber-400">Edited since the last run</span>}
    </>
  )
}

// The page's one query: the key, the method and its parameters, the direction, and Run.
export function AnomaliesQueryForm({
  query,
  run,
  range,
  onChange,
  onRun,
  suggestKeys,
  keyPicker,
  missingCommand = null,
  autoFocus,
}: AnomaliesQueryFormProps) {
  const errors = validateOutliersCommand(toOutliersCommand(query))
  const invalid = Object.keys(errors).length > 0
  const { method, params } = query
  const setParams = (changes: Partial<OutlierParams>) => onChange({ params: { ...params, ...changes } })

  // The command Run would send now, for Send Command.
  const copyCommand = () => {
    const args = buildOutliersArgs(toOutliersCommand(query), resolveRange(range, Date.now()))
    copyToClipboard(formatCommandLine(args), "TS.OUTLIERS command")
  }

  return (
    <section aria-label="Query" className="flex flex-col gap-3 rounded-md border border-border p-3">
      {/* An empty key just disables Run; its message would only repeat that. */}
      <Field className="w-full" error={query.key.trim() ? errors.key : undefined} label="Key">
        <RangeKeyInput
          autoFocus={autoFocus}
          id="anomalies"
          keyPicker={keyPicker}
          label="Key"
          onChange={(key) => onChange({ key })}
          onSubmit={() => !invalid && onRun()}
          pickerLabel="Pick a key by labels"
          suggest={suggestKeys}
          value={query.key}
        />
      </Field>

      <div className="flex flex-wrap items-start gap-x-4 gap-y-3">
        <Field label="Method">
          {/* On its own: the slice clears the threshold when the method changes. */}
          <Select
            aria-label="Method"
            className="h-9"
            onChange={(e) => onChange({ method: e.currentTarget.value as OutlierMethod })}
            title="How each sample is scored (METHOD)"
            value={method}
          >
            {OUTLIERS.METHODS.map((m) => <option key={m} value={m}>{METHOD_LABELS[m]}</option>)}
          </Select>
        </Field>

        <MethodParams errors={errors} method={method} params={params} setParams={setParams} />

        <Field label="Direction">
          <Select
            aria-label="Direction"
            className="h-9"
            onChange={(e) => onChange({ direction: e.currentTarget.value as OutlierDirection })}
            title="Which side of normal counts (DIRECTION)"
            value={query.direction}
          >
            {OUTLIERS.DIRECTIONS.map((d) => <option key={d} value={d}>{DIRECTION_LABELS[d]}</option>)}
          </Select>
        </Field>

        {/* Lined up with the fields, below their labels. */}
        <div className="mt-5 ml-auto flex items-center gap-2">
          <Button
            aria-label="Copy as a TS.OUTLIERS command"
            className="size-8 text-muted-foreground hover:text-primary"
            disabled={invalid}
            onClick={copyCommand}
            size="icon"
            title="Copy as a TS.OUTLIERS command for Send Command"
            variant="ghost"
          >
            <ClipboardCopy size={16} />
          </Button>
          <Button disabled={invalid} onClick={onRun} size="sm" title="Run (Mod-Enter in the key)">
            {run?.status === "pending" ? <LoaderCircle className="animate-spin" size={14} /> : <Play size={14} />}
            Run
          </Button>
        </div>
      </div>

      <footer className="flex flex-wrap items-start gap-2 text-xs empty:hidden">
        <RunStatus missingCommand={missingCommand} query={query} run={run} />
      </footer>
    </section>
  )
}

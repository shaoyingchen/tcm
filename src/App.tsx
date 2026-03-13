import React, { useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Download,
  FileText,
  History,
  Maximize2,
  Minimize2,
  Monitor,
  Moon,
  Play,
  RotateCcw,
  Search,
  Settings,
  Share2,
  Sun,
  Square,
} from "lucide-react";
import type {
  DoseKnowledgeSummary,
  LlmBatchOrderResult,
  MonitorConfig,
  MonitorRealtimeData,
  ScaleContinuousTestState,
  ScaleReadTestResult,
} from "./vite-env";

interface LogEntry {
  time: string;
  msg: string;
}

interface StepItem {
  id: number;
  name: string;
  goal: string;
  checkpoints: string[];
}

interface HistoryItem {
  id: string;
  name: string;
  date: string;
  result: "成功" | "异常中断";
}

interface StepRecord {
  operator: string;
  station: string;
  values: string[];
  note: string;
}

interface MaterialFormRow {
  name: string;
  prescription: number;
  standard: number;
  recommended: string;
  actual: string;
}

interface BatchOrderSigner {
  drafter: string;
  reviewer: string;
  receiver: string;
}

type ThemeMode = "dark" | "light" | "system";

const STEP_DEFS: StepItem[] = [
  { id: 1, name: "应用初始化", goal: "实时采集温度、湿度、pH，确认环境状态后启动实验。", checkpoints: ["温度采集", "湿度采集", "pH采集"] },
  { id: 2, name: "生产前检查及准备", goal: "确认设备、计量器具和工器具状态，完成开工前放行。", checkpoints: ["设备清洁完好", "计量器具在有效期", "工器具定位摆放"] },
  { id: 3, name: "过筛配料操作", goal: "按批令与目数执行配料并核对实配量。", checkpoints: ["筛网目数确认", "药材批次核对", "实配量录入与复核"] },
  { id: 4, name: "混合操作", goal: "保证混合均一，记录混合后细粉总重。", checkpoints: ["混合方法确认", "色泽均一判定", "细粉总重记录"] },
  { id: 5, name: "炼蜜操作", goal: "控制炼蜜温度并确认拉白丝状态。", checkpoints: ["生蜜称量", "蜜温记录", "白丝判定"] },
  { id: 6, name: "合坨操作", goal: "少量多次加蜜形成软硬适中的药坨。", checkpoints: ["加蜜前后称量", "实际用蜜量", "软材状态判定"] },
  { id: 7, name: "制丸操作", goal: "完成分坨、搓条、推丸并检查外观。", checkpoints: ["丸块称量", "丸条一致性", "丸粒外观判定"] },
  { id: 8, name: "质量检验", goal: "执行丸重差异与含水率检验。", checkpoints: ["标示重量设定", "10份样品称量", "含水率与结论"] },
  { id: 9, name: "丸剂清场", goal: "完成工作区、工具容器、废弃物清理闭环。", checkpoints: ["物料清除", "容器工具复位", "废弃物处理完成"] },
  { id: 10, name: "总览与导出", goal: "生成报告、二维码分享并归档。", checkpoints: ["生成 PDF", "二维码分享", "保存历史记录"] },
];

const FORMULA_ROWS = [
  { name: "金银花", prescription: 200, standard: 25.0 },
  { name: "连翘", prescription: 200, standard: 25.0 },
  { name: "薄荷", prescription: 120, standard: 15.0 },
  { name: "淡豆豉", prescription: 100, standard: 12.5 },
  { name: "牛蒡子（炒）", prescription: 120, standard: 15.0 },
  { name: "桔梗", prescription: 120, standard: 15.0 },
  { name: "甘草", prescription: 100, standard: 12.5 },
  { name: "荆芥", prescription: 80, standard: 10.0 },
  { name: "淡竹叶", prescription: 80, standard: 10.0 },
];

const BATCH_ORDER_TABLE = {
  title: "舒筋活络水凝胶贴剂批生产指令",
  productName: "舒筋活络水凝胶贴剂",
  issuerDept: "公司生产部",
  receiverDept: "凝胶剂生产车间",
  spec: "15*10cm",
  output: "10片",
  recordCopies: "1",
} as const;

const INITIAL_BATCH_ORDER_SIGNER: BatchOrderSigner = {
  drafter: "",
  reviewer: "",
  receiver: "",
};

const HISTORY_DATA: HistoryItem[] = [
  { id: "EXP-20260302-01", name: "银翘解毒丸 批次A", date: "2026-03-02", result: "成功" },
  { id: "EXP-20260301-03", name: "银翘解毒丸 批次B", date: "2026-03-01", result: "成功" },
  { id: "EXP-20260228-02", name: "银翘解毒丸 批次C", date: "2026-02-28", result: "异常中断" },
];

const INITIAL_SENSOR_DATA = { temperature: 25.4, humidity: 58.2, ph: 6.8 };
const THEME_STORAGE_KEY = "tcm_ui_theme_mode";
const DEFAULT_MONITOR_CONFIG: MonitorConfig = {
  phFolder: "",
  weightFolder: "",
  weightSource: "excel",
  scalePort: "",
  scaleBaudRate: 9600,
  scaleDataBits: 8,
  scaleStopBits: 1,
  scaleParity: "None",
  scaleSendMode: "continuous",
  scaleRequestCommand: "",
  scaleRequestIntervalMs: 300,
  doseHistoryFile: "",
  llmBaseUrl: "",
  llmApiKey: "",
  llmModel: "",
};
const EMPTY_DOSE_KNOWLEDGE_SUMMARY: DoseKnowledgeSummary = {
  filePath: "",
  totalRecords: 0,
  envRecords: 0,
  materialStats: {},
  recentSamples: [],
};

function buildInitialStepRecords() {
  return Object.fromEntries(
    STEP_DEFS.map((step) => [step.id, { operator: "", station: "", values: step.checkpoints.map(() => ""), note: "" }]),
  ) as Record<number, StepRecord>;
}

function buildInitialMaterialRows(): MaterialFormRow[] {
  return FORMULA_ROWS.map((x) => ({
    name: x.name,
    prescription: x.prescription,
    standard: x.standard,
    recommended: "",
    actual: "",
  }));
}

function buildInitialLogs(): LogEntry[] {
  const now = new Date().toLocaleTimeString("zh-CN", { hour12: false });
  return [
    { time: now, msg: "系统自检完成，环境参数正常" },
    { time: now, msg: "初始化阶段：环境实时采集已启动" },
  ];
}

function App() {
  const [currentStep, setCurrentStep] = useState(1);
  const [isExperimentRunning, setIsExperimentRunning] = useState(false);
  const [experimentStarted, setExperimentStarted] = useState(false);
  const [isLlmLoading, setIsLlmLoading] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [showLogsPanel, setShowLogsPanel] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [recommendedBatch, setRecommendedBatch] = useState<LlmBatchOrderResult | null>(null);
  const [pendingDoseConfirmation, setPendingDoseConfirmation] = useState(false);
  const [sensorData, setSensorData] = useState(INITIAL_SENSOR_DATA);
  const [showMonitorSettings, setShowMonitorSettings] = useState(false);
  const [monitorConfig, setMonitorConfig] = useState<MonitorConfig>(DEFAULT_MONITOR_CONFIG);
  const [monitorDraft, setMonitorDraft] = useState<MonitorConfig>(DEFAULT_MONITOR_CONFIG);
  const [serialPorts, setSerialPorts] = useState<Array<{ path: string; label: string }>>([]);
  const [scaleTestLoading, setScaleTestLoading] = useState(false);
  const [scaleTestStreaming, setScaleTestStreaming] = useState(false);
  const [scaleTestStopping, setScaleTestStopping] = useState(false);
  const [scaleTestResult, setScaleTestResult] = useState<ScaleReadTestResult | null>(null);
  const [monitorRealtime, setMonitorRealtime] = useState<MonitorRealtimeData | null>(null);
  const [doseKnowledgeSummary, setDoseKnowledgeSummary] = useState<DoseKnowledgeSummary>(EMPTY_DOSE_KNOWLEDGE_SUMMARY);
  const [monitoredWeights, setMonitoredWeights] = useState<Record<string, number>>({});
  const [materialFormRows, setMaterialFormRows] = useState<MaterialFormRow[]>(buildInitialMaterialRows);
  const [batchOrderSigner, setBatchOrderSigner] = useState<BatchOrderSigner>(INITIAL_BATCH_ORDER_SIGNER);
  const [stepRecords, setStepRecords] = useState<Record<number, StepRecord>>(buildInitialStepRecords);
  const [logs, setLogs] = useState<LogEntry[]>(buildInitialLogs);
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    return raw === "light" || raw === "dark" || raw === "system" ? raw : "system";
  });
  const [systemPrefersLight, setSystemPrefersLight] = useState(() => !window.matchMedia("(prefers-color-scheme: dark)").matches);
  const scaleTestStatusRef = React.useRef("");

  const current = STEP_DEFS.find((x) => x.id === currentStep) ?? STEP_DEFS[0];
  const progress = useMemo(() => Math.round((currentStep / STEP_DEFS.length) * 100), [currentStep]);
  const resolvedTheme = themeMode === "system" ? (systemPrefersLight ? "light" : "dark") : themeMode;
  const isLightTheme = resolvedTheme === "light";
  const isTempHumidityConnected = Number.isFinite(sensorData.temperature) && Number.isFinite(sensorData.humidity);
  const isScannerConnected = false;
  const isWeightMonitorConfigured =
    monitorConfig.weightSource === "rs232"
      ? Boolean(String(monitorConfig.scalePort || "").trim())
      : Boolean(String(monitorConfig.weightFolder || "").trim()) || Boolean(String(monitorRealtime?.weightFilePath || "").trim());

  React.useEffect(() => {
    const onFullscreenChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  React.useEffect(() => {
    window.localStorage.setItem(THEME_STORAGE_KEY, themeMode);
  }, [themeMode]);

  React.useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (event: MediaQueryListEvent) => setSystemPrefersLight(!event.matches);
    setSystemPrefersLight(!media.matches);
    if (typeof media.addEventListener === "function") {
      media.addEventListener("change", onChange);
      return () => media.removeEventListener("change", onChange);
    }
    media.addListener(onChange);
    return () => media.removeListener(onChange);
  }, []);

  React.useEffect(() => {
    let stopped = false;
    const loadConfig = async () => {
      try {
        const config = await window.electronAPI.getMonitorConfig();
        if (stopped) {
          return;
        }
        setMonitorConfig(config);
        setMonitorDraft(config);
      } catch {
        // ignore and keep defaults
      }
    };
    void loadConfig();
    return () => {
      stopped = true;
    };
  }, []);

  React.useEffect(() => {
    let stopped = false;
    const pullMonitorData = async () => {
      try {
        const res = await window.electronAPI.getMonitorRealtime();
        if (!res.ok || !res.data || stopped) {
          return;
        }
        setMonitorRealtime(res.data);
        const ph = Number(res.data.ph);
        if (Number.isFinite(ph)) {
          setSensorData((prev) => ({ ...prev, ph: Number(ph.toFixed(2)) }));
        }

        const cleaned = Object.entries(res.data.weights || {}).reduce<Record<string, number>>((acc, [name, value]) => {
          const num = Number(value);
          if (Number.isFinite(num)) {
            acc[name] = Number(num.toFixed(2));
          }
          return acc;
        }, {});
        setMonitoredWeights(cleaned);
      } catch {
        // keep last values on errors
      }
    };

    void pullMonitorData();
    const timer = setInterval(() => {
      void pullMonitorData();
    }, 3000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [monitorConfig.phFolder, monitorConfig.weightFolder]);

  React.useEffect(() => {
    let stopped = false;
    const pullDoseKnowledge = async () => {
      try {
        const res = await window.electronAPI.getDoseKnowledgeSummary();
        if (!res.ok || !res.data || stopped) {
          return;
        }
        setDoseKnowledgeSummary(res.data);
      } catch {
        // keep last values on errors
      }
    };
    void pullDoseKnowledge();
    return () => {
      stopped = true;
    };
  }, [monitorConfig.doseHistoryFile]);

  React.useEffect(() => {
    let stopped = false;
    const apiUrl =
      "https://api.open-meteo.com/v1/forecast?latitude=32.0603&longitude=118.7969&current=temperature_2m,relative_humidity_2m&timezone=Asia/Shanghai";

    const pullWeather = async () => {
      try {
        const res = await fetch(apiUrl);
        if (!res.ok) {
          return;
        }
        const data = await res.json();
        if (stopped) {
          return;
        }
        const t = Number(data?.current?.temperature_2m);
        const h = Number(data?.current?.relative_humidity_2m);
        setSensorData((prev) => ({
          ...prev,
          temperature: Number.isFinite(t) ? Number(t.toFixed(1)) : prev.temperature,
          humidity: Number.isFinite(h) ? Number(h.toFixed(1)) : prev.humidity,
        }));
      } catch {
        // keep last successful values on network errors
      }
    };

    void pullWeather();
    const timer = setInterval(() => {
      void pullWeather();
    }, 3000);

    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, []);

  React.useEffect(() => {
    if (!scaleTestStreaming || typeof window.electronAPI.getScaleContinuousTestState !== "function") {
      return;
    }
    let stopped = false;
    const pullScaleTestState = async () => {
      try {
        const res = await window.electronAPI.getScaleContinuousTestState();
        if (!res.ok || !res.state || stopped) {
          return;
        }
        applyScaleContinuousState(res.state);
        const marker = `${res.state.status}|${res.state.error || ""}`;
        if (marker !== scaleTestStatusRef.current && res.state.error) {
          scaleTestStatusRef.current = marker;
          if (res.state.status === "error") {
            const code = res.state.diagnostic?.code ? ` [${res.state.diagnostic.code}]` : "";
            addLog(`RS232连续读取失败${code}: ${res.state.error}`);
          }
        }
        if (!res.state.running && (res.state.status === "stopped" || res.state.status === "error")) {
          setScaleTestStreaming(false);
          setScaleTestStopping(false);
        }
      } catch {
        // keep last visible reading on transient polling failures
      }
    };

    void pullScaleTestState();
    const timer = setInterval(() => {
      void pullScaleTestState();
    }, 400);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [scaleTestStreaming]);

  React.useEffect(() => {
    if (showMonitorSettings || !scaleTestStreaming) {
      return;
    }
    void stopContinuousScaleRead();
  }, [showMonitorSettings, scaleTestStreaming]);

  React.useEffect(() => {
    return () => {
      if (typeof window.electronAPI.stopScaleContinuousTest === "function") {
        void window.electronAPI.stopScaleContinuousTest();
      }
    };
  }, []);

  function addLog(msg: string) {
    const time = new Date().toLocaleTimeString("zh-CN", { hour12: false });
    setLogs((prev) => [{ time, msg }, ...prev]);
  }

  function buildFallbackRecommendation(): LlmBatchOrderResult {
    const humidityFactor = sensorData.humidity > 70 ? 1.02 : sensorData.humidity < 40 ? 0.98 : 1;
    const tempFactor = sensorData.temperature > 30 ? 0.99 : sensorData.temperature < 15 ? 1.01 : 1;
    const phFactor = sensorData.ph > 7.2 ? 0.99 : sensorData.ph < 6.2 ? 1.01 : 1;
    const factor = humidityFactor * tempFactor * phFactor;
    return {
      batchNo: `YQ-${new Date().toISOString().slice(0, 10).replaceAll("-", "")}`,
      productName: "银翘解毒丸",
      spec: "9g*30 丸",
      productionDate: new Date().toISOString().slice(0, 10),
      manufacturer: "AI推荐批令",
      llmSource: "fallback",
      llmNote: "未获取到模型结果，使用环境参数规则估算推荐用量。",
      materials: FORMULA_ROWS.map((x) => ({
        name: x.name.replace("（", "(").replace("）", ")"),
        targetWeight: Number((x.standard * factor).toFixed(2)),
        actualWeight: Number((x.standard * factor).toFixed(2)),
        supplier: "",
        origin: "",
        certificate: "有",
      })),
    };
  }

  async function startExperimentWithLlm() {
    setIsLlmLoading(true);
    setPendingDoseConfirmation(false);
    let recommendation: LlmBatchOrderResult | null = null;
    try {
      const res = await window.electronAPI.generateBatchOrder({
        temperature: String(sensorData.temperature),
        humidity: String(sensorData.humidity),
        pressure: "101.3",
        weather: "车间正常",
        ph: String(sensorData.ph),
        instruction: `当前pH=${sensorData.ph}，请给出银翘解毒丸合理推荐用量`,
      });
      if (res.ok && res.data) {
        recommendation = res.data;
      }
    } catch {
      recommendation = null;
    }
    if (!recommendation) {
      recommendation = buildFallbackRecommendation();
    }
    setRecommendedBatch(recommendation);
    setPendingDoseConfirmation(true);
    setIsExperimentRunning(true);
    setCurrentStep(1);
    setIsLlmLoading(false);
    addLog("已生成AI推荐药剂用量，等待用户确认后进入第一步");
  }

  async function regenerateRecommendation() {
    if (isLlmLoading) {
      return;
    }
    addLog("用户选择重新生成推荐用量");
    await startExperimentWithLlm();
  }

  async function toggleExperiment() {
    if (!experimentStarted && pendingDoseConfirmation) {
      setPendingDoseConfirmation(false);
      setIsExperimentRunning(false);
      setRecommendedBatch(null);
      addLog("已取消本次待确认推荐用量，回到初始化待机状态");
      return;
    }

    if (!experimentStarted) {
      await startExperimentWithLlm();
      return;
    }
    setIsExperimentRunning((prev) => {
      const next = !prev;
      addLog(next ? "实验继续运行，监控传感器已连接" : "实验已停止，数据已冻结等待复核");
      return next;
    });
  }

  function gotoStep(stepId: number) {
    if (!experimentStarted && stepId > 1) {
      addLog("请先在初始化步骤点击启动实验");
      return;
    }
    setCurrentStep(stepId);
    addLog(`切换到步骤：${STEP_DEFS[stepId - 1].name}`);
  }

  function goNextStep() {
    if (!experimentStarted && currentStep === 1) {
      addLog("请点击启动实验后进入第一步");
      return;
    }
    if (currentStep < STEP_DEFS.length) {
      const next = currentStep + 1;
      setCurrentStep(next);
      addLog(`进入下一步：${STEP_DEFS[next - 1].name}`);
    }
  }

  function goPrevStep() {
    if (currentStep > 1) {
      const prev = currentStep - 1;
      setCurrentStep(prev);
      addLog(`回退到步骤：${STEP_DEFS[prev - 1].name}`);
    }
  }

  function updateStepRecord(stepId: number, patch: Partial<StepRecord>) {
    setStepRecords((prev) => ({ ...prev, [stepId]: { ...prev[stepId], ...patch } }));
  }

  function updateCheckpoint(stepId: number, index: number, value: string) {
    setStepRecords((prev) => {
      const nextValues = [...prev[stepId].values];
      nextValues[index] = value;
      return { ...prev, [stepId]: { ...prev[stepId], values: nextValues } };
    });
  }

  function saveCurrentStep() {
    const data = stepRecords[currentStep];
    addLog(`已保存步骤【${current.name}】记录（操作人:${data.operator || "-"}，工位:${data.station || "-"})`);
  }

  function normalizeHerbName(name: string) {
    return name.replace("(", "（").replace(")", "）");
  }

  function getRecommendedTargetWeight(rowName: string, fallback: number) {
    if (!recommendedBatch) {
      return fallback;
    }
    const rec = recommendedBatch.materials.find(
      (m) => normalizeHerbName(m.name) === rowName || m.name === rowName,
    );
    return Number(rec?.targetWeight ?? fallback);
  }

  function confirmRecommendedDoseAndStart() {
    if (!recommendedBatch) {
      addLog("当前无推荐用量可确认");
      return;
    }
    setPendingDoseConfirmation(false);
    setExperimentStarted(true);
    setIsExperimentRunning(true);
    setCurrentStep(2);
    addLog("已确认推荐用量，实验正式开始并进入第一步");
  }

  async function restartFromInitialization() {
    if (!confirm("确认重新开始吗？这会清除所有数据并回到应用初始化。")) {
      return;
    }

    try {
      const list = await window.electronAPI.listExperiments();
      for (const item of list) {
        await window.electronAPI.deleteExperiment(item.id);
      }
    } catch {
      addLog("清理本地历史记录失败，已继续重置当前会话");
    }

    setCurrentStep(1);
    setIsExperimentRunning(false);
    setExperimentStarted(false);
    setIsLlmLoading(false);
    setRecommendedBatch(null);
    setPendingDoseConfirmation(false);
    setSensorData({ ...INITIAL_SENSOR_DATA });
    setMaterialFormRows(buildInitialMaterialRows());
    setBatchOrderSigner(INITIAL_BATCH_ORDER_SIGNER);
    setStepRecords(buildInitialStepRecords());
    setShowHistory(false);
    setShowExportModal(false);
    setShowLogsPanel(true);
    setLogs(buildInitialLogs());
  }

  function renderRecommendedTable() {
    if (!recommendedBatch) {
      return null;
    }

    const now = new Date();
    const year = now.getFullYear();
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    const currentDateCode = `${year}-${month}-${day}`;
    const currentDateCn = `${year}年${month}月${day}日`;
    const currentBatchNo = `SNJ${String(year).slice(-2)}${month}${day}`;
    const currentHumidity = `${sensorData.humidity.toFixed(1)}%`;
    const currentTemperature = `${sensorData.temperature.toFixed(1)}℃`;

    return (
      <section className="mt-4 rounded-3xl border border-blue-500/30 bg-slate-900/70 p-5 shadow-2xl">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] border-collapse">
            <tbody>
              <tr className="bg-blue-500/20">
                <th colSpan={6} className="border border-slate-700 px-2 py-3 text-center text-base font-bold text-black">
                  {BATCH_ORDER_TABLE.title}
                </th>
              </tr>
              <tr className="text-slate-200">
                <th className="border border-slate-700 px-2 py-2 text-center text-sm">生产指令单号</th>
                <td colSpan={2} className="border border-slate-700 px-2 py-2 text-center text-sm">
                  {`REC-SNJ-${currentDateCode}`}
                </td>
                <th className="border border-slate-700 px-2 py-2 text-center text-sm">产品名称</th>
                <td colSpan={2} className="border border-slate-700 px-2 py-2 text-center text-sm">
                  {BATCH_ORDER_TABLE.productName}
                </td>
              </tr>
              <tr className="text-slate-200">
                <th className="border border-slate-700 px-2 py-2 text-center text-sm">开始生产日期</th>
                <td colSpan={2} className="border border-slate-700 px-2 py-2 text-center text-sm">
                  {currentDateCn}
                </td>
                <th className="border border-slate-700 px-2 py-2 text-center text-sm">限定完成日期</th>
                <td colSpan={2} className="border border-slate-700 px-2 py-2 text-center text-sm">
                  {currentDateCn}
                </td>
              </tr>
              <tr className="text-slate-200">
                <th className="border border-slate-700 px-2 py-2 text-center text-sm">发放部门</th>
                <td colSpan={2} className="border border-slate-700 px-2 py-2 text-center text-sm">
                  {BATCH_ORDER_TABLE.issuerDept}
                </td>
                <th className="border border-slate-700 px-2 py-2 text-center text-sm">发送至</th>
                <td colSpan={2} className="border border-slate-700 px-2 py-2 text-center text-sm">
                  {BATCH_ORDER_TABLE.receiverDept}
                </td>
              </tr>
              <tr className="text-slate-200">
                <th className="border border-slate-700 px-2 py-2 text-center text-sm">产品规格</th>
                <td colSpan={2} className="border border-slate-700 px-2 py-2 text-center text-sm">
                  {BATCH_ORDER_TABLE.spec}
                </td>
                <th className="border border-slate-700 px-2 py-2 text-center text-sm">产品批号</th>
                <td colSpan={2} className="border border-slate-700 px-2 py-2 text-center text-sm">
                  {currentBatchNo}
                </td>
              </tr>
              <tr className="text-slate-200">
                <th className="border border-slate-700 px-2 py-2 text-center text-sm">产量</th>
                <td colSpan={2} className="border border-slate-700 px-2 py-2 text-center text-sm">
                  {BATCH_ORDER_TABLE.output}
                </td>
                <th className="border border-slate-700 px-2 py-2 text-center text-sm">批生产记录份数</th>
                <td colSpan={2} className="border border-slate-700 px-2 py-2 text-center text-sm">
                  {BATCH_ORDER_TABLE.recordCopies}
                </td>
              </tr>
              <tr className="text-slate-200">
                <th colSpan={6} className="border border-slate-700 bg-blue-500/20 px-3 py-2 text-left text-sm font-semibold">
                  相关生产技术参数：
                </th>
              </tr>
              <tr className="text-slate-200">
                <th colSpan={3} className="border border-slate-700 px-2 py-2 text-center text-sm">
                  操作间相对湿度
                </th>
                <td colSpan={3} className="border border-slate-700 px-2 py-2 text-center text-sm">
                  {currentHumidity}
                </td>
              </tr>
              <tr className="text-slate-200">
                <th colSpan={3} className="border border-slate-700 px-2 py-2 text-center text-sm">
                  操作间温度
                </th>
                <td colSpan={3} className="border border-slate-700 px-2 py-2 text-center text-sm">
                  {currentTemperature}
                </td>
              </tr>
              <tr className="text-slate-200">
                <th className="border border-slate-700 px-2 py-2 text-center text-sm">起草人</th>
                <td className="border border-slate-700 px-2 py-1 text-sm">
                  <input
                    value={batchOrderSigner.drafter}
                    onChange={(e) => setBatchOrderSigner((prev) => ({ ...prev, drafter: e.target.value }))}
                    placeholder="请输入"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-center text-sm text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                  />
                </td>
                <th className="border border-slate-700 px-2 py-2 text-center text-sm">审核签发人</th>
                <td className="border border-slate-700 px-2 py-1 text-sm">
                  <input
                    value={batchOrderSigner.reviewer}
                    onChange={(e) => setBatchOrderSigner((prev) => ({ ...prev, reviewer: e.target.value }))}
                    placeholder="请输入"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-center text-sm text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                  />
                </td>
                <th className="border border-slate-700 px-2 py-2 text-center text-sm">接收人</th>
                <td className="border border-slate-700 px-2 py-1 text-sm">
                  <input
                    value={batchOrderSigner.receiver}
                    onChange={(e) => setBatchOrderSigner((prev) => ({ ...prev, receiver: e.target.value }))}
                    placeholder="请输入"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-center text-sm text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                  />
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        {!experimentStarted && (
          <div className="mt-4 flex justify-end gap-2">
            <button
              onClick={() => void regenerateRecommendation()}
              disabled={isLlmLoading}
              className="rounded-xl border border-slate-600 bg-slate-800 px-4 py-2 text-sm text-slate-200 transition hover:bg-slate-700"
            >
              {isLlmLoading ? "生成中..." : "重新生成批生产指令"}
            </button>
            <button
              onClick={confirmRecommendedDoseAndStart}
              disabled={isLlmLoading}
              className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-400"
            >
              确认批生产指令并进入第一步
            </button>
          </div>
        )}
      </section>
    );
  }

  function updateMaterialFormRow(index: number, patch: Partial<MaterialFormRow>) {
    setMaterialFormRows((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], ...patch };
      return next;
    });
  }

  function applyRecommendationToMaterialForm() {
    if (!recommendedBatch) {
      addLog("当前无可用推荐量，无法写入配料表");
      return;
    }
    const nextRows = FORMULA_ROWS.map((row) => {
      const recValue = getRecommendedTargetWeight(row.name, row.standard).toFixed(2);
      return {
        name: row.name,
        prescription: row.prescription,
        standard: row.standard,
        recommended: recValue,
        actual: recValue,
      };
    });
    setMaterialFormRows(nextRows);
    addLog("已将推荐量一键写入当前步骤配料表");
  }

  function getMonitoredWeightDisplay(rowName: string) {
    const variants = [
      rowName,
      rowName.replace("（", "(").replace("）", ")"),
      rowName.replace("(", "（").replace(")", "）"),
    ];
    for (const key of variants) {
      const value = monitoredWeights[key];
      if (typeof value === "number" && Number.isFinite(value)) {
        return value.toFixed(2);
      }
    }
    const totalWeight = monitoredWeights.__realtime_total__;
    if (typeof totalWeight === "number" && Number.isFinite(totalWeight)) {
      return totalWeight.toFixed(2);
    }
    return "-";
  }

  async function refreshSerialPorts() {
    try {
      const res = await window.electronAPI.listSerialPorts();
      if (res.ok) {
        setSerialPorts(res.data || []);
      }
    } catch {
      setSerialPorts([]);
    }
  }

  async function openMonitorSettings() {
    try {
      const config = await window.electronAPI.getMonitorConfig();
      const merged: MonitorConfig = { ...DEFAULT_MONITOR_CONFIG, ...config };
      setMonitorConfig(merged);
      setMonitorDraft(merged);
    } catch {
      setMonitorDraft({ ...DEFAULT_MONITOR_CONFIG, ...monitorConfig });
    }
    await refreshSerialPorts();
    setScaleTestResult(null);
    setShowMonitorSettings(true);
  }

  async function pickMonitorFolder(kind: "ph" | "weight") {
    const res = await window.electronAPI.pickMonitorFolder(kind);
    if (res.ok && !res.canceled && res.path) {
      setMonitorDraft((prev) => ({ ...prev, [kind === "ph" ? "phFolder" : "weightFolder"]: res.path || "" }));
    }
  }

  async function pickDoseHistoryFile() {
    const res = await window.electronAPI.pickDoseHistoryFile();
    if (res.ok && !res.canceled && res.path) {
      setMonitorDraft((prev) => ({ ...prev, doseHistoryFile: res.path || "" }));
    }
  }

  function buildScaleTestPayload(): Partial<MonitorConfig> {
    const safeDraft: MonitorConfig = { ...DEFAULT_MONITOR_CONFIG, ...monitorDraft };
    return {
      weightSource: "rs232",
      scalePort: String(safeDraft.scalePort || "").trim().toUpperCase(),
      scaleBaudRate: Math.max(300, Number(safeDraft.scaleBaudRate) || 9600),
      scaleDataBits: [5, 6, 7, 8].includes(Number(safeDraft.scaleDataBits))
        ? Number(safeDraft.scaleDataBits)
        : 8,
      scaleStopBits: [1, 2].includes(Number(safeDraft.scaleStopBits))
        ? Number(safeDraft.scaleStopBits)
        : 1,
      scaleParity: safeDraft.scaleParity || "None",
      scaleSendMode: safeDraft.scaleSendMode === "request" ? "request" : "continuous",
      scaleRequestCommand: String(safeDraft.scaleRequestCommand || ""),
      scaleRequestIntervalMs: Math.max(100, Number(safeDraft.scaleRequestIntervalMs) || 300),
    };
  }

  async function saveMonitorSettings() {
    try {
      const safeDraft: MonitorConfig = { ...DEFAULT_MONITOR_CONFIG, ...monitorDraft };
      const payload: MonitorConfig = {
        ...safeDraft,
        weightSource: safeDraft.weightSource === "rs232" ? "rs232" : "excel",
        scalePort: String(safeDraft.scalePort || "").trim().toUpperCase(),
        scaleBaudRate: Math.max(300, Number(safeDraft.scaleBaudRate) || 9600),
        scaleDataBits: [5, 6, 7, 8].includes(Number(safeDraft.scaleDataBits))
          ? Number(safeDraft.scaleDataBits)
          : 8,
        scaleStopBits: [1, 2].includes(Number(safeDraft.scaleStopBits))
          ? Number(safeDraft.scaleStopBits)
          : 1,
        scaleParity: safeDraft.scaleParity || "None",
        scaleSendMode: safeDraft.scaleSendMode === "request" ? "request" : "continuous",
        scaleRequestCommand: String(safeDraft.scaleRequestCommand || ""),
        scaleRequestIntervalMs: Math.max(100, Number(safeDraft.scaleRequestIntervalMs) || 300),
        llmBaseUrl: String(safeDraft.llmBaseUrl || "").trim(),
        llmApiKey: String(safeDraft.llmApiKey || "").trim(),
        llmModel: String(safeDraft.llmModel || "").trim(),
      };
      const res = await window.electronAPI.setMonitorConfig(payload);
      if (res.ok) {
        setMonitorConfig(res.config);
        setMonitorDraft(res.config);
        setShowMonitorSettings(false);
        addLog("已更新监控文件夹与大模型配置");
      }
    } catch {
      addLog("监控或模型配置保存失败");
    }
  }

  function applyScaleContinuousState(state: ScaleContinuousTestState) {
    if (state.data) {
      setScaleTestResult({
        ok: true,
        success: true,
        data: state.data,
        diagnostic: state.diagnostic,
      });
      return;
    }
    if (state.error) {
      setScaleTestResult({
        ok: true,
        success: false,
        error: state.error,
        diagnostic: state.diagnostic,
      });
    }
  }

  async function startContinuousScaleRead() {
    if (scaleTestLoading || scaleTestStreaming) {
      return;
    }
    if (typeof window.electronAPI.startScaleContinuousTest !== "function") {
      const msg = "当前运行实例未加载最新预加载脚本，请重启应用后再测试串口读取。";
      setScaleTestResult({ ok: true, success: false, error: msg });
      addLog(`RS232连续读取失败: ${msg}`);
      return;
    }
    setScaleTestLoading(true);
    setScaleTestResult(null);
    try {
      const res = await window.electronAPI.startScaleContinuousTest(buildScaleTestPayload());
      if (!res.ok || !res.started) {
        applyScaleContinuousState(res.state);
        const code = res.state.diagnostic?.code ? ` [${res.state.diagnostic.code}]` : "";
        addLog(`RS232连续读取失败${code}: ${res.state.error || "启动失败"}`);
        return;
      }
      setScaleTestStreaming(true);
      scaleTestStatusRef.current = "";
      addLog("RS232连续读取已启动");
    } catch (error) {
      const msg = String(error);
      setScaleTestResult({ ok: true, success: false, error: msg });
      addLog(`RS232连续读取失败: ${msg}`);
    } finally {
      setScaleTestLoading(false);
    }
  }

  async function stopContinuousScaleRead() {
    if (scaleTestStopping || !scaleTestStreaming) {
      return;
    }
    if (typeof window.electronAPI.stopScaleContinuousTest !== "function") {
      setScaleTestStreaming(false);
      return;
    }
    setScaleTestStopping(true);
    try {
      await window.electronAPI.stopScaleContinuousTest();
      setScaleTestStreaming(false);
      addLog("RS232连续读取已停止");
    } catch (error) {
      addLog(`停止RS232连续读取失败: ${String(error)}`);
    } finally {
      setScaleTestStopping(false);
    }
  }

  async function testScaleReadOnce() {
    if (scaleTestLoading) {
      return;
    }
    if (typeof window.electronAPI.testScaleRead !== "function") {
      const msg = "当前运行实例未加载最新预加载脚本，请重启应用后再测试串口读取。";
      const fail: ScaleReadTestResult = { ok: true, success: false, error: msg };
      setScaleTestResult(fail);
      addLog(`RS232测试失败: ${msg}`);
      return;
    }
    setScaleTestLoading(true);
    setScaleTestResult(null);
    try {
      const res = await window.electronAPI.testScaleRead(buildScaleTestPayload());
      setScaleTestResult(res);
      if (res.success && res.data) {
        addLog(
          `RS232测试成功: ${res.data.weightGram.toFixed(3)} g (${res.data.source}/${res.data.weightType})`,
        );
      } else {
        const code = res.diagnostic?.code ? ` [${res.diagnostic.code}]` : "";
        addLog(`RS232测试失败${code}: ${res.error || "未读取到重量"}`);
      }
    } catch (error) {
      const fail: ScaleReadTestResult = {
        ok: true,
        success: false,
        error: String(error),
      };
      setScaleTestResult(fail);
      addLog(`RS232测试失败: ${String(error)}`);
    } finally {
      setScaleTestLoading(false);
    }
  }

  async function testScaleRead() {
    if ((monitorDraft.scaleSendMode || "continuous") === "continuous") {
      await startContinuousScaleRead();
      return;
    }
    await testScaleReadOnce();
  }

  async function toggleFullscreen() {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
        addLog("已进入全屏展示模式");
      } else {
        await document.exitFullscreen();
        addLog("已退出全屏展示模式");
      }
    } catch {
      addLog("全屏切换失败，请检查系统权限");
    }
  }

  return (
    <div className={`theme-shell ${isLightTheme ? "theme-light" : "theme-dark"} flex h-screen overflow-hidden bg-slate-950 font-sans text-slate-100 transition-colors duration-300`}>
      <aside className="flex w-72 flex-col border-r border-slate-800 bg-slate-900/50">
        <div className="flex items-center gap-3 border-b border-slate-800 p-6">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500">
            <Settings className="h-5 w-5 text-white" />
          </div>
          <h1 className="text-lg font-bold tracking-tight">TCM Monitor</h1>
        </div>

        <nav className="flex-1 space-y-4 overflow-y-auto p-4">
          <div className="mb-2 px-2 text-xs font-semibold uppercase text-slate-500">执行流程</div>
          {STEP_DEFS.map((step) => (
            <button
              key={step.id}
              onClick={() => gotoStep(step.id)}
              disabled={!experimentStarted && step.id > 1}
              className={`group relative flex w-full items-center rounded-xl p-3 text-left transition-all ${
                currentStep === step.id
                  ? "border border-emerald-500/20 bg-emerald-500/10 text-emerald-400"
                  : "text-slate-400 hover:bg-slate-800"
              } disabled:cursor-not-allowed disabled:opacity-40`}
            >
              <div
                className={`mr-3 flex h-6 w-6 items-center justify-center rounded-full border-2 text-xs ${
                  step.id < currentStep
                    ? "border-emerald-500 bg-emerald-500 text-white"
                    : step.id === currentStep
                    ? "border-emerald-400 text-emerald-400"
                    : "border-slate-700"
                }`}
              >
                {step.id < currentStep ? <CheckCircle2 size={14} /> : step.id}
              </div>
              <span className="font-medium">{step.name}</span>
            </button>
          ))}
        </nav>

        <div className="space-y-2 border-t border-slate-800 p-4">
          <button
            onClick={() => setShowHistory(true)}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-slate-800 p-3 transition-colors hover:bg-slate-700"
          >
            <History size={18} />
            <span>历史记录</span>
          </button>
        </div>
      </aside>

      <main className="relative flex flex-1 flex-col overflow-hidden">
        <header className="flex h-16 items-center justify-between border-b border-slate-800 bg-slate-900/30 px-6 backdrop-blur-md">
          <div className="flex items-center gap-4">
            <span className="text-sm italic text-slate-400">实验编号: TCM-20260302-ALPHA</span>
            <div className="h-4 w-px bg-slate-700" />
            <div className="flex items-center gap-2">
              <div className={`h-2 w-2 rounded-full ${isExperimentRunning ? "animate-pulse bg-emerald-500" : "bg-red-500"}`} />
              <span className="text-sm font-medium">{isExperimentRunning ? "正在运行" : "待机中"}</span>
            </div>
            <div className="h-4 w-px bg-slate-700" />
            <span className="text-xs text-slate-500">完成度 {progress}%</span>
          </div>

          <div className="flex items-center gap-3">
            <div
              className={`flex items-center gap-2 rounded-full px-3 py-1.5 text-xs transition-colors ${
                isLightTheme
                  ? "border border-slate-300 bg-slate-100/70 text-slate-700 shadow-sm"
                  : "border border-slate-700 bg-slate-800 text-slate-200"
              }`}
            >
              {themeMode === "system" ? <Monitor size={14} /> : isLightTheme ? <Sun size={14} /> : <Moon size={14} />}
              <select
                value={themeMode}
                onChange={(e) => setThemeMode(e.target.value as ThemeMode)}
                className={`bg-transparent text-xs outline-none ${isLightTheme ? "text-slate-700" : "text-slate-200"}`}
                title={`当前主题：${themeMode === "system" ? `跟随系统（${isLightTheme ? "浅色" : "深色"}）` : themeMode === "light" ? "浅色" : "深色"}`}
              >
                <option value="light" className="bg-slate-800 text-slate-200">
                  浅色
                </option>
                <option value="dark" className="bg-slate-800 text-slate-200">
                  深色
                </option>
                <option value="system" className="bg-slate-800 text-slate-200">
                  跟随系统
                </option>
              </select>
            </div>
            <button
              onClick={goPrevStep}
              disabled={currentStep === 1}
              className="rounded-full bg-slate-800 px-4 py-2 text-sm text-slate-300 transition-colors hover:bg-slate-700 disabled:opacity-40"
            >上一步</button>
            <button
              onClick={goNextStep}
              disabled={currentStep === STEP_DEFS.length}
              className="rounded-full bg-slate-800 px-4 py-2 text-sm text-slate-300 transition-colors hover:bg-slate-700 disabled:opacity-40"
            >下一步</button>
            <button
              onClick={toggleExperiment}
              disabled={isLlmLoading}
              className={`flex h-10 min-w-[132px] shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full border px-5 py-2 text-sm font-semibold transition-all ${
                isExperimentRunning
                  ? "border-red-500/60 bg-red-500/15 text-red-400 hover:bg-red-500/25 hover:text-red-300"
                  : "border-emerald-400/40 bg-emerald-500 text-white shadow-emerald hover:bg-emerald-400"
              }`}
            >
              {isLlmLoading ? (
                <span>推理中...</span>
              ) : isExperimentRunning ? (
                <span className="flex items-center gap-2">
                  <Square size={12} className="fill-current" />
                  停止实验
                </span>
              ) : (
                <span className="flex items-center gap-2">
                  <Play size={16} />
                  {experimentStarted ? "继续实验" : "启动实验"}
                </span>
              )}
            </button>
            <button
              onClick={() => void openMonitorSettings()}
              className="rounded-lg bg-slate-800 p-2 text-slate-300 transition-colors hover:bg-slate-700"
              title="监控文件夹设置"
            >
              <Settings size={20} />
            </button>
            <button onClick={() => setShowExportModal(true)} className="rounded-lg bg-slate-800 p-2 text-slate-300 transition-colors hover:bg-slate-700" title="导出报告"><Download size={20} /></button>
            <button
              onClick={restartFromInitialization}
              disabled={isLlmLoading}
              className="rounded-lg bg-slate-800 p-2 text-slate-300 transition-colors hover:bg-slate-700 disabled:opacity-40"
              title="重新开始（清除所有数据）"
            >
              <RotateCcw size={20} />
            </button>
            <button
              onClick={() => setShowLogsPanel((prev) => !prev)}
              className="rounded-lg bg-slate-800 p-2 text-slate-300 transition-colors hover:bg-slate-700"
              title={showLogsPanel ? "隐藏实验日志" : "显示实验日志"}
            >
              <FileText size={20} />
            </button>
            <button onClick={toggleFullscreen} className="rounded-lg bg-slate-800 p-2 text-slate-300 transition-colors hover:bg-slate-700" title={isFullscreen ? "退出全屏" : "全屏展示"}>{isFullscreen ? <Minimize2 size={20} /> : <Maximize2 size={20} />}</button>
          </div>
        </header>

        <div className="grid min-h-0 flex-1 grid-cols-12 gap-5 overflow-hidden p-6">
          <div className={`${showLogsPanel ? "col-span-8" : "col-span-12"} min-h-0 overflow-y-auto pr-1 flex flex-col gap-4`}>
            <section className="rounded-2xl border border-emerald-500/20 bg-emerald-500/5 px-5 py-3">
              <div className="flex items-center justify-between gap-4">
                <h2 className="text-lg font-bold text-emerald-300">当前步骤: {current.name}</h2>
                <span className="shrink-0 text-xs text-slate-400">Step {current.id}/{STEP_DEFS.length}</span>
              </div>
              <p className="mt-1 text-sm text-slate-300">执行目标: {current.goal}</p>
            </section>

            {currentStep === 1 ? (
              <section className="rounded-3xl border border-slate-800 bg-slate-900/60 p-5 shadow-2xl">
                <div className="mb-4 flex items-center justify-between">
                  <h3 className="text-base font-bold text-slate-100">初始化实时采集</h3>
                  <span className="rounded-full border border-emerald-500/30 bg-emerald-500/20 px-3 py-1 text-xs text-emerald-300">启动前采集</span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-2xl border border-orange-500/30 bg-orange-500/10 p-4"><div className="text-xs text-slate-400">当前温度</div><div className="mt-1 text-3xl font-bold text-orange-300">{sensorData.temperature.toFixed(1)}℃</div></div>
                  <div className="rounded-2xl border border-blue-500/30 bg-blue-500/10 p-4"><div className="text-xs text-slate-400">当前湿度</div><div className="mt-1 text-3xl font-bold text-blue-300">{sensorData.humidity.toFixed(1)}%</div></div>
                </div>
                <div className="mt-3 rounded-xl border border-slate-700 bg-slate-800/40 p-3 text-xs text-slate-400">
                  <div>
                    温湿度计连接检测:{" "}
                    <span className={isTempHumidityConnected ? "text-emerald-300" : "text-rose-300"}>
                      {isTempHumidityConnected
                        ? `已连接（${sensorData.temperature.toFixed(1)}℃ / ${sensorData.humidity.toFixed(1)}%）`
                        : "未连接"}
                    </span>
                  </div>
                  <div className="mt-1">
                    扫码设备连接检测:{" "}
                    <span className={isScannerConnected ? "text-emerald-300" : "text-rose-300"}>
                      {isScannerConnected ? "已连接" : "未连接（当前未配置扫码设备）"}
                    </span>
                  </div>
                  <div className="mt-1">
                    药品重量监控文件/串口配置检测:{" "}
                    <span className={isWeightMonitorConfigured ? "text-emerald-300" : "text-rose-300"}>
                      {isWeightMonitorConfigured ? "已配置" : "未配置"}
                    </span>
                  </div>
                  {monitorConfig.weightSource === "rs232" && monitorRealtime?.scaleState ? (
                    <div className="mt-1 text-slate-500">
                      串口状态: {monitorRealtime.scaleState}
                      {monitorRealtime.scaleError ? `（${monitorRealtime.scaleError}）` : ""}
                    </div>
                  ) : null}
                </div>
                {renderRecommendedTable()}
              </section>
            ) : currentStep === 3 ? (
              <section className="rounded-3xl border border-slate-800 bg-slate-900/60 p-5 shadow-2xl">
                <div className="mb-4 flex items-center justify-between">
                  <h3 className="text-base font-bold text-slate-100">过筛配料表单</h3>
                  <div className="flex gap-2">
                    <button
                      onClick={applyRecommendationToMaterialForm}
                      className="rounded-xl border border-blue-500/40 bg-blue-500/20 px-3 py-1.5 text-xs font-semibold text-blue-200 transition hover:bg-blue-500/30"
                    >
                      推荐量一键写入当前步骤配料表
                    </button>
                    <span className="rounded-full border border-emerald-500/30 bg-emerald-500/20 px-3 py-1 text-xs text-emerald-300">
                      {current.name}
                    </span>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full min-w-[760px] border-collapse">
                    <thead>
                      <tr className="bg-slate-800/80 text-slate-200">
                        <th className="border border-slate-700 px-2 py-2 text-left text-xs">原料名称</th>
                        <th className="border border-slate-700 px-2 py-2 text-left text-xs">处方量(g)</th>
                        <th className="border border-slate-700 px-2 py-2 text-left text-xs">标准量(g)</th>
                        <th className="border border-slate-700 px-2 py-2 text-left text-xs">推荐量(g)</th>
                        <th className="border border-slate-700 px-2 py-2 text-left text-xs">监控重量(g)</th>
                        <th className="border border-slate-700 px-2 py-2 text-left text-xs">实配量(g)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {materialFormRows.map((row, index) => (
                        <tr key={row.name} className="text-slate-200">
                          <td className="border border-slate-700 px-2 py-2 text-sm">{row.name}</td>
                          <td className="border border-slate-700 px-2 py-2 text-sm">{row.prescription}</td>
                          <td className="border border-slate-700 px-2 py-2 text-sm">{row.standard.toFixed(2)}</td>
                          <td className="border border-slate-700 px-2 py-2 text-sm text-blue-300">{row.recommended || "-"}</td>
                          <td className="border border-slate-700 px-2 py-2 text-sm text-cyan-300">{getMonitoredWeightDisplay(row.name)}</td>
                          <td className="border border-slate-700 px-2 py-1 text-sm">
                            <input
                              value={row.actual}
                              onChange={(e) => updateMaterialFormRow(index, { actual: e.target.value })}
                              placeholder="输入实配量"
                              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-sm text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="mt-4 flex justify-end">
                  <button
                    onClick={saveCurrentStep}
                    className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-400"
                  >
                    保存本步骤
                  </button>
                </div>
              </section>
            ) : (
              <section className="rounded-3xl border border-slate-800 bg-slate-900/60 p-5 shadow-2xl">
                <div className="mb-4 flex items-center justify-between">
                  <h3 className="text-base font-bold text-slate-100">当前步骤填写表单</h3>
                  <span className="rounded-full border border-emerald-500/30 bg-emerald-500/20 px-3 py-1 text-xs text-emerald-300">{current.name}</span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  {current.checkpoints.map((cp, idx) => (
                    <label key={cp} className="text-sm text-slate-300"><span className="mb-1 block text-xs text-slate-400">{cp}</span><input value={stepRecords[currentStep].values[idx] ?? ""} onChange={(e) => updateCheckpoint(currentStep, idx, e.target.value)} placeholder={`填写：${cp}`} className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none" /></label>
                  ))}
                  <label className="text-sm text-slate-300"><span className="mb-1 block text-xs text-slate-400">操作人</span><input value={stepRecords[currentStep].operator} onChange={(e) => updateStepRecord(currentStep, { operator: e.target.value })} placeholder="填写操作人" className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none" /></label>
                  <label className="text-sm text-slate-300"><span className="mb-1 block text-xs text-slate-400">工位号</span><input value={stepRecords[currentStep].station} onChange={(e) => updateStepRecord(currentStep, { station: e.target.value })} placeholder="填写工位号" className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none" /></label>
                  <label className="col-span-2 text-sm text-slate-300"><span className="mb-1 block text-xs text-slate-400">备注</span><textarea value={stepRecords[currentStep].note} onChange={(e) => updateStepRecord(currentStep, { note: e.target.value })} placeholder="记录本步骤异常、偏差处理、复核说明" className="h-24 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-emerald-500 focus:outline-none" /></label>
                </div>
                <div className="mt-4 flex justify-end"><button onClick={saveCurrentStep} className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-400">保存本步骤</button></div>
              </section>
            )}

          </div>

          {showLogsPanel && (
            <div className="col-span-4 min-h-0 flex flex-col overflow-hidden rounded-3xl border border-slate-800 bg-slate-900/50">
              <div className="flex items-center justify-between border-b border-slate-800 bg-slate-800/20 p-4">
                <h3 className="flex items-center gap-2 font-bold"><FileText size={18} className="text-emerald-400" />实验日志</h3>
                <span className="text-xs text-slate-500">自动同步中...</span>
              </div>
              <div className="flex-1 space-y-4 overflow-y-auto p-4 font-mono text-sm">
                {logs.map((log, i) => (
                  <div key={`${log.time}-${i}`} className="flex cursor-default gap-3 border-l border-slate-700 py-1 pl-3 transition-colors hover:bg-white/5"><span className="shrink-0 text-slate-500">{log.time}</span><span className="text-slate-300">{log.msg}</span></div>
                ))}
              </div>
            </div>
          )}
        </div>
      </main>

      {showMonitorSettings && (
        <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 md:p-6">
          <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setShowMonitorSettings(false)} />
          <div className="relative my-2 flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-slate-800 bg-slate-900 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 px-6 py-4">
              <h2 className="flex items-center gap-2 text-xl font-bold text-slate-100">
                <Settings className="text-emerald-400" />
                监控与模型设置
              </h2>
              <button onClick={() => setShowMonitorSettings(false)} className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-800 hover:text-slate-200">
                <ArrowLeft size={18} />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-4">
              <div className="rounded-2xl border border-slate-700 bg-slate-800/30 p-4">
                <div className="mb-2 text-sm font-semibold text-slate-200">pH 监控文件夹</div>
                <div className="flex gap-2">
                  <input
                    value={monitorDraft.phFolder}
                    readOnly
                    placeholder="请选择用于读取 pH 的 Excel 文件夹"
                    className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500"
                  />
                  <button
                    onClick={() => void pickMonitorFolder("ph")}
                    className="rounded-xl border border-emerald-500/40 bg-emerald-500/20 px-3 py-2 text-sm text-emerald-300 transition hover:bg-emerald-500/30"
                  >
                    选择文件夹
                  </button>
                  <button
                    onClick={() => setMonitorDraft((prev) => ({ ...prev, phFolder: "" }))}
                    className="rounded-xl border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-300 transition hover:bg-slate-700"
                  >
                    清空
                  </button>
                </div>
                <div className="mt-2 text-xs text-slate-500">最新文件时间: {monitorRealtime?.phUpdatedAt || "-"}</div>
              </div>

              <div className="rounded-2xl border border-slate-700 bg-slate-800/30 p-4">
                <div className="mb-3 flex items-center justify-between">
                  <div className="text-sm font-semibold text-slate-200">药品重量采集方式</div>
                  <select
                    value={monitorDraft.weightSource}
                    onChange={(e) =>
                      setMonitorDraft((prev) => ({ ...prev, weightSource: e.target.value === "rs232" ? "rs232" : "excel" }))
                    }
                    className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
                  >
                    <option value="excel">Excel 文件监控</option>
                    <option value="rs232">RS232 串口直连</option>
                  </select>
                </div>

                {monitorDraft.weightSource === "excel" ? (
                  <>
                    <div className="flex gap-2">
                      <input
                        value={monitorDraft.weightFolder}
                        readOnly
                        placeholder="请选择用于读取药品重量的 Excel 文件夹"
                        className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500"
                      />
                      <button
                        onClick={() => void pickMonitorFolder("weight")}
                        className="rounded-xl border border-blue-500/40 bg-blue-500/20 px-3 py-2 text-sm text-blue-300 transition hover:bg-blue-500/30"
                      >
                        选择文件夹
                      </button>
                      <button
                        onClick={() => setMonitorDraft((prev) => ({ ...prev, weightFolder: "" }))}
                        className="rounded-xl border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-300 transition hover:bg-slate-700"
                      >
                        清空
                      </button>
                    </div>
                    <div className="mt-2 text-xs text-slate-500">最新文件时间: {monitorRealtime?.weightUpdatedAt || "-"}</div>
                  </>
                ) : (
                  <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-2">
                      <label className="text-xs text-slate-300">
                        串口号
                        <div className="mt-1 space-y-2">
                          <div className="flex gap-2">
                            <select
                              value={monitorDraft.scalePort}
                              onChange={(e) => setMonitorDraft((prev) => ({ ...prev, scalePort: e.target.value }))}
                              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                            >
                              <option value="">请选择串口</option>
                              {serialPorts.map((port) => (
                                <option key={port.path} value={port.path}>
                                  {port.path} - {port.label}
                                </option>
                              ))}
                            </select>
                            <button
                              onClick={() => void refreshSerialPorts()}
                              className="rounded-xl border border-slate-600 bg-slate-800 px-3 py-2 text-xs text-slate-300 transition hover:bg-slate-700"
                            >
                              刷新
                            </button>
                          </div>
                          <input
                            value={monitorDraft.scalePort}
                            onChange={(e) => setMonitorDraft((prev) => ({ ...prev, scalePort: e.target.value.toUpperCase() }))}
                            placeholder="手工输入串口，如 COM5"
                            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500"
                          />
                          {serialPorts.length === 0 ? (
                            <div className="text-[11px] text-amber-300">
                              暂未自动发现串口，请确认驱动后点击“刷新”，或直接手工填写 COM 口。
                            </div>
                          ) : null}
                        </div>
                      </label>
                      <label className="text-xs text-slate-300">
                        波特率
                        <input
                          value={monitorDraft.scaleBaudRate}
                          onChange={(e) => setMonitorDraft((prev) => ({ ...prev, scaleBaudRate: Number(e.target.value) || 9600 }))}
                          placeholder="9600"
                          className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                        />
                      </label>
                    </div>
                    <div className="grid grid-cols-4 gap-2">
                      <label className="text-xs text-slate-300">
                        数据位
                        <select
                          value={monitorDraft.scaleDataBits}
                          onChange={(e) => setMonitorDraft((prev) => ({ ...prev, scaleDataBits: Number(e.target.value) || 8 }))}
                          className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                        >
                          <option value={8}>8</option>
                          <option value={7}>7</option>
                        </select>
                      </label>
                      <label className="text-xs text-slate-300">
                        停止位
                        <select
                          value={monitorDraft.scaleStopBits}
                          onChange={(e) => setMonitorDraft((prev) => ({ ...prev, scaleStopBits: Number(e.target.value) || 1 }))}
                          className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                        >
                          <option value={1}>1</option>
                          <option value={2}>2</option>
                        </select>
                      </label>
                      <label className="text-xs text-slate-300">
                        校验位
                        <select
                          value={monitorDraft.scaleParity}
                          onChange={(e) =>
                            setMonitorDraft((prev) => ({
                              ...prev,
                              scaleParity: (e.target.value as MonitorConfig["scaleParity"]) || "None",
                            }))
                          }
                          className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                        >
                          <option value="None">None</option>
                          <option value="Odd">Odd</option>
                          <option value="Even">Even</option>
                        </select>
                      </label>
                      <label className="text-xs text-slate-300">
                        发送模式
                        <select
                          value={monitorDraft.scaleSendMode}
                          onChange={(e) =>
                            setMonitorDraft((prev) => ({
                              ...prev,
                              scaleSendMode: e.target.value === "request" ? "request" : "continuous",
                            }))
                          }
                          className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                        >
                          <option value="continuous">连续上传(Co/St)</option>
                          <option value="request">指令请求(Pr)</option>
                        </select>
                      </label>
                    </div>
                    {monitorDraft.scaleSendMode === "request" ? (
                      <div className="grid grid-cols-2 gap-2">
                        <label className="text-xs text-slate-300">
                          请求指令
                          <input
                            value={monitorDraft.scaleRequestCommand}
                            onChange={(e) =>
                              setMonitorDraft((prev) => ({ ...prev, scaleRequestCommand: e.target.value }))
                            }
                            placeholder={"例如: R\\r\\n 或 HEX:010300000002C40B"}
                            className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                          />
                        </label>
                        <label className="text-xs text-slate-300">
                          请求周期(ms)
                          <input
                            value={monitorDraft.scaleRequestIntervalMs}
                            onChange={(e) =>
                              setMonitorDraft((prev) => ({
                                ...prev,
                                scaleRequestIntervalMs: Number(e.target.value) || 300,
                              }))
                            }
                            placeholder="300"
                            className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100"
                          />
                        </label>
                      </div>
                    ) : null}
                    <div className="flex items-center justify-between rounded-lg border border-slate-700 bg-slate-900/60 px-3 py-2">
                      <div className="text-xs text-slate-400">
                        {monitorDraft.scaleSendMode === "continuous"
                          ? "连续模式下会持续读取最新重量，点击停止读取后结束本次测试。"
                          : "填写完参数后可先做一次读取测试，验证电子秤协议是否正确连接。"}
                      </div>
                      <div className="ml-3 flex items-center gap-2">
                        <button
                          onClick={() => void testScaleRead()}
                          disabled={scaleTestLoading || scaleTestStreaming}
                          className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed ${
                            isLightTheme
                              ? "border-cyan-500 bg-cyan-100 text-cyan-900 hover:bg-cyan-200 disabled:border-slate-300 disabled:bg-slate-100 disabled:text-slate-400"
                              : "border-cyan-500/50 bg-cyan-500/20 text-cyan-200 hover:bg-cyan-500/30 disabled:opacity-50"
                          }`}
                        >
                          {scaleTestLoading ? "启动中..." : scaleTestStreaming ? "读取中..." : "测试读取"}
                        </button>
                        {monitorDraft.scaleSendMode === "continuous" ? (
                          <button
                            onClick={() => void stopContinuousScaleRead()}
                            disabled={!scaleTestStreaming || scaleTestStopping}
                            className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition disabled:cursor-not-allowed ${
                              isLightTheme
                                ? "border-rose-500 bg-rose-50 text-rose-900 hover:bg-rose-100 disabled:border-slate-300 disabled:bg-slate-100 disabled:text-slate-400"
                                : "border-rose-500/50 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25 disabled:opacity-50"
                            }`}
                          >
                            {scaleTestStopping ? "停止中..." : "停止读取"}
                          </button>
                        ) : null}
                      </div>
                    </div>
                    {scaleTestResult ? (
                      <div
                        className={`rounded-lg border px-3 py-2 text-xs ${
                          scaleTestResult.success
                            ? isLightTheme
                              ? "border-emerald-300 bg-emerald-50 text-emerald-950 shadow-sm shadow-emerald-200/70"
                              : "border-emerald-500/40 bg-emerald-500/16 text-emerald-50 shadow-sm shadow-emerald-950/40"
                            : "border-red-500/40 bg-red-500/10 text-red-200"
                        }`}
                      >
                        {scaleTestResult.success && scaleTestResult.data ? (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between gap-3">
                              <div className={`text-[11px] font-semibold uppercase tracking-[0.18em] ${isLightTheme ? "text-emerald-700" : "text-emerald-200/90"}`}>
                                {scaleTestStreaming ? "持续读取中" : "测试成功"}
                              </div>
                              <div className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${isLightTheme ? "bg-white text-emerald-700" : "bg-emerald-400/15 text-emerald-100"}`}>
                                {scaleTestResult.data.stable == null ? "状态未判定" : scaleTestResult.data.stable ? "稳定" : "波动中"}
                              </div>
                            </div>
                            <div className="flex items-end gap-2">
                              <span className={`text-3xl font-bold tracking-tight ${isLightTheme ? "text-emerald-950" : "text-white"}`}>
                                {scaleTestResult.data.weightGram.toFixed(3)}
                              </span>
                              <span className={`pb-1 text-sm font-semibold ${isLightTheme ? "text-emerald-800" : "text-emerald-100/90"}`}>g</span>
                            </div>
                            {scaleTestStreaming ? (
                              <div className={`text-[11px] ${isLightTheme ? "text-emerald-800" : "text-emerald-100/85"}`}>串口保持连接中，数值会按最新重量持续刷新。</div>
                            ) : null}
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <div>测试失败: {scaleTestResult.error || "5秒内未读取到重量数据"}</div>
                            {scaleTestResult.diagnostic ? (
                              <>
                                <div className="text-[11px] text-slate-300">
                                  错误代码: {scaleTestResult.diagnostic.code} · 阶段: {scaleTestResult.diagnostic.phase}
                                </div>
                                {scaleTestResult.diagnostic.probe ? (
                                  <div className="text-[11px] text-slate-300">
                                    预检查: CreateFile={scaleTestResult.diagnostic.probe.createFileStatus}，mode写参=
                                    {scaleTestResult.diagnostic.probe.modeSetStatus}
                                  </div>
                                ) : null}
                                <div className="text-[11px] text-slate-300">
                                  原始异常: {scaleTestResult.diagnostic.rawMessage || "-"}
                                </div>
                                {scaleTestResult.diagnostic.probe?.modeSetOutput ? (
                                  <div className="text-[11px] text-slate-300">
                                    mode输出: {scaleTestResult.diagnostic.probe.modeSetOutput}
                                  </div>
                                ) : null}
                                <div className="text-[11px] text-slate-300">
                                  当前参数: {scaleTestResult.diagnostic.configSnapshot.port || "-"} /{" "}
                                  {scaleTestResult.diagnostic.configSnapshot.baudRate} /{" "}
                                  {scaleTestResult.diagnostic.configSnapshot.dataBits}
                                  {scaleTestResult.diagnostic.configSnapshot.parity?.charAt(0) || "N"}
                                  {scaleTestResult.diagnostic.configSnapshot.stopBits} /{" "}
                                  {scaleTestResult.diagnostic.configSnapshot.sendMode}
                                </div>
                                {scaleTestResult.diagnostic.possibleReasons?.length ? (
                                  <div className="text-[11px] text-slate-300">
                                    可能原因: {scaleTestResult.diagnostic.possibleReasons.join("；")}
                                  </div>
                                ) : null}
                                {scaleTestResult.diagnostic.suggestions?.length ? (
                                  <div className="text-[11px] text-slate-300">
                                    建议: {scaleTestResult.diagnostic.suggestions.join("；")}
                                  </div>
                                ) : null}
                              </>
                            ) : null}
                          </div>
                        )}
                      </div>
                    ) : scaleTestStreaming ? (
                      <div className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-100">
                        正在持续读取串口数据，等待电子秤返回第一帧重量。
                      </div>
                    ) : null}
                  </div>
                )}
              </div>

              <div className="rounded-2xl border border-slate-700 bg-slate-800/30 p-4">
                <div className="mb-2 text-sm font-semibold text-slate-200">个人历史药剂知识库文件</div>
                <div className="flex gap-2">
                  <input
                    value={monitorDraft.doseHistoryFile}
                    readOnly
                    placeholder="请选择历史药剂用量文件（xlsx/xls/json）"
                    className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500"
                  />
                  <button
                    onClick={() => void pickDoseHistoryFile()}
                    className="rounded-xl border border-violet-500/40 bg-violet-500/20 px-3 py-2 text-sm text-violet-300 transition hover:bg-violet-500/30"
                  >
                    导入文件
                  </button>
                  <button
                    onClick={() => setMonitorDraft((prev) => ({ ...prev, doseHistoryFile: "" }))}
                    className="rounded-xl border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-slate-300 transition hover:bg-slate-700"
                  >
                    清空
                  </button>
                </div>
                <div className="mt-2 text-xs text-slate-400">
                  已解析记录: {doseKnowledgeSummary.totalRecords} 条，含环境参数: {doseKnowledgeSummary.envRecords} 条
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  启动实验时将自动把该知识库与当前温度/湿度/pH一并提交给大模型推理。
                </div>
              </div>

              <div className="rounded-2xl border border-cyan-500/30 bg-cyan-500/10 p-4">
                <div className="mb-2 text-sm font-semibold text-cyan-200">大模型配置（OpenAI 兼容）</div>
                <div className="grid grid-cols-1 gap-2">
                  <label className="text-xs text-slate-300">
                    Base URL
                    <input
                      value={monitorDraft.llmBaseUrl}
                      onChange={(e) => setMonitorDraft((prev) => ({ ...prev, llmBaseUrl: e.target.value }))}
                      placeholder="例如: https://api.openai.com/v1"
                      className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
                    />
                  </label>
                  <label className="text-xs text-slate-300">
                    API Key
                    <input
                      type="password"
                      value={monitorDraft.llmApiKey}
                      onChange={(e) => setMonitorDraft((prev) => ({ ...prev, llmApiKey: e.target.value }))}
                      placeholder="输入模型服务 API Key"
                      className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
                    />
                  </label>
                  <label className="text-xs text-slate-300">
                    Model
                    <input
                      value={monitorDraft.llmModel}
                      onChange={(e) => setMonitorDraft((prev) => ({ ...prev, llmModel: e.target.value }))}
                      placeholder="例如: gpt-4.1-mini / qwen-plus / deepseek-chat"
                      className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-cyan-500 focus:outline-none"
                    />
                  </label>
                </div>
                <div className="mt-2 text-xs text-slate-400">
                  启动实验时将按以上配置调用 OpenAI 兼容接口 `/chat/completions`，并携带历史药剂知识库与当前温湿度/pH。
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-800 px-6 py-4">
              <button
                onClick={() => setShowMonitorSettings(false)}
                className="rounded-xl border border-slate-600 bg-slate-800 px-4 py-2 text-sm text-slate-300 transition hover:bg-slate-700"
              >
                取消
              </button>
              <button
                onClick={() => void saveMonitorSettings()}
                className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-emerald-400"
              >
                保存配置
              </button>
            </div>
          </div>
        </div>
      )}

      {showHistory && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setShowHistory(false)} />
          <div className="relative flex h-full w-[520px] flex-col border-l border-slate-800 bg-slate-900 shadow-2xl transition-transform duration-300">
            <div className="flex items-center justify-between border-b border-slate-800 p-6"><h2 className="flex items-center gap-2 text-xl font-bold"><History className="text-emerald-400" /> 实验史</h2><button onClick={() => setShowHistory(false)} className="rounded-full p-2 hover:bg-slate-800"><ArrowLeft size={20} /></button></div>
            <div className="border-b border-slate-800 p-4"><div className="relative"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={16} /><input type="text" placeholder="搜索实验名称或日期..." className="w-full rounded-xl border border-slate-800 bg-slate-950 py-2 pl-10 pr-4 transition-colors focus:border-emerald-500 focus:outline-none" /></div></div>
            <div className="flex-1 space-y-3 overflow-y-auto p-4">{HISTORY_DATA.map((item) => (<div key={item.id} className="group cursor-pointer rounded-2xl border border-slate-800 bg-slate-800/40 p-4 transition-all hover:border-emerald-500/50"><div className="mb-2 flex items-start justify-between"><h4 className="font-bold transition-colors group-hover:text-emerald-400">{item.name}</h4><span className={`rounded-full px-2 py-0.5 text-[10px] ${item.result === "成功" ? "bg-emerald-500/20 text-emerald-400" : "bg-red-500/20 text-red-400"}`}>{item.result}</span></div><div className="flex justify-between text-xs text-slate-500"><span>ID: {item.id}</span><span>{item.date}</span></div></div>))}</div>
          </div>
        </div>
      )}

      {showExportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-6">
          <div className="absolute inset-0 bg-black/80 backdrop-blur-sm" onClick={() => setShowExportModal(false)} />
          <div className="relative w-full max-w-2xl overflow-hidden rounded-[32px] border border-slate-800 bg-slate-900 shadow-2xl">
            <div className="grid grid-cols-2 gap-8 p-8">
              <div className="space-y-6"><h3 className="text-2xl font-bold">实验结项报告</h3><p className="text-sm text-slate-400">系统已自动整理全部步骤记录、传感器趋势与关键环节日志。</p><div className="flex items-center gap-4 rounded-2xl border border-slate-800 bg-slate-950 p-4"><div className="flex h-16 w-12 items-center justify-center rounded bg-red-500/20 text-red-500"><FileText /></div><div className="text-xs"><div className="font-medium text-slate-200">TCM_Report_V1.pdf</div><div className="text-slate-500">2.4 MB · 生成于刚才</div></div></div><button className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 py-3 font-bold text-white transition-all hover:bg-emerald-400"><Download size={18} /> 下载 PDF 报告</button></div>
              <div className="flex flex-col items-center justify-center rounded-3xl border border-white/5 bg-slate-800/30 p-6"><div className="mb-4 flex items-center gap-2 text-sm font-semibold text-slate-300"><Share2 size={16} /> 移动端同步查看</div><div className="mb-4 rounded-2xl bg-white p-3 shadow-xl"><div className="relative flex h-32 w-32 items-center justify-center overflow-hidden bg-slate-900"><div className="absolute inset-0 grid grid-cols-4 gap-1 p-1 opacity-20">{Array.from({ length: 16 }).map((_, i) => (<div key={i} className="rounded-sm bg-white" />))}</div><div className="z-10 rounded-lg bg-emerald-500 p-2 text-white"><Settings size={24} /></div></div></div><p className="px-4 text-center text-[10px] leading-relaxed text-slate-500">微信或系统相机扫码，<br />即可在手机端追溯实验全过程</p><button className="mt-4 text-xs text-emerald-400 hover:underline">复制在线链接</button></div>
            </div>
            <button onClick={() => setShowExportModal(false)} className="absolute right-4 top-4 text-slate-500 transition-colors hover:text-white"><AlertCircle className="rotate-45" /></button>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;

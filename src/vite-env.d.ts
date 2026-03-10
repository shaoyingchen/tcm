export interface MaterialItem {
  name: string;
  supplier: string;
  origin: string;
  targetWeight: number;
  actualWeight: string;
  certificate: string;
}

export interface ExperimentRecord {
  id?: string;
  batchNo: string;
  productName: string;
  spec: string;
  productionDate: string;
  manufacturer: string;
  environment: {
    temperature: string;
    humidity: string;
    pressure: string;
    weather: string;
    recorder: string;
    aiInstruction: string;
  };
  aiMeta: {
    llmSource: string;
    llmNote: string;
    generatedAt: string;
  };
  materials: MaterialItem[];
  steps: {
    preCheck: {
      equipment: string;
      measurement: string;
      tools: string;
      conclusion: string;
      operator: string;
      station: string;
    };
    sieving: {
      mesh: string;
      operator: string;
      reviewer: string;
      clearance: string;
      qcResult: string;
      station: string;
    };
    mixing: {
      method: string;
      powderWeight: string;
      uniformity: string;
      qcResult: string;
      station: string;
    };
    honeyRefining: {
      containerWeight: string;
      rawHoneyWeight: string;
      temperature: string;
      whiteSilk: string;
      qcResult: string;
      station: string;
    };
    kneading: {
      honeyBefore: string;
      honeyAfter: string;
      actualHoney: string;
      honeyTemp: string;
      multiAdd: string;
      doughStatus: string;
      qcResult: string;
      station: string;
    };
    pillMaking: {
      firstPart: string;
      secondPart: string;
      thirdPart: string;
      residue: string;
      stripResult: string;
      pillResult: string;
      qcResult: string;
      station: string;
    };
    quality: {
      nominalWeight: string;
      sampleWeights: string[];
      moisture: string;
      moistureLimit: string;
      result: string;
      inspector: string;
      reviewedBy: string;
      date: string;
    };
    finalClearance: {
      materialRemoved: string;
      containersCleaned: string;
      toolsCleaned: string;
      floorClean: string;
      wasteHandled: string;
      operator: string;
      inspector: string;
      station: string;
    };
  };
  notes: string;
}

export interface ExperimentSummary {
  id: string;
  batchNo: string;
  productName: string;
  productionDate: string;
  createdAt: string;
  updatedAt: string;
}

export interface LlmBatchOrderResult {
  batchNo: string;
  productName: string;
  spec: string;
  productionDate: string;
  manufacturer: string;
  llmSource?: string;
  llmNote?: string;
  materials: Array<{
    name: string;
    targetWeight: number;
    actualWeight: number | string;
    supplier: string;
    origin: string;
    certificate: string;
  }>;
}

export interface MonitorConfig {
  phFolder: string;
  weightFolder: string;
  weightSource: "excel" | "rs232";
  scalePort: string;
  scaleBaudRate: number;
  scaleDataBits: number;
  scaleStopBits: number;
  scaleParity: "None" | "Odd" | "Even" | "Mark" | "Space";
  scaleSendMode: "continuous" | "request";
  scaleRequestCommand: string;
  scaleRequestIntervalMs: number;
  doseHistoryFile: string;
  llmBaseUrl: string;
  llmApiKey: string;
  llmModel: string;
}

export interface MonitorRealtimeData {
  ph: number | null;
  weights: Record<string, number>;
  phFilePath: string;
  weightFilePath: string;
  phUpdatedAt: string;
  weightUpdatedAt: string;
  scaleState?: string;
  scaleError?: string;
  scaleRaw?: string;
  scaleStable?: boolean | null;
  scaleWeightType?: string;
}

export interface DoseKnowledgeSummary {
  filePath: string;
  totalRecords: number;
  envRecords: number;
  materialStats: Record<string, { count: number; min: number; max: number; avg: number }>;
  recentSamples: Array<{
    temperature: number | null;
    humidity: number | null;
    ph: number | null;
    date: string;
    materials: Record<string, number>;
  }>;
}

export interface ScaleReadTestResult {
  ok: boolean;
  success: boolean;
  error?: string;
  diagnostic?: {
    code: string;
    normalizedMessage: string;
    rawMessage: string;
    phase: string;
    probe?: {
      createFileStatus: string;
      modeSetStatus: string;
      modeSetOutput: string;
    };
    possibleReasons: string[];
    suggestions: string[];
    configSnapshot: {
      port: string;
      baudRate: number;
      dataBits: number;
      stopBits: number;
      parity: string;
      sendMode: string;
      hasRequestCommand: boolean;
      requestIntervalMs: number;
    };
  };
  data?: {
    source: "ascii" | "modbus";
    weightGram: number;
    stable: boolean | null;
    weightType: string;
    raw: string;
  };
}

export interface ScaleContinuousTestState {
  running: boolean;
  status: string;
  error?: string;
  raw?: string;
  source?: "ascii" | "modbus";
  weightGram?: number | null;
  stable?: boolean | null;
  weightType?: string;
  updatedAt?: string;
  diagnostic?: ScaleReadTestResult["diagnostic"];
  data?: ScaleReadTestResult["data"];
}

declare global {
  interface Window {
    electronAPI: {
      saveExperiment: (payload: ExperimentRecord) => Promise<{ ok: boolean; id: string }>;
      listExperiments: () => Promise<ExperimentSummary[]>;
      getExperiment: (id: string) => Promise<ExperimentRecord | null>;
      deleteExperiment: (id: string) => Promise<{ ok: boolean }>;
      getDbPath: () => Promise<string>;
      savePdf: (payload: { fileName: string; dataBase64: string }) => Promise<{ ok: boolean; canceled?: boolean; filePath?: string }>;
      generateBatchOrder: (payload: {
        temperature: string;
        humidity: string;
        pressure: string;
        weather: string;
        ph?: string;
        instruction: string;
      }) => Promise<{ ok: boolean; data?: LlmBatchOrderResult; error?: string }>;
      getMonitorConfig: () => Promise<MonitorConfig>;
      setMonitorConfig: (payload: Partial<MonitorConfig>) => Promise<{ ok: boolean; config: MonitorConfig }>;
      listSerialPorts: () => Promise<{ ok: boolean; data: Array<{ path: string; label: string }>; error?: string }>;
      startScaleContinuousTest: (payload: Partial<MonitorConfig>) => Promise<{ ok: boolean; started: boolean; state: ScaleContinuousTestState }>;
      stopScaleContinuousTest: () => Promise<{ ok: boolean; error?: string }>;
      getScaleContinuousTestState: () => Promise<{ ok: boolean; state: ScaleContinuousTestState }>;
      testScaleRead: (payload: Partial<MonitorConfig>) => Promise<ScaleReadTestResult>;
      pickMonitorFolder: (kind: "ph" | "weight") => Promise<{ ok: boolean; canceled?: boolean; path?: string }>;
      pickDoseHistoryFile: () => Promise<{ ok: boolean; canceled?: boolean; path?: string }>;
      getMonitorRealtime: () => Promise<{ ok: boolean; data: MonitorRealtimeData; error?: string }>;
      getDoseKnowledgeSummary: () => Promise<{ ok: boolean; data: DoseKnowledgeSummary; error?: string }>;
    };
  }
}

export {};

const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  saveExperiment: (payload) => ipcRenderer.invoke("experiment:save", payload),
  listExperiments: () => ipcRenderer.invoke("experiment:list"),
  getExperiment: (id) => ipcRenderer.invoke("experiment:get", id),
  deleteExperiment: (id) => ipcRenderer.invoke("experiment:delete", id),
  getDbPath: () => ipcRenderer.invoke("experiment:dbPath"),
  savePdf: (payload) => ipcRenderer.invoke("experiment:savePdf", payload),
  generateBatchOrder: (payload) => ipcRenderer.invoke("llm:generateBatchOrder", payload),
  getMonitorConfig: () => ipcRenderer.invoke("monitor:getConfig"),
  setMonitorConfig: (payload) => ipcRenderer.invoke("monitor:setConfig", payload),
  listSerialPorts: () => ipcRenderer.invoke("monitor:listSerialPorts"),
  startScaleContinuousTest: (payload) => ipcRenderer.invoke("monitor:startScaleContinuousTest", payload),
  stopScaleContinuousTest: () => ipcRenderer.invoke("monitor:stopScaleContinuousTest"),
  getScaleContinuousTestState: () => ipcRenderer.invoke("monitor:getScaleContinuousTestState"),
  testScaleRead: (payload) => ipcRenderer.invoke("monitor:testScaleRead", payload),
  pickMonitorFolder: (kind) => ipcRenderer.invoke("monitor:pickFolder", kind),
  pickDoseHistoryFile: () => ipcRenderer.invoke("monitor:pickDoseHistoryFile"),
  getMonitorRealtime: () => ipcRenderer.invoke("monitor:getRealtime"),
  getDoseKnowledgeSummary: () => ipcRenderer.invoke("monitor:getDoseKnowledgeSummary"),
});

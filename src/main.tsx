import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { installHiveBridge } from "./hive";
import "./styles.css";

/** 主题/动效在首帧前恢复，避免先渲染深色再翻白。 */
if (localStorage.getItem("aurora.theme") === "light") document.documentElement.dataset.theme = "light";
if (localStorage.getItem("aurora.motion") === "0") document.documentElement.classList.add("no-motion");

// 浏览器（蜂巢）里没有宿主注入的桥，先补上再挂载。
installHiveBridge();

/**
 * 桌面皮肤运行在无边框 WebView 里，原生右键菜单会打断播放与拖拽手感，
 * 全站屏蔽 contextmenu；输入框内仍允许系统右键（复制/粘贴等编辑操作）。
 */
document.addEventListener("contextmenu", (event) => {
  const target = event.target as HTMLElement | null;
  if (target?.closest("input, textarea, [contenteditable='true']")) return;
  event.preventDefault();
});

createRoot(document.getElementById("app")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

/**
 * 宿主用它记录启动耗时并确认皮肤挂载成功（自动回滚依赖此上报）。
 * 同时上报主位置与旧位置，兼容不同版本的宿主注入。
 */
type ReadyHost = {
  shortdramabox?: { runtime?: Record<string, (...args: unknown[]) => unknown> };
  runtime?: Record<string, (...args: unknown[]) => unknown>;
};
const host = window as unknown as ReadyHost;
try {
  const ready = host.shortdramabox?.runtime?.UiReady;
  if (typeof ready === "function") ready();
  const legacy = host.runtime?.UiReady;
  if (typeof legacy === "function" && legacy !== ready) legacy();
} catch {
  /* 上报失败不影响皮肤功能。 */
}

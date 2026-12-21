/**
 * 播放：全屏黑场 + 控制条（播放/快进/进度/倍速/音量/弹幕/选集/评论/分享/全屏）。
 * 播放偏好（倍速、音量、静音、弹幕、画质）经 usePlayerPrefs 写回宿主 config.json。
 *
 * 整窗拖拽：画面按下记录起点，位移超阈值才发起原生拖动，阈值内松开＝单击暂停
 * （Windows 上 start_dragging 的模态移动循环会吃掉 mouseup，不能直接在 mousedown 里发起）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent as ReactChangeEvent, CSSProperties, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from "react";
import type { Nav } from "../App";
import { CommentDrawer } from "../CommentDrawer";
import { api, shell } from "../bridge";
import { EmojiText, EMOJI_TOKENS, emojiSrc } from "../emoji";
import { RichInput } from "../RichInput";
import type { RichInputHandle } from "../RichInput";
import { usePlayerPrefs } from "../playerPrefs";
import { toast } from "../toast";
import type { Danmaku, Episode, Series } from "../types";
import { formatCount, Icon, Spinner, useAsync, useMaximised } from "../ui";

const IDLE_MS = 2400;
/** 单条弹幕存活时长（冒泡动画时长与之相等）。 */
const DM_BUBBLE_MS = 7000;
/** 弹幕行道数：每行同一时刻最多一条，空行才分配给新弹幕。 */
const DM_ROWS = 8;
/** 行道集中在画面左下：起始高度与总跨度（占弹幕层百分比），行间等距固定。 */
const DM_ROW_TOP = 12;
const DM_ROW_SPAN = 76;

/** 弹幕窗口失败后的冷却（ms）：这一分钟内不重复打接口，下一拍再试。 */
const DM_RETRY_MS = 2500;
/** 单窗取数超时（ms）：原生调用偶尔会卡住，超时后留冷却位重试。 */
const DM_FETCH_TIMEOUT_MS = 8000;
/** 弹幕色板：Aurora 的琥珀/米白系，淡雅不刺眼。 */
const DM_COLORS = ["#e3c08a", "#f3f0e9", "#c8a2c8", "#9ec7d4", "#d7b48a", "#a8c98a", "#e0a98a", "#c0b8d8"];
/** 拖拽 / 单击判定阈值（像素）。 */
const DRAG_SLOP = 6;
/** 弹幕外观（皮肤内自管，与 config.json 的播放偏好分开）。 */
const DM_OPACITY_KEY = "aurora.dm.opacity";
const DM_SIZE_KEY = "aurora.dm.size";
function readDmOpacity(): number {
  const value = Number(localStorage.getItem(DM_OPACITY_KEY));
  return Number.isFinite(value) && value > 0 ? Math.min(1, Math.max(0.2, value)) : 0.9;
}
function readDmSize(): number {
  const value = Number(localStorage.getItem(DM_SIZE_KEY));
  return Number.isFinite(value) && value > 0 ? Math.min(28, Math.max(11, value)) : 15;
}

interface ShareState {
  status: "loading" | "ready" | "error";
  text: string;
  url: string;
}

export function Player(props: { nav: Nav; series: Series; episode: Episode }) {
  const { series } = props;
  const [episode, setEpisode] = useState(props.episode);
  const info = useAsync(() => api.playInfo(series.id, episode.videoId), [episode.videoId]);
  const { prefs, update } = usePlayerPrefs();
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(episode.duration || 0);
  const [hover, setHover] = useState(true);
  const [error, setError] = useState("");
  const [maximised, toggleMaximise] = useMaximised();
  const [fullscreen, setFullscreen] = useState(false);
  const [epPanel, setEpPanel] = useState(false);
  const [cmtOpen, setCmtOpen] = useState(false);
  const [dmPanel, setDmPanel] = useState(false);
  const [dmOpacity, setDmOpacity] = useState(readDmOpacity);
  const [dmSize, setDmSize] = useState(readDmSize);
  const [dmDraft, setDmDraft] = useState("");
  const [dmEmojiOpen, setDmEmojiOpen] = useState(false);
  const [dmSending, setDmSending] = useState(false);
  const dmInputRef = useRef<RichInputHandle | null>(null);
  const [share, setShare] = useState<ShareState | null>(null);
  const [liked, setLiked] = useState(!!props.episode.liked || !!props.series.liked);
  const [favorited, setFavorited] = useState(!!props.series.favorited);
  /** 互动数量：点赞/评论按集，收藏按剧；乐观更新，切集时从新 episode 重置。 */
  const [likeCount, setLikeCount] = useState(props.episode.likeCount ?? 0);
  const [commentCount, setCommentCount] = useState(props.episode.commentCount ?? 0);
  const [favoriteCount, setFavoriteCount] = useState(props.series.followCount ?? 0);
  const [danmakuList, setDanmakuList] = useState<Danmaku[]>([]);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const idleTimer = useRef(0);
  const seeked = useRef(false);
  /** 进度条拖拽：拖拽中只更新 UI 预览，松手才写一次 currentTime（macOS WKWebView 连续 seek 会冲垮音频管线导致失声）。 */
  const scrubRef = useRef({ active: false, wasPlaying: false, pending: 0, kick: false });
  const scrubTimer = useRef(0);
  const pressRef = useRef<{ x: number; y: number; dragging: boolean } | null>(null);
  /** 原生全屏状态可能滞后：以本机期望值优先，切换中的回读不覆盖。 */
  const fsDesired = useRef(false);
  const fsSwitchAt = useRef(0);
  /** 弹幕行道占用：row -> 弹幕身份；空行才分配给新弹幕，保证每行同时最多一条。 */
  const dmRows = useRef<Map<number, string>>(new Map());
  /** 每条弹幕的随机颜色：首次出现时按调色板取色并缓存，重渲染不跳色。 */
  const dmColors = useRef<Map<string, string>>(new Map());
  const clickTimer = useRef(0);

  const qualities = info.data?.qualities ?? [];
  const quality = prefs.quality;
  const url = qualities.find((entry) => entry.name === quality)?.url ?? qualities[0]?.url ?? "";
  const next = nextEpisode(series, episode);
  const likeVideoId = episode.videoId || series.startVideoId;

  useEffect(() => {
    setPlaying(false);
    setTime(0);
    setError("");
    setEpPanel(false);
    setCmtOpen(false);
    setDmPanel(false);
    setDmDraft("");
    setDmEmojiOpen(false);
    setShare(null);
    setDanmakuList([]);
    dmRows.current.clear();
    dmColors.current.clear();
    setLiked(!!episode.liked || !!series.liked);
    setLikeCount(episode.likeCount ?? 0);
    setCommentCount(episode.commentCount ?? 0);
    setFavoriteCount(series.followCount ?? 0);
    seeked.current = false;
    scrubRef.current.active = false;
    scrubRef.current.kick = false;
    window.clearTimeout(scrubTimer.current);
  }, [episode.videoId]);

  useEffect(() => {
    if (info.data && !quality) update({ quality: info.data.default || info.data.qualities[0]?.name || "" });
  }, [info.data, quality, update]);

  // 预取下一集地址（只取址、不预热媒体，省额度）。
  useEffect(() => {
    const target = nextEpisode(series, episode);
    if (target?.videoId) api.prefetch([target.videoId], quality || undefined);
  }, [series, episode, quality]);

  const poke = useCallback(() => {
    setHover(true);
    window.clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => setHover(false), IDLE_MS);
  }, []);
  useEffect(() => { poke(); return () => window.clearTimeout(idleTimer.current); }, [poke]);

  /** 标题条空白处按住也可拖窗。 */
  const startDrag = (event: ReactMouseEvent) => {
    if ((event.target as HTMLElement).closest("button, input, a, select")) return;
    event.preventDefault();
    poke();
    shell.startDragging();
  };

  // 进度保存：每 5 秒 + 暂停/切集/离开时立即落盘。
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const tick = window.setInterval(() => {
      if (!video.paused && video.currentTime > 1) api.saveProgress(series, episode.index, episode.videoId, video.currentTime, false);
    }, 5000);
    return () => {
      window.clearInterval(tick);
      if (video.currentTime > 1) api.saveProgress(series, episode.index, episode.videoId, video.currentTime, true);
    };
  }, [series, episode]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.playbackRate = prefs.rate;
    video.volume = prefs.volume;
    video.muted = prefs.muted;
  }, [prefs.rate, prefs.volume, prefs.muted]);

  /* timeupdate 兜底时钟：分片流 seek 挂起 / 软解音视频错拍时，浏览器长时间不派发
     timeupdate（画面在走、事件不来），进度条与弹幕时间窗一起停摆——弹幕数据其实已由
     心跳拉到，只是 nowMs 不推进、时间窗过滤后恒为空。与主工程 PlayerView 同策略：
     只在「确实在播放且事件静默超过 400ms」时读 media.currentTime 补一拍，正常路径不触发。 */
  useEffect(() => {
    const media = videoRef.current;
    if (!media) return;
    let lastEventAt = performance.now();
    const mark = () => { lastEventAt = performance.now(); };
    media.addEventListener("timeupdate", mark);
    const timer = window.setInterval(() => {
      if (performance.now() - lastEventAt < 400) return;
      if (media.paused || media.ended) return;
      if (!((media.currentTime || 0) > 0)) return;
      lastEventAt = performance.now();
      setTime(media.currentTime || 0);
    }, 250);
    return () => {
      media.removeEventListener("timeupdate", mark);
      window.clearInterval(timer);
    };
  }, []);

  /* 弹幕按「分钟窗」取数：上游 count=90 单次封顶，一次拉整集会让前段吃满、后段归零
     （实测 602s 的剧整集窗口只回 1 条，分窗能拿 17+ 条）。当前分钟 + 下一分钟随播放推进补窗。 */
  const dmWindows = useRef(new Set<number>());
  const dmPending = useRef(new Map<number, number>());

  const fetchDanmakuWindow = useCallback(async (minute: number) => {
    if (!prefs.dmOn || !series.id || !episode.videoId || minute < 0) return;
    if (dmWindows.current.has(minute)) return;
    const retryAt = dmPending.current.get(minute) ?? 0;
    if (Date.now() < retryAt) return;
    dmPending.current.set(minute, Date.now() + DM_RETRY_MS);
    let list: Danmaku[] | null = null;
    try {
      list = await Promise.race([
        api.danmaku(series.id, episode.videoId, minute * 60000, (minute + 1) * 60000),
        new Promise<null>((resolve) => { window.setTimeout(() => resolve(null), DM_FETCH_TIMEOUT_MS); }),
      ]);
    } catch {
      list = null;
    }
    if (!Array.isArray(list)) return;
    dmWindows.current.add(minute);
    dmPending.current.delete(minute);
    setDanmakuList((prev) => {
      const seen = new Set<string>();
      const merged = [...prev, ...list].filter((item) => {
        const key = item.id || `${item.timeMs}-${item.text}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      merged.sort((a, b) => a.timeMs - b.timeMs);
      return merged;
    });
  }, [prefs.dmOn, series.id, episode.videoId]);

  /* 弹幕心跳：每 400ms 一拍补窗。timeupdate 在部分源 / 软解路径上不派发，这里直接读 media.currentTime。 */
  useEffect(() => {
    if (!prefs.dmOn) return;
    const timer = window.setInterval(() => {
      const media = videoRef.current;
      if (!media) return;
      const minute = Math.floor((media.currentTime || 0) / 60);
      void fetchDanmakuWindow(minute);
      void fetchDanmakuWindow(minute + 1);
    }, 400);
    return () => window.clearInterval(timer);
  }, [prefs.dmOn, fetchDanmakuWindow]);

  /* 换集 / 换剧：清空列表与窗口记账，别把上一集的时间轴当成本集。 */
  useEffect(() => {
    setDanmakuList([]);
    dmWindows.current.clear();
    dmPending.current.clear();
    dmRows.current.clear();
    dmColors.current.clear();
  }, [series.id, episode.videoId]);

  /* 原生全屏：宿主 runtime 返回 Promise，不能用 document.fullscreenElement 判断。 */
  const syncFullscreen = useCallback(() => {
    const apply = (state: boolean) => {
      if (Date.now() - fsSwitchAt.current < 800 && state !== fsDesired.current) return;
      fsDesired.current = state;
      setFullscreen(state);
    };
    const value = shell.isFullscreen();
    if (value && typeof (value as Promise<boolean>).then === "function") {
      (value as Promise<boolean>).then((state) => apply(!!state), () => {});
    } else {
      apply(!!value);
    }
  }, []);
  useEffect(() => {
    syncFullscreen();
    document.addEventListener("fullscreenchange", syncFullscreen);
    const poll = window.setInterval(() => {
      if (Date.now() - fsSwitchAt.current >= 800) syncFullscreen();
    }, 1500);
    return () => {
      document.removeEventListener("fullscreenchange", syncFullscreen);
      window.clearInterval(poll);
    };
  }, [syncFullscreen]);

  const toggleFullscreen = useCallback(async () => {
    const actual = await Promise.resolve(shell.isFullscreen()).catch(() => undefined);
    const shouldExit = fsDesired.current || actual === true;
    fsSwitchAt.current = Date.now();
    fsDesired.current = !shouldExit;
    setFullscreen(!shouldExit);
    await Promise.resolve(shell.fullscreen(!shouldExit)).catch(() => {});
    window.setTimeout(syncFullscreen, 600);
  }, [syncFullscreen]);

  const toggle = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) void video.play().catch(() => setError("无法开始播放，稍后再试"));
    else video.pause();
  }, []);

  const seek = useCallback((delta: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.currentTime = Math.min(Math.max(0, video.currentTime + delta), video.duration || 0);
    poke();
  }, [poke]);

  /** 进度条按下：记下拖拽前播放态并暂停，拖拽期间不再连续写 video.currentTime。 */
  const scrubStart = (event: ReactPointerEvent<HTMLInputElement>) => {
    const video = videoRef.current;
    if (!video) return;
    const scrub = scrubRef.current;
    window.clearTimeout(scrubTimer.current);
    scrub.active = true;
    scrub.kick = false;
    scrub.pending = Number(event.currentTarget.value);
    scrub.wasPlaying = !video.paused && !video.ended;
    if (scrub.wasPlaying) video.pause();
    poke();
  };

  /** 拖拽中只更新 UI/待落点；键盘方向键等非拖拽变更合并 90ms 后单次 seek。 */
  const scrubInput = (event: ReactChangeEvent<HTMLInputElement>) => {
    const value = Number(event.target.value);
    setTime(value);
    const scrub = scrubRef.current;
    if (scrub.active) {
      scrub.pending = value;
      return;
    }
    scrub.pending = value;
    window.clearTimeout(scrubTimer.current);
    scrubTimer.current = window.setTimeout(() => {
      const video = videoRef.current;
      if (!video || scrubRef.current.active) return;
      try { video.currentTime = scrub.pending; } catch { /* 目标不可达忽略 */ }
      scrubRef.current.kick = true;
    }, 90);
  };

  /** 松手/取消：一次性 seek 并恢复拖拽前的播放态。 */
  const scrubEnd = (commit: boolean) => {
    const scrub = scrubRef.current;
    if (!scrub.active) return;
    scrub.active = false;
    window.clearTimeout(scrubTimer.current);
    const video = videoRef.current;
    if (!video) return;
    if (commit) {
      try { video.currentTime = scrub.pending; } catch { /* 目标不可达忽略 */ }
      setTime(scrub.pending);
      scrub.kick = true;
    }
    if (scrub.wasPlaying) void video.play().catch(() => {});
  };

  const jump = (target: Episode) => {
    const video = videoRef.current;
    if (video && video.currentTime > 1) api.saveProgress(series, episode.index, episode.videoId, video.currentTime, true);
    setEpisode(target);
    setPlaying(false);
    setTime(0);
  };

  /**
   * 整窗拖拽：mousedown 只记起点；位移超阈值才发起原生拖动；阈值内松开走单击暂停。
   * 按钮/滑杆/select/抽屉/选集弹框不参与拖拽，标题条有自己的拖拽入口。
   */
  const onPlayerMouseDown = (event: ReactMouseEvent) => {
    if (event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest("button, input, select, a, .player-grip, .episode-pop, .cmt-overlay, .share-pop, .dm-panel")) return;
    pressRef.current = { x: event.screenX, y: event.screenY, dragging: false };
    poke();
  };
  useEffect(() => {
    const onMove = (event: MouseEvent) => {
      const press = pressRef.current;
      if (!press || press.dragging) return;
      if (event.buttons !== 1) { pressRef.current = null; return; }
      if (Math.hypot(event.screenX - press.x, event.screenY - press.y) <= DRAG_SLOP) return;
      press.dragging = true;
      // 全屏没有"移动窗口"的语义，但仍记账：这次按下不算单击。
      if (fullscreen) return;
      shell.startDragging();
    };
    const onUp = (event: MouseEvent) => {
      const press = pressRef.current;
      pressRef.current = null;
      if (!press || press.dragging || event.button !== 0) return;
      if (Math.hypot(event.screenX - press.x, event.screenY - press.y) > DRAG_SLOP) return;
      if (cmtOpen || share || epPanel || dmPanel) return;
      // 延迟一小拍：双击时由 dblclick 取消这次单击，避免「双击全屏」顺手暂停。
      window.clearTimeout(clickTimer.current);
      clickTimer.current = window.setTimeout(toggle, 210);
    };
    window.addEventListener("mousemove", onMove, true);
    window.addEventListener("mouseup", onUp, true);
    return () => {
      window.removeEventListener("mousemove", onMove, true);
      window.removeEventListener("mouseup", onUp, true);
      window.clearTimeout(clickTimer.current);
    };
  }, [fullscreen, toggle, cmtOpen, share, epPanel, dmPanel]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // 优先级：评论抽屉 → 分享 → 选集弹框 → 弹幕设置 → 退出全屏 → 返回详情。
        if (cmtOpen) { event.preventDefault(); event.stopPropagation(); setCmtOpen(false); poke(); return; }
        if (share) { event.preventDefault(); event.stopPropagation(); setShare(null); poke(); return; }
        if (epPanel) { event.preventDefault(); event.stopPropagation(); setEpPanel(false); poke(); return; }
        if (dmPanel) { event.preventDefault(); event.stopPropagation(); setDmPanel(false); poke(); return; }
        if (fullscreen) { event.preventDefault(); event.stopPropagation(); void toggleFullscreen(); poke(); return; }
        props.nav.back(); poke(); return;
      }
      switch (event.key) {
        case " ": event.preventDefault(); toggle(); break;
        case "ArrowLeft": seek(-10); break;
        case "ArrowRight": seek(10); break;
        case "ArrowUp": event.preventDefault(); update({ rate: Math.min(3, Number((prefs.rate + 0.25).toFixed(2))) }); break;
        case "ArrowDown": event.preventDefault(); update({ rate: Math.max(0.5, Number((prefs.rate - 0.25).toFixed(2))) }); break;
        case "m": case "M": update({ muted: !prefs.muted }); break;
        case "f": case "F": void toggleFullscreen(); break;
        default: break;
      }
      poke();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props.nav, poke, cmtOpen, share, epPanel, dmPanel, fullscreen, toggleFullscreen, toggle, seek, prefs.rate, prefs.muted, update]);

  /** 身份按完整列表算（不按时间窗过滤后的 index），否则换 key 会重新入场、造成闪现。 */
  const dmEntries = useMemo(() => {
    const sorted = [...danmakuList].sort((a, b) => a.timeMs - b.timeMs);
    return sorted.map((item) => ({
      item,
      key: item.id || `${item.timeMs}-${item.text}`,
    }));
  }, [danmakuList]);

  const nowMs = time * 1000;
  const dmActive = useMemo(() => {
    if (!prefs.dmOn) { dmRows.current.clear(); return []; }
    const visible = dmEntries.filter(
      (entry) => entry.item.timeMs <= nowMs && entry.item.timeMs > nowMs - DM_BUBBLE_MS,
    );
    const alive = new Set(visible.map((entry) => entry.key));
    // 回收已结束弹幕占用的行；行道身份稳定，不因 timeupdate 重排。
    for (const [row, key] of dmRows.current) {
      if (!alive.has(key)) dmRows.current.delete(row);
    }
    const result: Array<{ key: string; item: Danmaku; row: number; color: string }> = [];
    for (const entry of visible) {
      let row = [...dmRows.current].find(([, key]) => key === entry.key)?.[0];
      if (row === undefined) {
        // 找不到空行就丢弃这条（宁可少显示，也绝不重叠）。
        for (let index = 0; index < DM_ROWS; index += 1) {
          if (!dmRows.current.has(index)) { row = index; break; }
        }
        if (row === undefined) continue;
        dmRows.current.set(row, entry.key);
      }
      let color = dmColors.current.get(entry.key);
      if (!color) {
        color = DM_COLORS[Math.floor(Math.random() * DM_COLORS.length)];
        dmColors.current.set(entry.key, color);
      }
      result.push({ key: entry.key, item: entry.item, row, color });
    }
    return result;
  }, [dmEntries, nowMs, prefs.dmOn]);

  const toggleLike = () => {
    const next = !liked;
    setLiked(next);
    setLikeCount((value) => Math.max(0, value + (next ? 1 : -1)));
    void api.setLike(series.id, likeVideoId, next).catch(() => {
      setLiked(!next);
      setLikeCount((value) => Math.max(0, value + (next ? -1 : 1)));
      toast("点赞失败");
    });
  };
  const toggleFavorite = () => {
    const next = !favorited;
    setFavorited(next);
    setFavoriteCount((value) => Math.max(0, value + (next ? 1 : -1)));
    void api.setFavorite(series.id, next).catch(() => {
      setFavorited(!next);
      setFavoriteCount((value) => Math.max(0, value + (next ? -1 : 1)));
      toast("操作失败");
    });
  };
  const doShare = async () => {
    setShare({ status: "loading", text: "", url: "" });
    try {
      const result = await api.shareLink({ id: series.id, title: series.title }, episode.videoId);
      setShare({ status: "ready", text: result.text, url: result.url });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      setShare({ status: "error", text: "", url: "" });
      toast(message.includes("@login:") ? "请先登录后再分享" : "分享链接生成失败");
    }
  };
  const copyShare = () => {
    if (!share) return;
    shell.clipboard(share.text || share.url);
    toast("分享文案已复制");
    setShare(null);
  };
  const sendDanmaku = async () => {
    const text = (dmInputRef.current?.value() ?? dmDraft).trim();
    if (!text || dmSending) return;
    setDmSending(true);
    try {
      const at = Math.max(0, Math.floor(time * 1000));
      const created = await api.sendDanmaku(series.id, episode.videoId, text, at);
      // 乐观插入本地列表，立刻可见；行道分配器会自动给它安排空行。
      setDanmakuList((prev) => [...prev, created]);
      dmInputRef.current?.clear();
      setDmDraft("");
      setDmEmojiOpen(false);
      toast("弹幕已发送");
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      toast(message.includes("@login:") ? "请先登录后再发弹幕" : "弹幕发送失败");
    } finally {
      setDmSending(false);
    }
  };

  return (
    <div
      className={`player${hover ? " show" : ""}${fullscreen ? " is-fullscreen" : ""}`}
      onMouseDown={onPlayerMouseDown}
      onMouseMove={poke}
      onDoubleClick={(event) => {
        if ((event.target as HTMLElement).closest("button, input, select, a, .episode-pop, .cmt-overlay, .dm-panel, .share-pop")) return;
        window.clearTimeout(clickTimer.current);
        void toggleFullscreen();
        poke();
      }}
    >
      <video
        ref={videoRef}
        src={url}
        className="player-video"
        playsInline
        autoPlay
        onLoadedMetadata={(event) => {
          const video = event.currentTarget;
          setDuration(video.duration || episode.duration || 0);
          if (!seeked.current) {
            seeked.current = true;
            const resume = info.data?.resumeSec ?? 0;
            if (resume > 1 && resume < (video.duration || Infinity) - 5) video.currentTime = resume;
          }
          video.playbackRate = prefs.rate;
          video.volume = prefs.volume;
          video.muted = prefs.muted;
        }}
        onPlay={() => { setPlaying(true); setError(""); }}
        onPause={() => {
          setPlaying(false);
          const video = videoRef.current;
          if (video && video.currentTime > 1) api.saveProgress(series, episode.index, episode.videoId, video.currentTime, true);
        }}
        onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
        onSeeked={(event) => {
          const video = event.currentTarget;
          const scrub = scrubRef.current;
          if (!scrub.kick) return;
          scrub.kick = false;
          // 兜底：macOS WKWebView/AVFoundation 偶发在 seek 后掐断音频输出（画面继续走、声音消失）。
          // 用一次 muted 抖动强制重挂音频输出；只在非暂停、非静音时做。
          if (video.paused || video.muted || video.volume <= 0) return;
          video.muted = true;
          window.requestAnimationFrame(() => {
            if (videoRef.current === video) video.muted = false;
          });
        }}
        onError={() => setError("这一集暂时无法播放，可能已下线或需要重新取址")}
        onEnded={() => { if (next) jump(next); else toast("已是最后一集"); }}
      />

      {prefs.dmOn ? (
        <div className="danmaku-layer" aria-hidden style={{ opacity: dmOpacity }}>
          {dmActive.map((entry) => (
            <span
              key={entry.key}
              className="dm-lane"
              style={{
                // 每行独占一条：纵向铺满画面，8 行等距固定间隔。
                top: `${DM_ROW_TOP + entry.row * (DM_ROW_SPAN / DM_ROWS)}%`,
                animationDuration: `${DM_BUBBLE_MS / 1000}s`,
              }}
            >
              <span
                className="dm-item"
                style={{
                  color: entry.color,
                  fontSize: `${dmSize}px`,
                  animationDuration: `${DM_BUBBLE_MS / 1000}s`,
                }}
              >
                <EmojiText text={entry.item.text} size={dmSize} />
              </span>
            </span>
          ))}
        </div>
      ) : null}

      {!url && !error ? <div className="player-loading"><Spinner label="正在准备播放" /></div> : null}
      {error ? (
        <div className="player-error">
          <p>{error}</p>
          <button className="btn" type="button" onClick={() => props.nav.back()}>返回详情</button>
        </div>
      ) : null}

      <div className="player-grip" onMouseDown={startDrag} title="按住此处拖动窗口">
        <span className="player-grip-mark">AURORA / PLAYER</span>
        <span className="player-grip-name">{series.title} · 第 {episode.index} 集</span>
        <span className="player-grip-hint">按住画面或此栏拖动窗口</span>
        <div className="player-grip-controls">
          <button className="win-btn" type="button" title="最小化" onClick={() => shell.minimise()}><Icon name="minus" size={13} /></button>
          <button className="win-btn" type="button" title={maximised ? "还原" : "最大化"} onClick={toggleMaximise}>
            <Icon name={maximised ? "restore" : "square"} size={12} />
          </button>
          <button className="win-btn close" type="button" title="关闭" onClick={() => shell.close()}><Icon name="close" size={13} /></button>
        </div>
      </div>

      <div className="player-top">
        <button className="player-icon back" type="button" onClick={() => props.nav.back()} title="返回"><Icon name="back" size={18} /></button>
        <div className="player-title">
          <b>{series.title}</b>
          <span>第 {episode.index} 集</span>
        </div>
      </div>

      {/* 右下操作区：点赞 / 评论 / 收藏 / 分享；图标下方显示数量 */}
      <div className="player-social">
        <button className={`social-btn${liked ? " on" : ""}`} type="button" title={liked ? "取消点赞" : "点赞"} onClick={toggleLike}>
          <Icon name="thumb" size={19} filled={liked} />
          <span>点赞</span>
          <em>{formatCount(likeCount)}</em>
        </button>
        <button className={`social-btn${cmtOpen ? " on" : ""}`} type="button" title="评论" onClick={() => setCmtOpen(true)}>
          <Icon name="comment" size={19} />
          <span>评论</span>
          <em>{formatCount(commentCount)}</em>
        </button>
        <button className={`social-btn${favorited ? " on" : ""}`} type="button" title={favorited ? "取消收藏" : "收藏"} onClick={toggleFavorite}>
          <Icon name="bookmark" size={19} filled={favorited} />
          <span>收藏</span>
          <em>{formatCount(favoriteCount)}</em>
        </button>
        <button className={`social-btn${share ? " on" : ""}`} type="button" title="分享" onClick={() => void doShare()}>
          <Icon name="share" size={19} />
          <span>分享</span>
        </button>
        {share ? (
          <div className="share-pop" onMouseDown={(event) => event.stopPropagation()}>
            <div className="share-pop-head">分享这一段</div>
            <div className="share-rule" />
            {share.status === "loading" ? <div className="share-hint">正在生成短链…</div> : null}
            {share.status === "error" ? <div className="share-hint">生成失败，请稍后重试</div> : null}
            {share.status === "ready" ? (
              <>
                <div className="share-text">{share.text || series.title}</div>
                <div className="share-url">{share.url}</div>
                <div className="share-actions">
                  <button className="btn primary" type="button" onClick={copyShare}>复制文案</button>
                  <button className="btn" type="button" onClick={() => setShare(null)}>关闭</button>
                </div>
              </>
            ) : null}
          </div>
        ) : null}
      </div>

      {dmPanel ? (
        <div className="dm-panel" onMouseDown={(event) => event.stopPropagation()}>
          <div className="dm-panel-head">
            <Icon name="danmaku" size={14} /> <b>弹幕设置</b>
            <button className="player-icon" type="button" title="关闭" onClick={() => setDmPanel(false)}><Icon name="close" size={13} /></button>
          </div>
          <div className="dm-panel-rule" />
          <div className="dm-panel-body">
            <div className="dm-setting-row">
              <span>显示弹幕</span>
              <button
                className={`switch${prefs.dmOn ? " on" : ""}`}
                type="button"
                role="switch"
                aria-checked={prefs.dmOn}
                onClick={() => update({ dmOn: !prefs.dmOn })}
              ><i /></button>
            </div>
            <div className="dm-setting-row">
              <span>不透明度 <em>{Math.round(dmOpacity * 100)}%</em></span>
              <input
                type="range" min={0.2} max={1} step={0.05} value={dmOpacity}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  setDmOpacity(value);
                  localStorage.setItem(DM_OPACITY_KEY, String(value));
                }}
              />
            </div>
            <div className="dm-setting-row">
              <span>字体大小 <em>{dmSize}px</em></span>
              <input
                type="range" min={11} max={28} step={1} value={dmSize}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  setDmSize(value);
                  localStorage.setItem(DM_SIZE_KEY, String(value));
                }}
              />
            </div>
          </div>
        </div>
      ) : null}

      {epPanel ? (
        <div className="episode-pop" onMouseDown={(event) => event.stopPropagation()}>
          <div className="episode-pop-head">
            <b>选集</b>
            <span>{series.title}</span>
            <button className="player-icon" type="button" title="关闭选集" onClick={() => setEpPanel(false)}><Icon name="close" size={13} /></button>
          </div>
          <div className="pop-rule" />
          <div className="episode-pop-grid">
            {series.episodes.map((item) => (
              <button
                key={`${item.index}-${item.videoId}`}
                className={`${item.videoId === episode.videoId ? "on " : ""}${item.locked ? "locked" : ""}`}
                type="button"
                disabled={item.locked}
                title={item.locked ? "未解锁" : item.title}
                onClick={() => { jump(item); setEpPanel(false); }}
              >
                {String(item.index).padStart(2, "0")}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="player-bottom">
        <input
          className="player-progress"
          type="range"
          min={0}
          max={Math.max(1, duration)}
          step={0.1}
          value={time}
          style={{ "--played": `${duration ? Math.min(100, (time / duration) * 100) : 0}%` } as CSSProperties}
          onPointerDown={scrubStart}
          onChange={scrubInput}
          onPointerUp={() => scrubEnd(true)}
          onPointerCancel={() => scrubEnd(false)}
        />
        <div className="player-bar">
          <button className="player-icon primary" type="button" onClick={toggle} title={playing ? "暂停" : "播放"}>
            <Icon name={playing ? "pause" : "play"} size={18} filled />
          </button>
          <button className="player-icon" type="button" onClick={() => seek(-10)} title="后退 10 秒"><span className="seek">−10</span></button>
          <button className="player-icon" type="button" onClick={() => seek(10)} title="前进 10 秒"><span className="seek">+10</span></button>
          <button className="player-icon" type="button" disabled={!next} title="下一集" onClick={() => next && jump(next)}>
            <Icon name="next" size={17} />
          </button>
          <span className="player-time">{clock(time)} <i>/</i> {clock(duration)}</span>

          {/* 中间：发弹幕（输入框 + 表情 + 发送），随弹幕开关显隐 */}
          {prefs.dmOn ? (
            <div className="dm-compose" onMouseDown={(event) => event.stopPropagation()} onMouseMove={poke}>
              {dmEmojiOpen ? (
                <div className="dm-emoji-picker">
                  {EMOJI_TOKENS.map((token) => (
                    <button key={token} type="button" title={token} onClick={() => dmInputRef.current?.insertEmoji(token)}>
                      <img src={emojiSrc(token)} alt={token} draggable={false} />
                    </button>
                  ))}
                </div>
              ) : null}
              <button
                className="dm-emoji-btn"
                type="button"
                title="选择表情"
                onClick={() => { setDmEmojiOpen((value) => !value); poke(); }}
              >☺</button>
              <RichInput
                ref={dmInputRef}
                className="dm-rich-input"
                placeholder="发个弹幕…"
                onChange={setDmDraft}
                onEnter={() => void sendDanmaku()}
                onEscape={() => { setDmEmojiOpen(false); dmInputRef.current?.focus(); }}
              />
              <button className="dm-send" type="button" disabled={!dmDraft.trim() || dmSending} onClick={() => void sendDanmaku()}>
                {dmSending ? "…" : "发送"}
              </button>
            </div>
          ) : null}

          <span className="player-spacer" />
          {/* 清晰度移到倍速左侧 */}
          {qualities.length > 1 ? (
            <select
              className="player-select"
              value={qualities.some((entry) => entry.name === quality) ? quality : (qualities[0]?.name ?? "")}
              onChange={(event) => { update({ quality: event.target.value }); event.currentTarget.blur(); }}
              title="清晰度"
            >
              {qualities.map((entry) => <option key={entry.name} value={entry.name}>{entry.name}</option>)}
            </select>
          ) : null}
          <select
            className="player-select rate-select"
            value={prefs.rate}
            title="播放倍速"
            onChange={(event) => { update({ rate: Number(event.target.value) }); event.currentTarget.blur(); }}
          >
            {[0.5, 0.75, 1, 1.25, 1.5, 2, 3].map((rate) => (
              <option key={rate} value={rate}>{rate}×</option>
            ))}
          </select>
          <div className="volume-control">
            <button className="player-icon" type="button" onClick={() => update({ muted: !prefs.muted })} title={prefs.muted ? "取消静音" : "静音"}>
              <Icon name={prefs.muted || prefs.volume === 0 ? "mute" : "volume"} size={17} />
            </button>
            <input
              className="volume-range"
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={prefs.volume}
              title={`音量 ${Math.round(prefs.volume * 100)}%`}
              onChange={(event) => {
                const value = Number(event.target.value);
                update({ volume: value, muted: value === 0 });
              }}
            />
          </div>
          <button
            className={`player-icon${dmPanel ? " on" : ""}`}
            type="button"
            title="弹幕设置"
            onClick={() => { setDmPanel((value) => !value); setEpPanel(false); poke(); }}
          >
            <Icon name="danmaku" size={17} />
          </button>
          <button
            className={`player-icon${epPanel ? " on" : ""}`}
            type="button"
            title="选集"
            onClick={() => setEpPanel((value) => !value)}
          >
            <Icon name="episodes" size={16} />
          </button>
          <button className="player-icon" type="button" title={fullscreen ? "退出全屏" : "全屏"} onClick={() => void toggleFullscreen()}>
            <Icon name={fullscreen ? "compress" : "expand"} size={16} />
          </button>
        </div>
      </div>

      {cmtOpen ? (
        <CommentDrawer
          seriesId={series.id}
          videoId={episode.videoId}
          onClose={() => setCmtOpen(false)}
          onCommentAdded={() => setCommentCount((value) => value + 1)}
        />
      ) : null}
    </div>
  );
}

function nextEpisode(series: Series, episode: Episode): Episode | null {
  const list = series.episodes.filter((entry) => !entry.locked && entry.videoId);
  const index = list.findIndex((entry) => entry.videoId === episode.videoId);
  return index >= 0 ? list[index + 1] ?? null : null;
}

function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds || 0));
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

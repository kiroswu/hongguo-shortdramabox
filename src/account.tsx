/**
 * 账户面板：登录 / 扫码登录 / 刷新资料 / 消息中心 / 退出登录。
 *
 * 登录态由宿主持有（桌面 = account.json；蜂巢设备 = 该设备的账户槽）。
 * 本面板每次挂载都向宿主读一次，并在窗口重新获得焦点 / 可见时对齐，
 * 因此换皮肤（另一份前端重新加载）后自动呈现同一登录态，不需要额外同步。
 *
 * 视觉契约：只输出固定的 `acct-*` class 词汇，配色 / 字体 / 圆角 / 动效
 * 全部由各皮肤自己的 styles.css 定义，保证与皮肤设计语言一致。
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { call } from "./bridge";
import { toast } from "./toast";

/* ------------------------------------------------------------------ */
/* 宿主数据结构（与 frontend/src/api/types.ts 对齐）                    */
/* ------------------------------------------------------------------ */

export interface AccountProfile {
  userId: string;
  userName: string;
  avatarUrl: string;
  mobile: string;
  loginAt: number;
}

export interface AccountStatus {
  loggedIn: boolean;
  account: AccountProfile | null;
  scope: string;
  share: boolean;
  /** 当前请求是否使用主机共享账户（只能用不能改）；共用开着但主机未登录时为 false。 */
  readonly?: boolean;
}

type LoginOutcome =
  | { kind: "success"; account: AccountProfile }
  | { kind: "mfa"; retryTag: string; smsCodeKey: string; channelMobile: string; smsContent: string; tips: string }
  | { kind: "mfaWaiting" }
  | { kind: "mfaIdle" };

interface QrStart {
  loginId: string;
  image: string;
  expiresIn: number;
}

type QrPhase = "pending" | "scanned" | "signedIn" | "expired";

interface QrPoll {
  status: QrPhase;
  account?: AccountProfile;
}

export interface MessageItem {
  id: string;
  kind: string;
  title: string;
  body: string;
  seriesId: string;
  videoId: string;
  route: string;
  avatar: string;
  userName: string;
  createdAt: number;
  read: boolean;
}

export interface MessageState {
  items: MessageItem[];
  unread: number;
  total: number;
  localUnread?: number;
  needLogin?: boolean;
}

/* ------------------------------------------------------------------ */
/* 常量与工具                                                          */
/* ------------------------------------------------------------------ */

const MFA_POLL_MS = 3000;
const MFA_TIMEOUT_MS = 5 * 60_000;
const QR_POLL_MS = 1500;

type Filter = "all" | "comment" | "like" | "mention" | "system";

const FILTERS: Array<{ id: Filter; name: string }> = [
  { id: "all", name: "全部" },
  { id: "comment", name: "评论" },
  { id: "like", name: "赞和收藏" },
  { id: "mention", name: "@我" },
  { id: "system", name: "系统" },
];

const KIND_LABEL: Record<string, string> = {
  comment: "评论",
  like: "赞",
  collect: "收藏",
  mention: "@我",
  ai: "小果AI",
  creator: "创作者",
  system: "系统",
  interaction: "互动",
  follow: "追更",
  reserve: "预约",
};

/** 宿主错误是字符串，浏览器侧是 Error；统一成一句可读文案。 */
function clean(reason: unknown): string {
  if (typeof reason === "string" && reason.trim()) return reason;
  if (reason instanceof Error && reason.message) return reason.message;
  return "操作失败，请稍后再试";
}

/** 蜂巢浏览器里账户写操作可能被主机共享开关锁定（与 frontend 的 canManageAccount 同口径）。 */
function isHiveBrowser(): boolean {
  try {
    return (window as unknown as { __hgHive?: boolean }).__hgHive === true
      || document.documentElement.classList.contains("hive");
  } catch {
    return false;
  }
}

function relTime(ts: number): string {
  if (!ts) return "";
  const diff = Date.now() - ts;
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  if (diff < 7 * 86_400_000) return `${Math.floor(diff / 86_400_000)} 天前`;
  const date = new Date(ts);
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
}

function kindGlyph(kind: string): string {
  if (kind === "like") return "heart";
  if (kind === "collect") return "bookmark";
  if (kind === "comment" || kind === "creator") return "comment";
  if (kind === "mention") return "at";
  if (kind === "ai") return "spark";
  return "bell";
}

/* ------------------------------------------------------------------ */
/* 图标（自带一份，避免依赖各皮肤 ui.tsx 的图标集差异）                 */
/* ------------------------------------------------------------------ */

const GLYPHS: Record<string, ReactNode> = {
  user: <><circle cx="12" cy="8" r="3.6" /><path d="M5 20c0-3.6 3.1-6.2 7-6.2s7 2.6 7 6.2" /></>,
  mail: <><rect x="3" y="5.5" width="18" height="13" rx="2.2" /><path d="m4 7 8 5.6L20 7" /></>,
  refresh: <><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 5v6h-6" /></>,
  logout: <><path d="M14 5H6.5A1.5 1.5 0 0 0 5 6.5v11A1.5 1.5 0 0 0 6.5 19H14" /><path d="M10 12h10M16.5 8.5 20 12l-3.5 3.5" /></>,
  login: <><path d="M10 5h7.5A1.5 1.5 0 0 1 19 6.5v11a1.5 1.5 0 0 1-1.5 1.5H10" /><path d="M4 12h10M10.5 8.5 14 12l-3.5 3.5" /></>,
  qr: <><rect x="4" y="4" width="6.5" height="6.5" /><rect x="13.5" y="4" width="6.5" height="6.5" /><rect x="4" y="13.5" width="6.5" height="6.5" /><path d="M13.5 13.5h3v3h-3zM20 20h-1.5M20 16.5V18" /></>,
  lock: <><rect x="5" y="10" width="14" height="10" rx="2" /><path d="M8.5 10V7.5a3.5 3.5 0 0 1 7 0V10" /></>,
  shield: <path d="M12 3.5 19 6v5.5c0 4.2-2.8 7.6-7 9-4.2-1.4-7-4.8-7-9V6l7-2.5Z" />,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  check: <path d="M5 12.5 9.5 17 19 7" />,
  "check-check": <><path d="M3 12.5 7 16.5 14 8" /><path d="M11 16.5 12.5 18 21 8" /></>,
  trash: <><path d="M4.5 7h15M9 7V5h6v2" /><path d="M6.5 7l1 12.5h9L17.5 7" /></>,
  left: <path d="M15 5l-7 7 7 7" />,
  comment: <path d="M4 5h16v11H9l-5 4V5Z" />,
  heart: <path d="M12 20s-7-4.4-7-9.2A3.8 3.8 0 0 1 12 8a3.8 3.8 0 0 1 7 2.8C19 15.6 12 20 12 20Z" />,
  bookmark: <path d="M7 4h10v16l-5-3.6L7 20V4Z" />,
  bell: <><path d="M6.5 16V10a5.5 5.5 0 0 1 11 0v6l1.5 2h-14l1.5-2Z" /><path d="M10 20a2 2 0 0 0 4 0" /></>,
  at: <><circle cx="12" cy="12" r="3.5" /><path d="M15.5 8.5v4a3 3 0 0 0 6 0V12a9 9 0 1 0-3.2 6.9" /></>,
  spark: <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z" />,
};

function Glyph(props: { name: string; size?: number; className?: string }) {
  const size = props.size ?? 16;
  return (
    <svg
      className={props.className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {GLYPHS[props.name] ?? GLYPHS.bell}
    </svg>
  );
}

/** 头像：加载失败退回人形图标，不依赖皮肤的 Cover。 */
function Avatar(props: { src: string }) {
  const [bad, setBad] = useState(false);
  if (!props.src || bad) return <Glyph name="user" size={20} />;
  return (
    <img
      className="acct-avatar-img"
      src={props.src}
      alt=""
      draggable={false}
      onError={() => setBad(true)}
    />
  );
}

function MsgAvatar(props: { src: string; kind: string }) {
  const [bad, setBad] = useState(false);
  if (!props.src || bad) return <Glyph name={kindGlyph(props.kind)} size={15} />;
  return <img src={props.src} alt="" draggable={false} onError={() => setBad(true)} />;
}

/* ------------------------------------------------------------------ */
/* 账户面板                                                            */
/* ------------------------------------------------------------------ */

export function AccountPanel() {
  const [status, setStatus] = useState<AccountStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [profileBusy, setProfileBusy] = useState(false);
  const [loginOpen, setLoginOpen] = useState(false);
  const [msgOpen, setMsgOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [confirmOut, setConfirmOut] = useState(false);

  const loggedIn = status?.loggedIn === true;
  const profile = status?.account ?? null;
  /** 主机共享账户只读；共用已开但主机未登录（readonly=false）时仍可登录——无头版唯一的建号入口。 */
  const canManage = !isHiveBrowser()
    || (typeof status?.readonly === "boolean" ? !status.readonly : status?.share !== true);

  async function pullUnread() {
    try {
      const state = await call<MessageState>("Messages");
      setUnread((state.unread || 0) + (state.localUnread || 0));
    } catch {
      /* 消息接口不可用时静默：角标缺失不影响账户功能 */
    }
  }

  async function refreshStatus() {
    try {
      const next = await call<AccountStatus>("AccountStatus");
      setStatus(next);
      if (next.loggedIn) void pullUnread();
      else setUnread(0);
    } catch {
      /* 旧版宿主没有账户能力时按未登录呈现 */
    }
  }

  /* 挂载读一次；窗口回到前台再对齐（托盘登录 / 其它窗口登录都能及时反映）。 */
  useEffect(() => {
    void refreshStatus();
    const onFocus = () => void refreshStatus();
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshStatus();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  const refreshProfile = () => {
    if (profileBusy) return;
    setProfileBusy(true);
    void call<AccountStatus>("AccountRefresh").then(
      (next) => {
        setStatus(next);
        toast("资料已更新");
      },
      (cause: unknown) => toast(clean(cause)),
    ).finally(() => setProfileBusy(false));
  };

  /** WebView 的 confirm 恒 false，用「点两次」做退出确认。 */
  const logout = () => {
    if (busy) return;
    if (!confirmOut) {
      setConfirmOut(true);
      window.setTimeout(() => setConfirmOut(false), 3000);
      return;
    }
    setConfirmOut(false);
    setBusy(true);
    void call<{ loggedIn: boolean }>("AccountLogout").then(
      () => {
        setStatus({ loggedIn: false, account: null, scope: "", share: status?.share ?? false });
        setUnread(0);
        toast("已退出登录，历史/收藏已切换为本机数据");
      },
      (cause: unknown) => toast(clean(cause)),
    ).finally(() => setBusy(false));
  };

  const succeed = (account: AccountProfile) => {
    setStatus({
      loggedIn: true,
      account,
      scope: account.userId || account.mobile,
      share: status?.share ?? false,
      // 刚写入登录态的那一路一定可写（无头版浏览器登录 = 写全局槽）。
      readonly: false,
    });
    setLoginOpen(false);
    toast(`已登录：${account.userName || account.mobile || "红果用户"}`);
    void pullUnread();
  };

  const hint = !canManage
    ? "当前使用主机共享的账户，登录 / 退出请在本机操作。"
    : loggedIn
      ? "已登录：历史、收藏、点赞、追更与预约以账号数据为准（写云端，并在本机保留一份镜像）；退出登录后自动切回本机数据。"
      : "未登录：历史、收藏、点赞、追更与预约只保存在本机数据库。登录后改用账号数据，本机原有记录不会被删除。";

  return (
    <div className="acct-panel">
      <div className="acct-row">
        <span className={`acct-avatar${loggedIn ? " acct-on" : ""}`}>
          {loggedIn && profile?.avatarUrl ? <Avatar src={profile.avatarUrl} /> : <Glyph name="user" size={20} />}
        </span>

        <span className="acct-meta">
          <span className="acct-name">
            {loggedIn ? profile?.userName || profile?.mobile || "已登录" : "未登录"}
          </span>
          <span className="acct-sub">
            {loggedIn ? (
              <>
                用户 ID：<span className="acct-id">{profile?.userId || "-"}</span>
                {profile?.mobile ? <span className="acct-id">· {profile.mobile}</span> : null}
              </>
            ) : (
              "当前使用本机数据（不同步到账号）"
            )}
          </span>
        </span>

        <span className="acct-actions">
          {loggedIn ? (
            <>
              <button
                className="acct-btn acct-mail"
                type="button"
                title={unread > 0 ? `消息中心（${unread} 条未读）` : "消息中心"}
                onClick={() => setMsgOpen(true)}
              >
                <Glyph name="mail" size={14} />
                {unread > 0 ? <span className="acct-badge">{unread > 99 ? "99+" : unread}</span> : null}
              </button>

              {canManage ? (
                <>
                  <button
                    className="acct-btn"
                    type="button"
                    title="重新拉取昵称与头像"
                    disabled={profileBusy || busy}
                    onClick={refreshProfile}
                  >
                    <Glyph name="refresh" size={13} className={profileBusy ? "acct-spin" : undefined} />
                    {profileBusy ? "刷新中…" : "刷新资料"}
                  </button>
                  <button
                    className={`acct-btn acct-danger${confirmOut ? " acct-on" : ""}`}
                    type="button"
                    disabled={busy}
                    onClick={logout}
                  >
                    <Glyph name="logout" size={13} />
                    {confirmOut ? "确认退出" : "退出登录"}
                  </button>
                </>
              ) : (
                <span className="acct-scope"><Glyph name="shield" size={12} /> 主机共享账户</span>
              )}
            </>
          ) : canManage ? (
            <button className="acct-btn acct-primary" type="button" onClick={() => setLoginOpen(true)}>
              <Glyph name="login" size={14} /> 登录
            </button>
          ) : (
            <span className="acct-scope"><Glyph name="shield" size={12} /> 主机未登录</span>
          )}
        </span>
      </div>

      <p className="acct-hint">{hint}</p>

      {loginOpen ? (
        <LoginDialog
          onClose={() => setLoginOpen(false)}
          onSuccess={succeed}
          readonly={!canManage}
        />
      ) : null}
      {msgOpen ? (
        <MessageDialog
          onClose={() => {
            setMsgOpen(false);
            void pullUnread();
          }}
        />
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 登录弹框：短信（含 MFA）与扫码两条通道                              */
/* ------------------------------------------------------------------ */

type Step =
  | { kind: "phone" }
  | { kind: "code" }
  | { kind: "mfa"; channel: string; content: string; tips: string };

function LoginDialog(props: {
  onClose: () => void;
  onSuccess: (account: AccountProfile) => void;
  readonly: boolean;
}) {
  const [tab, setTab] = useState<"sms" | "qr">("sms");
  const [step, setStep] = useState<Step>({ kind: "phone" });
  const [mobile, setMobile] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [countdown, setCountdown] = useState(0);
  const [left, setLeft] = useState(0);
  const phoneRef = useRef<HTMLInputElement | null>(null);
  const codeRef = useRef<HTMLInputElement | null>(null);
  const pollRef = useRef(0);
  const deadlineRef = useRef(0);

  const stopPoll = () => {
    window.clearTimeout(pollRef.current);
    pollRef.current = 0;
    deadlineRef.current = 0;
  };

  /** MFA 轮询：注册成功后自动完成登录。 */
  const startPolling = () => {
    window.clearTimeout(pollRef.current);
    deadlineRef.current = Date.now() + MFA_TIMEOUT_MS;
    const tick = () => {
      if (Date.now() > deadlineRef.current) {
        setBusy(false);
        setLeft(0);
        setError("短信验证超时，请返回重新获取验证码");
        return;
      }
      void call<LoginOutcome>("AccountMfaPoll").then(
        (data) => {
          if (data.kind === "success") {
            props.onSuccess(data.account);
            return;
          }
          if (data.kind === "mfaIdle") {
            setBusy(false);
            setError("登录流程已过期，请重新获取验证码");
            return;
          }
          if (data.kind === "mfa") {
            setStep({ kind: "mfa", channel: data.channelMobile, content: data.smsContent, tips: data.tips });
          }
          setLeft(Math.max(0, Math.ceil((deadlineRef.current - Date.now()) / 1000)));
          pollRef.current = window.setTimeout(tick, MFA_POLL_MS);
        },
        (cause: unknown) => {
          setBusy(false);
          setError(clean(cause));
        },
      );
    };
    pollRef.current = window.setTimeout(tick, MFA_POLL_MS);
  };

  const sendCode = () => {
    if (busy) return;
    const number = mobile.trim();
    if (!/^1\d{10}$/.test(number)) {
      setError("请输入 11 位手机号");
      phoneRef.current?.focus();
      return;
    }
    setBusy(true);
    setError("");
    void call<{ message: string; retryTime: number }>("AccountSendCode", number).then(
      (data) => {
        setBusy(false);
        setStep({ kind: "code" });
        setCountdown(Math.max(1, data.retryTime || 60));
        toast(data.message || "验证码已发送");
        window.setTimeout(() => codeRef.current?.focus(), 30);
      },
      (cause: unknown) => {
        setBusy(false);
        setError(clean(cause));
      },
    );
  };

  const submit = () => {
    if (busy) return;
    const value = code.trim();
    if (!/^\d{4,6}$/.test(value)) {
      setError("请输入短信验证码");
      codeRef.current?.focus();
      return;
    }
    setBusy(true);
    setError("");
    void call<LoginOutcome>("AccountLogin", mobile.trim(), value).then(
      (data) => {
        if (data.kind === "success") {
          props.onSuccess(data.account);
          return;
        }
        if (data.kind === "mfa" || data.kind === "mfaWaiting") {
          setStep({
            kind: "mfa",
            channel: data.kind === "mfa" ? data.channelMobile : "",
            content: data.kind === "mfa" ? data.smsContent : "",
            tips: data.kind === "mfa" ? data.tips : "",
          });
          setBusy(true);
          setLeft(Math.round(MFA_TIMEOUT_MS / 1000));
          startPolling();
          return;
        }
        setBusy(false);
        setError("登录流程已过期，请重新获取验证码");
      },
      (cause: unknown) => {
        setBusy(false);
        setError(clean(cause));
      },
    );
  };

  useEffect(() => {
    window.setTimeout(() => phoneRef.current?.focus(), 40);
    return () => {
      window.clearTimeout(pollRef.current);
      pollRef.current = 0;
    };
  }, []);

  useEffect(() => {
    if (countdown <= 0) return;
    const timer = window.setInterval(() => setCountdown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [countdown]);

  /* 登录流程只能由右上角关闭：吞掉 Esc，避免主窗口的「返回」打断 MFA / 扫码。 */
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const tabsVisible = !props.readonly && step.kind !== "mfa";
  const qrMode = tabsVisible && tab === "qr";
  /* 布尔提前算好：class 模板里不出现 "sms"/"qr" 字面量，样式自检脚本才不会误判成类名。 */
  const smsTab = tab === "sms";
  const qrTab = tab === "qr";
  const title =
    step.kind === "mfa" ? "完成安全验证" : qrMode ? "扫码登录" : step.kind === "code" ? "输入验证码" : "登录账号";
  const subtitle =
    step.kind === "mfa"
      ? "账号需要一次短信确认（由服务端风控触发）"
      : qrMode
        ? "用手机红果 App 扫码，确认后本机自动登录"
        : "登录后收藏、点赞、历史、追更、预约与账号同步";

  return createPortal(
    <div className="acct-mask" role="presentation">
      <div className="acct-dialog" role="dialog" aria-modal="true" aria-label="登录账号">
        <header className="acct-dialog-head">
          <span className="acct-dialog-badge">
            <Glyph name={step.kind === "mfa" ? "shield" : qrMode ? "qr" : "lock"} size={17} />
          </span>
          <span className="acct-dialog-text">
            <span className="acct-dialog-title">{title}</span>
            <span className="acct-dialog-sub">{subtitle}</span>
          </span>
          <button className="acct-close" type="button" aria-label="关闭" onClick={props.onClose}>
            <Glyph name="x" size={16} />
          </button>
        </header>

        {tabsVisible ? (
          <div className="acct-tabs" role="tablist" aria-label="登录方式">
            <button
              type="button"
              role="tab"
              aria-selected={smsTab}
              className={`acct-tab${smsTab ? " acct-on" : ""}`}
              onClick={() => {
                setError("");
                setTab("sms");
              }}
            >
              短信登录
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={qrTab}
              className={`acct-tab${qrTab ? " acct-on" : ""}`}
              onClick={() => {
                setError("");
                setTab("qr");
              }}
            >
              扫码登录
            </button>
          </div>
        ) : null}

        {props.readonly ? (
          <div className="acct-body">
            <p className="acct-note">当前使用主机共享的账户，登录 / 退出请在本机操作。</p>
            <div className="acct-foot">
              <button className="acct-btn" type="button" onClick={props.onClose}>知道了</button>
            </div>
          </div>
        ) : qrMode ? (
          <QrPane onSuccess={props.onSuccess} />
        ) : step.kind === "phone" ? (
          <div className="acct-body">
            <label className="acct-field">
              <span className="acct-label">手机号</span>
              <input
                ref={phoneRef}
                className="acct-input"
                inputMode="numeric"
                autoComplete="tel"
                maxLength={11}
                placeholder="请输入 11 位手机号"
                value={mobile}
                onChange={(event) => {
                  setMobile(event.target.value.replace(/\D/g, "").slice(0, 11));
                  setError("");
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") sendCode();
                }}
              />
            </label>
            {error ? <div className="acct-error">{error}</div> : null}
            <div className="acct-foot">
              <button className="acct-btn acct-primary acct-submit" type="button" disabled={busy} onClick={sendCode}>
                {busy ? <span className="acct-ring" /> : null} 获取验证码
              </button>
            </div>
            <p className="acct-tip">
              登录即表示同意使用当前设备身份建立会话；账号与设备绑定，频繁换设备可能触发服务端风控。
            </p>
          </div>
        ) : step.kind === "code" ? (
          <div className="acct-body">
            <div className="acct-mobile-line">
              <span>验证码已发送至 <strong className="acct-strong">{mobile}</strong></span>
              <button
                className="acct-link"
                type="button"
                onClick={() => {
                  setStep({ kind: "phone" });
                  setCode("");
                  setError("");
                  window.setTimeout(() => phoneRef.current?.focus(), 30);
                }}
              >
                修改
              </button>
            </div>
            <label className="acct-field">
              <span className="acct-label">验证码</span>
              <input
                ref={codeRef}
                className="acct-input"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="请输入短信验证码"
                value={code}
                onChange={(event) => {
                  setCode(event.target.value.replace(/\D/g, "").slice(0, 6));
                  setError("");
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") submit();
                }}
              />
            </label>
            {error ? <div className="acct-error">{error}</div> : null}
            <div className="acct-foot">
              <button
                className="acct-btn"
                type="button"
                disabled={countdown > 0 || busy}
                onClick={sendCode}
              >
                {countdown > 0 ? `${countdown}s 后重发` : "重新发送"}
              </button>
              <button className="acct-btn acct-primary" type="button" disabled={busy} onClick={submit}>
                {busy ? <span className="acct-ring" /> : null} 登录
              </button>
            </div>
          </div>
        ) : (
          <div className="acct-body">
            <ol className="acct-steps">
              <li>
                用 <strong className="acct-strong">{mobile}</strong> 发送短信，内容为 <code className="acct-code">{step.content || "服务端指定内容"}</code>
              </li>
              <li>发送至 <strong className="acct-strong">{step.channel || "服务端指定通道号"}</strong></li>
              <li>保持本页面打开，确认后会自动完成登录</li>
            </ol>
            {step.tips ? <p className="acct-note">{step.tips}</p> : null}
            {error ? <div className="acct-error">{error}</div> : null}
            <div className="acct-wait">
              <span className="acct-ring" />
              <span>
                {error
                  ? "已停止等待"
                  : `等待短信确认…${left > 0 ? `（${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}）` : ""}`}
              </span>
            </div>
            <div className="acct-foot">
              <button
                className="acct-btn"
                type="button"
                onClick={() => {
                  stopPoll();
                  setBusy(false);
                  setStep({ kind: "code" });
                  setError("");
                }}
              >
                <Glyph name="left" size={13} /> 重新获取验证码
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

/* ------------------------------------------------------------------ */
/* 扫码面板：挂载取码、卸载取消会话                                    */
/* ------------------------------------------------------------------ */

function QrPane(props: { onSuccess: (account: AccountProfile) => void }) {
  const [image, setImage] = useState("");
  const [phase, setPhase] = useState<"loading" | "pending" | "scanned" | "expired" | "failed">("loading");
  const [left, setLeft] = useState(0);
  const [error, setError] = useState("");
  const pollRef = useRef(0);
  /** 生成号：刷新 / 卸载时自增，在途响应回来直接丢弃。 */
  const genRef = useRef(0);
  const idRef = useRef("");
  const okRef = useRef(props.onSuccess);

  useEffect(() => {
    okRef.current = props.onSuccess;
  }, [props.onSuccess]);

  const stop = () => {
    window.clearTimeout(pollRef.current);
    pollRef.current = 0;
    genRef.current += 1;
  };

  const schedule = (loginId: string, gen: number) => {
    window.clearTimeout(pollRef.current);
    pollRef.current = window.setTimeout(() => {
      if (gen !== genRef.current) return;
      void call<QrPoll>("AccountQrPoll", loginId).then(
        (data) => {
          if (gen !== genRef.current) return;
          if (data.status === "signedIn" && data.account) {
            okRef.current(data.account);
            return;
          }
          if (data.status === "expired") {
            stop();
            idRef.current = "";
            setLeft(0);
            setPhase("expired");
            return;
          }
          setPhase(data.status === "scanned" ? "scanned" : "pending");
          schedule(loginId, gen);
        },
        (cause: unknown) => {
          if (gen !== genRef.current) return;
          stop();
          setPhase("failed");
          setError(clean(cause));
        },
      );
    }, QR_POLL_MS);
  };

  const start = () => {
    stop();
    const gen = genRef.current;
    setPhase("loading");
    setError("");
    setImage("");
    setLeft(0);
    void call<QrStart>("AccountQrStart").then(
      (data) => {
        if (gen !== genRef.current) return;
        idRef.current = data.loginId;
        setImage(data.image);
        setLeft(Math.max(1, data.expiresIn));
        setPhase("pending");
        schedule(data.loginId, gen);
      },
      (cause: unknown) => {
        if (gen !== genRef.current) return;
        setPhase("failed");
        setError(clean(cause));
      },
    );
  };

  useEffect(() => {
    start();
    return () => {
      stop();
      const id = idRef.current;
      idRef.current = "";
      if (id) void call("AccountQrCancel", id).catch(() => {});
    };
  }, []);

  useEffect(() => {
    if (left <= 0) return;
    const timer = window.setInterval(() => setLeft((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [left]);

  useEffect(() => {
    if (left > 0) return;
    if (phase !== "pending" && phase !== "scanned") return;
    stop();
    setPhase("expired");
  }, [left, phase]);

  const scanned = phase === "scanned";
  const status =
    phase === "loading"
      ? "正在获取二维码…"
      : phase === "scanned"
        ? "等待手机端确认登录"
        : phase === "expired"
          ? "二维码已失效"
          : phase === "failed"
            ? "二维码获取失败"
            : `二维码 ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")} 后失效`;

  return (
    <div className="acct-body acct-qr">
      <div className="acct-qr-frame">
        {image ? <img className="acct-qr-img" src={image} alt="登录二维码" width={188} height={188} /> : null}
        {phase === "loading" ? <span className="acct-qr-blank"><span className="acct-ring" /></span> : null}
        {phase === "failed" && !image ? <span className="acct-qr-blank"><Glyph name="qr" size={26} /></span> : null}
        {phase === "scanned" ? (
          <span className="acct-qr-veil acct-ok">
            <Glyph name="check" size={24} />
            <span>已扫码，请在手机上确认</span>
          </span>
        ) : null}
        {phase === "expired" ? (
          <span className="acct-qr-veil">
            <Glyph name="refresh" size={20} />
            <span>二维码已失效</span>
          </span>
        ) : null}
      </div>
      <p className="acct-qr-steps">
        手机打开「红果短剧」App
        <br />
        右上角「扫一扫」→ 确认登录
      </p>
      {error ? <div className="acct-error">{error}</div> : null}
      <div className="acct-qr-foot">
        <span className={`acct-qr-status${scanned ? " acct-ok" : ""}`} role="status">
          {status}
        </span>
        <button className="acct-btn" type="button" disabled={phase === "loading"} onClick={start}>
          <Glyph name="refresh" size={13} /> 刷新二维码
        </button>
      </div>
      <p className="acct-tip">扫码登录与 App 使用同一账号；登录态只保存在本机，不会上传手机号。</p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* 消息中心                                                            */
/* ------------------------------------------------------------------ */

function MessageDialog(props: { onClose: () => void }) {
  const [info, setInfo] = useState<MessageState>({ items: [], unread: 0, total: 0 });
  const [filter, setFilter] = useState<Filter>("all");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    void call<MessageState>("MessagesSync").then(
      (state) => {
        if (alive) {
          setInfo(state);
          setLoading(false);
        }
      },
      () => {
        void call<MessageState>("Messages").then(
          (state) => {
            if (alive) {
              setInfo(state);
              setLoading(false);
            }
          },
          () => {
            if (alive) setLoading(false);
          },
        );
      },
    );
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      props.onClose();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [props.onClose]);

  const run = (fn: () => Promise<MessageState>) => {
    if (busy) return;
    setBusy(true);
    void fn().then(setInfo, (cause: unknown) => toast(clean(cause))).finally(() => setBusy(false));
  };

  const counts: Record<Filter, number> = {
    all: info.items.length,
    comment: info.items.filter((item) => item.kind === "comment" || item.kind === "ai" || item.kind === "creator").length,
    like: info.items.filter((item) => item.kind === "like" || item.kind === "collect").length,
    mention: info.items.filter((item) => item.kind === "mention").length,
    system: info.items.filter((item) => item.kind === "system").length,
  };

  const visible =
    filter === "all"
      ? info.items
      : filter === "like"
        ? info.items.filter((item) => item.kind === "like" || item.kind === "collect")
        : filter === "comment"
          ? info.items.filter((item) => item.kind === "comment" || item.kind === "ai" || item.kind === "creator")
          : info.items.filter((item) => item.kind === filter);

  const localUnread = info.localUnread ?? 0;
  const totalUnread = info.unread + localUnread;
  const summary = info.needLogin
    ? localUnread > 0
      ? `${localUnread} 条未读 · 追更 / 预约提醒（互动消息需登录）`
      : "登录后可查看互动消息"
    : totalUnread > 0
      ? `${totalUnread} 条未读 · 共 ${info.total} 条`
      : `共 ${info.total} 条`;

  return createPortal(
    <div className="acct-mask" onMouseDown={props.onClose} role="presentation">
      <div
        className="acct-dialog acct-msg"
        role="dialog"
        aria-modal="true"
        aria-label="消息中心"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="acct-dialog-head">
          <span className="acct-dialog-badge"><Glyph name="mail" size={16} /></span>
          <span className="acct-dialog-text">
            <span className="acct-dialog-title">消息中心</span>
            <span className="acct-dialog-sub">{summary}{loading ? " · 正在同步…" : ""}</span>
          </span>
          <span className="acct-msg-tools">
            <button
              className="acct-msg-tool"
              type="button"
              title="全部标记已读"
              disabled={totalUnread === 0 || busy}
              onClick={() => run(() => call<MessageState>("MessagesReadAll"))}
            >
              <Glyph name="check-check" size={15} />
            </button>
            <button
              className="acct-msg-tool"
              type="button"
              title="清空消息"
              disabled={info.total === 0 || busy}
              onClick={() => run(() => call<MessageState>("MessagesClear"))}
            >
              <Glyph name="trash" size={15} />
            </button>
            <button className="acct-msg-tool" type="button" title="关闭" onClick={props.onClose}>
              <Glyph name="x" size={16} />
            </button>
          </span>
        </header>

        <div className="acct-tabs" role="tablist" aria-label="消息类型">
          {FILTERS.map((tab) => (
            <button
              key={tab.id}
              className={`acct-tab${filter === tab.id ? " acct-on" : ""}`}
              type="button"
              role="tab"
              aria-selected={filter === tab.id}
              disabled={counts[tab.id] === 0 && tab.id !== "all"}
              onClick={() => setFilter(tab.id)}
            >
              {tab.name}
              <span className="acct-tab-count">{counts[tab.id]}</span>
            </button>
          ))}
        </div>

        <div className="acct-msg-list">
          {visible.length === 0 ? (
            <div className="acct-msg-empty">
              <Glyph name="mail" size={26} />
              <span>{filter === "all" ? (loading ? "正在同步消息…" : "暂无消息") : "这个分类下还没有消息"}</span>
              <span className="acct-msg-empty-hint">
                {info.needLogin
                  ? "追更 / 预约提醒不需要登录；评论、赞等互动消息需先在「账户」登录"
                  : "评论、回复、赞和收藏、追更更新、预约上线都会出现在这里"}
              </span>
            </div>
          ) : (
            visible.map((item) => (
              <button
                key={item.id}
                className={`acct-msg-item${item.read ? "" : " acct-unread"}`}
                type="button"
                title={[item.title, item.body].filter(Boolean).join("\n")}
                onClick={() => {
                  if (!item.read) run(() => call<MessageState>("MessageRead", item.id));
                }}
              >
                <span className={`acct-msg-dot${item.read ? " acct-off" : ""}`} />
                <span className="acct-msg-ico">
                  <MsgAvatar src={item.avatar} kind={item.kind} />
                </span>
                <span className="acct-msg-main">
                  <span className="acct-msg-head">
                    <span className="acct-msg-kind">{KIND_LABEL[item.kind] ?? "通知"}</span>
                    <span className="acct-msg-name">{item.title}</span>
                    <span className="acct-msg-time">{relTime(item.createdAt)}</span>
                  </span>
                  {item.body ? <span className="acct-msg-text">{item.body}</span> : null}
                </span>
              </button>
            ))
          )}
        </div>

        <footer className="acct-msg-foot">
          <span className="acct-msg-note">已读消息也会保留在这里 · 每 10 分钟自动同步</span>
          <button className="acct-btn" type="button" onClick={props.onClose}>关闭</button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

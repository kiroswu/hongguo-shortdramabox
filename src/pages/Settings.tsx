/** 设置：外观（明暗 / 动效）+ 皮肤管理（启用/删除/恢复默认/重启生效）+ 窗口控制 + 关于。 */
import { useEffect, useState } from "react";
import { About } from "../About";
import { AccountPanel } from "../account";
import { api, shell } from "../bridge";
import { toast } from "../toast";
import type { SkinInfo, SkinStatus } from "../types";
import { Icon, useMaximised } from "../ui";

const THEME_KEY = "aurora.theme";
const MOTION_KEY = "aurora.motion";

export function Settings() {
  const [theme, setTheme] = useState<"dark" | "light">(() => (localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark"));
  const [motion, setMotion] = useState(() => localStorage.getItem(MOTION_KEY) !== "0");
  const [maximised, toggleMaximise] = useMaximised();
  /** WebView 的 confirm/alert 恒 false，用「点两次」代替二次确认。 */
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmSkinId, setConfirmSkinId] = useState("");
  const [skin, setSkin] = useState<SkinStatus | null>(null);
  const [skinBusy, setSkinBusy] = useState(false);
  /** 装 / 启 / 删 / 恢复默认只改本机指针，点「重启生效」才真正换肤。 */
  const [skinPending, setSkinPending] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem(THEME_KEY, theme);
  }, [theme]);

  useEffect(() => {
    document.documentElement.classList.toggle("no-motion", !motion);
    localStorage.setItem(MOTION_KEY, motion ? "1" : "0");
  }, [motion]);

  const refreshSkin = async () => {
    try {
      setSkin(await api.skinStatus());
    } catch (cause) {
      toast(cause instanceof Error ? cause.message : "读取皮肤列表失败");
    }
  };
  useEffect(() => { void refreshSkin(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const activateSkin = (item: SkinInfo) => {
    if (skinBusy) return;
    setSkinBusy(true);
    void api.skinActivate(item.id).then(
      () => {
        setSkinPending(true);
        toast(`已启用「${item.name}」，点「重启生效」后切换`);
        return refreshSkin();
      },
      (cause: unknown) => toast(cause instanceof Error ? cause.message : "启用失败"),
    ).finally(() => setSkinBusy(false));
  };

  const removeSkin = (item: SkinInfo) => {
    if (skinBusy) return;
    if (confirmSkinId !== item.id) {
      setConfirmSkinId(item.id);
      window.setTimeout(() => setConfirmSkinId((current) => (current === item.id ? "" : current)), 3000);
      return;
    }
    setConfirmSkinId("");
    setSkinBusy(true);
    void api.skinRemove(item.id).then(
      () => {
        if (skin?.activeId === item.id) setSkinPending(true);
        toast(`已删除「${item.name}」`);
        return refreshSkin();
      },
      (cause: unknown) => toast(cause instanceof Error ? cause.message : "删除失败"),
    ).finally(() => setSkinBusy(false));
  };

  const restoreDefault = () => {
    if (!confirmReset) {
      setConfirmReset(true);
      window.setTimeout(() => setConfirmReset(false), 3000);
      return;
    }
    setConfirmReset(false);
    void api.skinReset().then(
      () => {
        setSkinPending(true);
        toast("已恢复默认皮肤，点「重启生效」后切换");
        return refreshSkin();
      },
      (cause: unknown) => toast(cause instanceof Error ? cause.message : "恢复默认失败"),
    );
  };

  const activeSkin = skin?.skins.find((item) => item.active);

  return (
    <div className="page settings">
      <header className="page-head">
        <div>
          <div className="eyebrow">PREFERENCES</div>
          <h1>设置</h1>
        </div>
        <p className="page-note">外观类设置只作用于这份皮肤；播放与账号仍由宿主管理。</p>
      </header>

      <section className="card">
        <header><h2>账户</h2><span>同源登录态</span></header>
        <AccountPanel />
      </section>

      <section className="card">
        <header><h2>外观</h2><span>仅本皮肤生效</span></header>
        <div className="setting-row">
          <div><b>主题</b><span>深色适合夜里看剧，浅色适合白天。</span></div>
          <div className="segment-mini">
            <button className={theme === "dark" ? "on" : ""} type="button" onClick={() => setTheme("dark")}>深色</button>
            <button className={theme === "light" ? "on" : ""} type="button" onClick={() => setTheme("light")}>浅色</button>
          </div>
        </div>
        <div className="setting-row">
          <div><b>界面动效</b><span>关闭后去掉悬停上浮与转场，低配机器更稳。</span></div>
          <button className={`switch${motion ? " on" : ""}`} type="button" role="switch" aria-checked={motion} onClick={() => setMotion((value) => !value)}>
            <i />
          </button>
        </div>
      </section>

      <section className="card">
        <header><h2>窗口</h2><span>无边框窗口控制</span></header>
        <div className="setting-row">
          <div><b>窗口操作</b><span>顶栏右侧也有最小化 / 最大化 / 关闭，空白处按住可拖动窗口。</span></div>
          <div className="window-actions">
            <button className="btn" type="button" onClick={() => shell.minimise()}><Icon name="minus" size={14} /> 最小化</button>
            <button className="btn" type="button" onClick={toggleMaximise}><Icon name={maximised ? "restore" : "square"} size={13} /> {maximised ? "还原" : "最大化"}</button>
            <button className="btn" type="button" onClick={() => shell.close()}><Icon name="close" size={13} /> 关闭</button>
          </div>
        </div>
      </section>

      <section className="card">
        <header><h2>皮肤</h2><span>契约 v{skin?.apiVersion ?? 1}</span></header>
        <p className="card-note">启用、删除或恢复默认后，点「重启生效」即可切换——不需要先恢复默认再选别的皮肤。皮肤包是可执行前端代码，只保留可信来源；出问题会自动回退默认界面。</p>
        {skin?.reverted ? (
          <p className="card-note skin-warn">上次启动的皮肤未能加载，已自动恢复默认（{skin.reverted.id}）。</p>
        ) : null}
        <div className="setting-row">
          <div>
            <b>当前皮肤</b>
            <span>
              {activeSkin
                ? `${activeSkin.name} · v${activeSkin.version || "—"} · ${activeSkin.id}`
                : skin?.activeId ? skin.activeId : "内置默认皮肤"}
            </span>
          </div>
          <span className="badge-soft">{activeSkin ? "使用中" : "默认"}</span>
        </div>

        <div className="skin-list">
          {!skin ? <p className="card-note">正在读取已安装皮肤…</p> : null}
          {skin?.skins.length ? skin.skins.map((item) => (
            <div className={`skin-item${item.active ? " on" : ""}`} key={item.id}>
              <div className="skin-item-main">
                <b>{item.name}{item.active ? <em>使用中</em> : null}</b>
                <span>
                  {[item.version ? `v${item.version}` : "", item.author, item.id].filter(Boolean).join(" · ")}
                  {item.intact ? "" : " · 文件缺失"}
                </span>
              </div>
              <div className="skin-item-actions">
                <button
                  className={`btn${item.active ? " on" : ""}`}
                  type="button"
                  disabled={skinBusy || item.active || !item.intact}
                  onClick={() => activateSkin(item)}
                >
                  {item.active ? "已启用" : "启用"}
                </button>
                <button
                  className={`btn${confirmSkinId === item.id ? " primary" : ""}`}
                  type="button"
                  disabled={skinBusy}
                  onClick={() => removeSkin(item)}
                >
                  {confirmSkinId === item.id ? "确认删除" : "删除"}
                </button>
              </div>
            </div>
          )) : skin ? <p className="card-note">还没有安装任何皮肤；可在宿主设置页上传皮肤包。</p> : null}
        </div>

        <div className="setting-row skin-actions">
          <div><b>恢复内置皮肤</b><span>清掉皮肤指针，回到软件自带界面。</span></div>
          <div className="window-actions">
            <button
              className={`btn${confirmReset ? " primary" : ""}`}
              type="button"
              onClick={restoreDefault}
            >
              {confirmReset ? "确认恢复默认" : "恢复默认"}
            </button>
            <button
              className="btn primary"
              type="button"
              disabled={!skinPending}
              title={skinPending ? "按新指针重启并加载目标皮肤" : "先启用 / 删除 / 恢复默认"}
              onClick={() => shell.restart()}
            >
              重启生效
            </button>
          </div>
        </div>
      </section>

      <section className="card">
        <header><h2>关于</h2><span>与内置皮肤一致</span></header>
        <About />
      </section>

      <footer className="page-foot">Aurora 皮肤 Demo · 代码即文档，欢迎在此基础上二次开发</footer>
    </div>
  );
}

/**
 * 新剧：新剧推荐（全部/男频/女频）+ 上新日历（服务端下发的日期条 + 已上线/预告）。
 * 新剧推荐首屏进页面就取；上新日历只在点击该 tab 时才请求（首包较大，不抢带宽）。
 */
import { useEffect, useRef, useState } from "react";
import type { Nav } from "../App";
import { api } from "../bridge";
import { toast } from "../toast";
import type { Reservation, Series } from "../types";
import { Cover, Empty, ErrorNote, Icon, Poster, Spinner } from "../ui";

type Tab = "new" | "calendar";

const GENDERS = [
  { id: "2", name: "全部" },
  { id: "1", name: "男频" },
  { id: "0", name: "女频" },
];

function cnDate(ymd: string): string {
  if (!/^\d{8}$/.test(ymd)) return ymd;
  return `${Number(ymd.slice(4, 6))}月${Number(ymd.slice(6, 8))}日`;
}

function dateLabel(date: string, today: string): { day: string; week: string } {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(4, 6));
  const day = Number(date.slice(6, 8));
  const week = date === today ? "今天" : `周${"日一二三四五六"[new Date(year, month - 1, day).getDay()]}`;
  return { day: `${month}/${day}`, week };
}

export function NewSeries(props: { nav: Nav; refreshToken: number }) {
  const [tab, setTab] = useState<Tab>("new");
  const [gender, setGender] = useState("2");

  return (
    <div className="page newseries">
      <header className="page-head">
        <div>
          <div className="eyebrow">FRESH / 新剧速递</div>
          <h1>新剧速递</h1>
        </div>
        <p className="page-note">最近上架的好剧<br />都在这里。</p>
      </header>
      <div className="subnav-rule" />

      <div className="tabs ns-tabs">
        <button className={tab === "new" ? "on" : ""} type="button" onClick={() => setTab("new")}>
          <i>01</i>新剧推荐
        </button>
        <button className={tab === "calendar" ? "on" : ""} type="button" onClick={() => setTab("calendar")}>
          <i>02</i>上新日历
        </button>
      </div>

      {tab === "new" ? (
        <>
          <div className="ns-genders">
            <span className="filter-name">频道</span>
            {GENDERS.map((item) => (
              <button key={item.id} className={`chip${gender === item.id ? " on" : ""}`} type="button" onClick={() => setGender(item.id)}>
                {item.name}
              </button>
            ))}
          </div>
          <NewSeriesList nav={props.nav} gender={gender} refreshToken={props.refreshToken} />
        </>
      ) : <CalendarList nav={props.nav} refreshToken={props.refreshToken} />}
    </div>
  );
}

function NewSeriesList(props: { nav: Nav; gender: string; refreshToken: number }) {
  const [items, setItems] = useState<Series[]>([]);
  const [cursor, setCursor] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyMore, setBusyMore] = useState(false);
  const [error, setError] = useState("");
  const seq = useRef(0);

  const load = async (reset: boolean) => {
    const id = reset ? ++seq.current : seq.current;
    if (reset) { setLoading(true); setError(""); } else setBusyMore(true);
    try {
      const page = await api.newSeries(props.gender, reset ? "" : cursor);
      if (id !== seq.current) return;
      setItems((prev) => (reset ? page.items : [...prev, ...page.items]));
      setCursor(page.cursor);
      setHasMore(page.hasMore);
    } catch (cause) {
      if (id === seq.current) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (id === seq.current) { setLoading(false); setBusyMore(false); }
    }
  };

  useEffect(() => { void load(true); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [props.gender, props.refreshToken]);

  return (
    <>
      {loading ? <Spinner label="正在翻阅新剧" /> : null}
      {error ? <ErrorNote message={error} onRetry={() => void load(true)} /> : null}
      {!loading && !error && !items.length ? <Empty title="暂时没有新剧" hint="过几天再来看看" /> : null}
      <div className="grid">
        {items.map((series) => (
          <Poster key={series.id} series={series} onOpen={(value) => props.nav.go({ name: "detail", id: value.id })} />
        ))}
      </div>
      {hasMore ? (
        <div className="load-more">
          <button className="btn" type="button" disabled={busyMore} onClick={() => void load(false)}>
            {busyMore ? "加载中…" : "再来一页 →"}
          </button>
        </div>
      ) : null}
    </>
  );
}

function CalendarList(props: { nav: Nav; refreshToken: number }) {
  const [dates, setDates] = useState<string[]>([]);
  const [today, setToday] = useState("");
  const [date, setDate] = useState("");
  const [items, setItems] = useState<Reservation[]>([]);
  const [cursor, setCursor] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyMore, setBusyMore] = useState(false);
  const [error, setError] = useState("");
  const [loadedDates, setLoadedDates] = useState<Set<string>>(() => new Set());
  const seq = useRef(0);

  const load = async (targetDate: string, reset: boolean) => {
    const id = reset ? ++seq.current : seq.current;
    if (reset) { setLoading(true); setError(""); } else setBusyMore(true);
    try {
      const page = await api.calendar(targetDate, reset ? "" : cursor);
      if (id !== seq.current) return;
      setDates(page.dates ?? []);
      setToday(page.today ?? "");
      setDate(page.date ?? targetDate);
      setItems((prev) => (reset ? page.items : [...prev, ...page.items]));
      setCursor(page.cursor);
      setHasMore(page.hasMore);
      setLoadedDates((prev) => new Set(prev).add(page.date ?? targetDate));
    } catch (cause) {
      if (id === seq.current) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (id === seq.current) { setLoading(false); setBusyMore(false); }
    }
  };

  useEffect(() => {
    // 刷新时清掉日期缓存，重新取服务端档期。
    setLoadedDates(new Set());
    void load("", true);
    /* eslint-disable-next-line react-hooks/exhaustive-deps */
  }, [props.refreshToken]);

  const pickDate = (target: string) => {
    if (target === date) return;
    if (loadedDates.has(target)) {
      // 日期档期在进程内基本不变：切回看过的日期直接用服务端下发的日期列表，不重复打接口。
      setDate(target);
      setItems([]);
      return;
    }
    setItems([]);
    void load(target, true);
  };

  const toggleReserve = (item: Reservation) => {
    const next = !item.subscribed;
    setItems((prev) => prev.map((value) => value.seriesId === item.seriesId ? { ...value, subscribed: next } : value));
    void api.setReservation(item.seriesId, next, {
      title: item.title, cover: item.cover, intro: item.intro, online: item.online,
    }).then(
      () => toast(next ? "预约成功" : "已取消预约"),
      () => {
        setItems((prev) => prev.map((value) => value.seriesId === item.seriesId ? { ...value, subscribed: !next } : value));
        toast("操作失败");
      },
    );
  };

  return (
    <div className="calendar">
      {dates.length ? (
        <div className="cal-dates">
          {dates.map((entry) => {
            const label = dateLabel(entry, today);
            return (
              <button key={entry} className={`cal-date${entry === date ? " on" : ""}${entry === today ? " today" : ""}`} type="button" onClick={() => pickDate(entry)}>
                <b>{label.day}</b>
                <em>{label.week}</em>
              </button>
            );
          })}
        </div>
      ) : null}

      {loading ? <Spinner label="正在翻阅档期" /> : null}
      {error ? <ErrorNote message={error} onRetry={() => void load(date, true)} /> : null}
      {!loading && !error && !items.length ? <Empty title="这一天还没有上新" hint="换一天看看" /> : null}

      <div className="cal-grid">
        {items.map((item) => {
          const online = item.online;
          return (
            <div className={`cal-card${online ? "" : " pre"}`} key={item.seriesId}>
              <button className="cal-poster" type="button" disabled={!online} onClick={() => props.nav.go({ name: "detail", id: item.seriesId })}>
                <Cover src={item.cover} alt={item.title} />
                <span className="cal-badge">{online ? "已上线" : "预告"}</span>
              </button>
              <div className="cal-title">{item.title}</div>
              <div className="cal-meta">
                {item.score ? <b>{item.score}</b> : null}
                <span>{online ? cnDate(item.date ?? date) : (item.hint || (item.date ? `预计 ${cnDate(item.date)} 上线` : "即将上线"))}</span>
              </div>
              {!online ? (
                <button className={`btn${item.subscribed ? " on" : ""}`} type="button" onClick={() => toggleReserve(item)}>
                  <Icon name="bell" size={13} /> {item.subscribed ? "已预约" : "预约"}
                </button>
              ) : null}
            </div>
          );
        })}
      </div>

      {hasMore ? (
        <div className="load-more">
          <button className="btn" type="button" disabled={busyMore} onClick={() => void load(date, false)}>
            {busyMore ? "加载中…" : "继续往下 →"}
          </button>
        </div>
      ) : null}
    </div>
  );
}

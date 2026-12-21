/** 剧集详情：全幅背景 + 海报 + 动作区 + 选集/剧评/相关推荐三标签。 */
import { useEffect, useState } from "react";
import type { Nav } from "../App";
import { api } from "../bridge";
import { toast } from "../toast";
import type { Episode, RelatedSeries, Series } from "../types";
import { Cover, Empty, ErrorNote, Icon, Poster, Spinner, useAsync } from "../ui";
import { DetailReviews } from "./DetailReviews";

export function Detail(props: { nav: Nav; id: string }) {
  const state = useAsync(() => api.detail(props.id), [props.id]);
  const series = state.data;

  if (state.loading) return <div className="page"><Spinner label="正在打开剧集" /></div>;
  if (state.error || !series) return <div className="page"><ErrorNote message={state.error ?? "剧集不存在"} onRetry={props.nav.back} /></div>;

  // 详情间直接跳转时强制重建正文，避免 useState(initial) 留着上一部剧的评分/收藏态。
  return <DetailBody key={series.id} nav={props.nav} series={series} />;
}

function DetailBody(props: { nav: Nav; series: Series }) {
  const initial = props.series;
  const [series, setSeries] = useState(initial);
  const [following, setFollowing] = useState(false);
  const [busy, setBusy] = useState("");
  const [tab, setTab] = useState<"episodes" | "reviews" | "related">("episodes");
  /** 评分优先取剧评接口（实时），详情字段只作回退；与内置皮肤同一口径。 */
  const [reviewScore, setReviewScore] = useState(0);

  useEffect(() => {
    let alive = true;
    void api.isFollowingUpdate(initial.id).then((value) => { if (alive) setFollowing(!!value); }, () => {});
    // 非阻塞：详情接口的 score 经常为空，剧评接口的 credibility_score 才是稳定来源。
    void api.reviews(initial.id, "").then(
      (page) => { if (alive) setReviewScore(page.score > 0 && page.score <= 10 ? page.score : 0); },
      () => { if (alive) setReviewScore(0); },
    );
    return () => { alive = false; };
  }, [initial.id]);

  /** 只认 (0, 10]：服务端「无评分」下发 -1，直接渲染会显示「-1.0 分」。 */
  const rawScore = reviewScore || Number(series.score) || 0;
  const score = rawScore > 0 && rawScore <= 10 ? rawScore : 0;

  const playable = series.episodes.filter((episode) => !episode.locked && episode.videoId);
  const resumeIndex = Math.max(1, series.watchedEpisode || series.startEpisode || 1);
  const resume = playable.find((episode) => episode.index === resumeIndex) ?? playable[0];
  const likeVideoId = resume?.videoId ?? playable[0]?.videoId ?? series.startVideoId;

  const play = (episode?: Episode | null) => {
    const target = episode ?? resume;
    if (!target) { toast("这一集暂时不能播放"); return; }
    props.nav.go({ name: "play", series, episode: target });
  };

  const toggleFavorite = () => {
    const next = !series.favorited;
    setSeries({ ...series, favorited: next });
    setBusy("fav");
    void api.setFavorite(series.id, next)
      .then(() => toast(next ? "已加入收藏" : "已取消收藏"), () => { setSeries((prev) => ({ ...prev, favorited: !next })); toast("操作失败"); })
      .finally(() => setBusy(""));
  };

  const toggleLike = () => {
    const next = !series.liked;
    setSeries({ ...series, liked: next });
    setBusy("like");
    void api.setLike(series.id, likeVideoId, next)
      .then(() => toast(next ? "已点赞" : "已取消点赞"), () => { setSeries((prev) => ({ ...prev, liked: !next })); toast("操作失败"); })
      .finally(() => setBusy(""));
  };

  const toggleFollow = () => {
    const next = !following;
    setFollowing(next);
    setBusy("follow");
    void api.setFollowUpdate(series.id, next)
      .then(() => toast(next ? "已开启追更" : "已关闭追更"), () => { setFollowing(!next); toast("操作失败"); })
      .finally(() => setBusy(""));
  };

  const toggleReserve = () => {
    const next = !series.reserved;
    setSeries({ ...series, reserved: next });
    void api.setReservation(series.id, next, {
      title: series.title, cover: series.cover, intro: series.intro, online: false,
    }).then(() => toast(next ? "预约成功，上线会提醒你" : "已取消预约"), () => { setSeries((prev) => ({ ...prev, reserved: !next })); toast("操作失败"); });
  };

  return (
    <div className="detail">
      <div className="detail-backdrop"><Cover src={series.cover} alt="" /></div>
      <div className="detail-veil" />
      <button className="back-chip" type="button" onClick={props.nav.back}><Icon name="back" size={15} /> 返回</button>

      <div className="detail-head">
        <div className="detail-poster"><Cover src={series.cover} alt={series.title} /></div>
        <div className="detail-copy">
          <div className="eyebrow">{series.multiSeason ? `第 ${series.seasonIndex + 1} 季` : "SHORT DRAMA"}</div>
          <h1>{series.title}</h1>
          <div className="detail-meta">
            <span>{series.episodeCount ? `全 ${series.episodeCount} 集` : "集数待定"}</span>
            {/* 宿主 status 常自带「全xx集」，已单独展示集数时过滤掉，避免重复。 */}
            {series.status && !series.status.includes("集") ? <span>{series.status}</span> : null}
            {series.heat ? <span>{series.heat}</span> : null}
            {(series.tags ?? []).map((tag) => <span key={tag} className="hero-tag">{tag}</span>)}
          </div>
          <p className="detail-intro">{series.intro || "暂无简介"}</p>
          <div className="detail-actions">
            <button className="btn primary" type="button" onClick={() => play(null)}>
              <Icon name="play" size={16} filled /> {resume && resume.index > 1 ? `继续第 ${resume.index} 集` : "开始播放"}
            </button>
            {series.upcoming ? (
              <button className={`btn${series.reserved ? " on" : ""}`} type="button" onClick={toggleReserve}>
                <Icon name="bell" size={15} /> {series.reserved ? "已预约" : "预约"}
              </button>
            ) : (
              <button className={`btn${following ? " on" : ""}`} type="button" disabled={busy === "follow"} onClick={toggleFollow}>
                <Icon name="bell" size={15} /> {following ? "追更中" : "追更"}
              </button>
            )}
            <button className={`btn${series.favorited ? " on" : ""}`} type="button" disabled={busy === "fav"} onClick={toggleFavorite}>
              <Icon name="heart" size={15} filled={series.favorited} /> {series.favorited ? "已收藏" : "收藏"}
            </button>
            <button className={`btn${series.liked ? " on" : ""}`} type="button" disabled={busy === "like" || !likeVideoId} onClick={toggleLike}>
              <Icon name="star" size={15} filled={series.liked} /> {series.liked ? "已点赞" : "点赞"}
            </button>
          </div>
        </div>
        <div className="detail-score" title="观众评分">
          <span className="detail-score-label">观众评分</span>
          <b>{score ? score.toFixed(1) : "—"}</b>
          <span className="detail-score-unit">{score ? "/ 10" : "暂无评分"}</span>
          <span className="detail-score-bar"><i style={{ width: `${score * 10}%` }} /></span>
        </div>
      </div>

      <section className="episodes">
        <div className="detail-tabs">
          <button className={tab === "episodes" ? "on" : ""} type="button" onClick={() => setTab("episodes")}>
            <i>01</i>选集 <span>{playable.length} 集可播</span>
          </button>
          <button className={tab === "reviews" ? "on" : ""} type="button" onClick={() => setTab("reviews")}>
            <i>02</i>剧评 <span>观众说</span>
          </button>
          <button className={tab === "related" ? "on" : ""} type="button" onClick={() => setTab("related")}>
            <i>03</i>相关推荐 <span>接着看</span>
          </button>
        </div>
        <div className="detail-tabs-rule" />

        {tab === "episodes" ? (
          <div className="ep-grid">
            {series.episodes.map((episode) => (
              <button
                key={episode.videoId || episode.index}
                className={`ep${episode.locked ? " locked" : ""}${episode.index === series.watchedEpisode ? " seen" : ""}`}
                type="button"
                disabled={episode.locked || !episode.videoId}
                onClick={() => play(episode)}
                title={episode.locked ? "需要解锁" : episode.title}
              >
                <span className="ep-no">{String(episode.index).padStart(2, "0")}</span>
                <span className="ep-dur">{episode.locked ? "锁" : clock(episode.duration)}</span>
              </button>
            ))}
          </div>
        ) : null}
        {tab === "reviews" ? <DetailReviews seriesId={series.id} /> : null}
        {tab === "related" ? <RelatedPanel seriesId={series.id} nav={props.nav} /> : null}
      </section>
    </div>
  );
}

function RelatedPanel({ seriesId, nav }: { seriesId: string; nav: Nav }) {
  const state = useAsync(() => api.related(seriesId), [seriesId]);
  const data = state.data as RelatedSeries | null | undefined;
  const works = data?.works ?? [];
  const guess = data?.guess ?? [];
  if (state.loading) return <Spinner label="正在找相关的剧" />;
  if (state.error) return <ErrorNote message={state.error} />;
  if (!works.length && !guess.length) return <Empty title="暂时没有相关推荐" />;
  const open = (item: Series) => nav.go({ name: "detail", id: item.id });
  return (
    <div className="related-panel">
      {works.length ? (
        <div className="related-group">
          <h3><i>/</i> 同系列作品 <span>{works.length} 部</span></h3>
          <div className="related-grid">
            {works.map((item) => <Poster key={item.id} series={item} onOpen={open} />)}
          </div>
        </div>
      ) : null}
      {guess.length ? (
        <div className="related-group">
          <h3><i>/</i> 猜你喜欢 <span>{guess.length} 部</span></h3>
          <div className="related-grid">
            {guess.map((item) => <Poster key={item.id} series={item} onOpen={open} />)}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function clock(seconds: number): string {
  if (!seconds) return "—";
  const total = Math.floor(seconds);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

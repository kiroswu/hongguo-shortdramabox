/** 剧评面板：评分摘要 + 标签 + 剧评列表 + 二级回复展开 + 分页。 */
import { useEffect, useRef, useState } from "react";
import { api } from "../bridge";
import { EmojiText } from "../emoji";
import { toast } from "../toast";
import type { Comment, ReviewPage } from "../types";
import { Empty, ErrorNote, Icon, Spinner, timeText } from "../ui";

export function DetailReviews({ seriesId }: { seriesId: string }) {
  const [page, setPage] = useState<ReviewPage | null>(null);
  const [items, setItems] = useState<Comment[]>([]);
  const [cursor, setCursor] = useState("");
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyMore, setBusyMore] = useState(false);
  const [error, setError] = useState("");
  const [replies, setReplies] = useState<Record<string, Comment[]>>({});
  const [openReplies, setOpenReplies] = useState<Set<string>>(() => new Set());
  const seq = useRef(0);

  const load = async (reset: boolean) => {
    const id = reset ? ++seq.current : seq.current;
    if (reset) { setLoading(true); setError(""); } else setBusyMore(true);
    try {
      const result = await api.reviews(seriesId, reset ? "" : cursor);
      if (id !== seq.current) return;
      setPage(result);
      setItems((prev) => (reset ? result.items : [...prev, ...result.items]));
      setCursor(result.cursor);
      setHasMore(result.hasMore);
    } catch (cause) {
      if (id === seq.current) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (id === seq.current) { setLoading(false); setBusyMore(false); }
    }
  };
  useEffect(() => { void load(true); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [seriesId]);

  const toggleReplies = (review: Comment) => {
    const next = new Set(openReplies);
    if (next.has(review.id)) { next.delete(review.id); setOpenReplies(next); return; }
    next.add(review.id);
    setOpenReplies(next);
    if (replies[review.id]) return;
    void api.reviewReplies(seriesId, review.id).then(
      (result) => setReplies((prev) => ({ ...prev, [review.id]: result.items })),
      () => setReplies((prev) => ({ ...prev, [review.id]: [] })),
    );
  };

  const like = (review: Comment) => {
    const next = !review.liked;
    setItems((prev) => prev.map((item) => item.id === review.id
      ? { ...item, liked: next, likeCount: Math.max(0, item.likeCount + (next ? 1 : -1)) }
      : item));
    void api.likeComment(review.id, next).catch(() => {
      setItems((prev) => prev.map((item) => item.id === review.id ? review : item));
      toast("点赞失败");
    });
  };

  return (
    <div className="reviews-panel">
      {page && (page.score > 0 || page.scoreCount > 0) ? (
        <div className="reviews-summary">
          <div className="reviews-score">
            <b>{page.score ? page.score.toFixed(1) : "—"}</b>
            <span>{page.scoreCount ? `${page.scoreCount} 人评分` : "暂无评分"}</span>
          </div>
          <div className="reviews-tags">
            {(page.tags ?? []).slice(0, 8).map((tag) => (
              <span key={tag.name}>{tag.name}<i>{tag.count}</i></span>
            ))}
          </div>
        </div>
      ) : null}
      <div className="reviews-rule" />

      {loading ? <Spinner label="正在读取剧评" /> : null}
      {error ? <ErrorNote message={error} onRetry={() => void load(true)} /> : null}
      {!loading && !error && !items.length ? <Empty title="还没有剧评" hint="看完来写一篇吧" /> : null}

      <ul className="reviews-list">
        {items.map((review) => (
          <li className="reviews-item" key={review.id}>
            <div className="reviews-avatar">
              {review.avatar ? <img src={review.avatar} alt="" /> : <Icon name="user" size={16} />}
            </div>
            <div className="reviews-body">
              <div className="reviews-name">
                {review.userName || "观众"}
                {review.score ? <em>{review.score.toFixed(1)} 分</em> : null}
                <i>{timeText(review.createTime)}</i>
              </div>
              {review.scoreNote ? <p className="reviews-note">{review.scoreNote}</p> : null}
              <p className="reviews-text"><EmojiText text={review.text} /></p>
              <div className="reviews-actions">
                <button className={review.liked ? "on" : ""} type="button" onClick={() => like(review)}>
                  <Icon name="thumb" size={13} /> {review.likeCount || "赞"}
                </button>
                <button className={openReplies.has(review.id) ? "on" : ""} type="button" onClick={() => toggleReplies(review)}>
                  <Icon name="comment" size={13} /> {review.replyCount ? `${review.replyCount} 条回复` : "回复"}
                  <Icon name="chevron" size={10} />
                </button>
              </div>
              {openReplies.has(review.id) ? (
                <div className="reviews-replies">
                  {(replies[review.id] ?? []).map((child) => (
                    <div className="reviews-reply" key={child.id}>
                      <b>{child.userName || "观众"}</b>
                      {child.replyTo ? <em> 回复 @{child.replyTo}：</em> : "："}
                      <EmojiText text={child.text} size={13} />
                    </div>
                  ))}
                  {!replies[review.id] ? <span className="reviews-hint">读取回复中…</span> : null}
                  {replies[review.id] && !replies[review.id]!.length ? <span className="reviews-hint">还没有回复</span> : null}
                </div>
              ) : null}
            </div>
          </li>
        ))}
      </ul>

      {hasMore ? (
        <div className="load-more">
          <button className="btn" type="button" disabled={busyMore} onClick={() => void load(false)}>
            {busyMore ? "加载中…" : "加载更多剧评 →"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
